import { Vector3 } from 'three';
import { visible } from './physics.js';

// Search on the existing layered walk graph. Scratch buffers are shared, but
// only the chosen sequence of node IDs survives the current decision.
const fields = new WeakMap();
function explore(nav, start, radius) {
  let field = fields.get(nav);
  if (!field) {
    const buffer = () => new Int32Array(nav.points.length);
    field = { queue: buffer(), cost: buffer(), parent: buffer(), entry: buffer() };
    fields.set(nav, field);
  }
  const { queue, cost, parent, entry } = field;
  const origin = nav.cell(start);
  cost.fill(-1);
  cost[origin] = 0;
  parent[origin] = -1;
  entry[origin] = -1;
  queue[0] = origin;
  let count = 1;
  for (let i = 0; i < count; i++) {
    const node = queue[i];
    if (cost[node] >= radius) break;
    for (const next of nav.edges[node]) {
      if (cost[next] !== -1) continue;
      cost[next] = cost[node] + 1;
      parent[next] = node;
      entry[next] = entry[node] === -1 && nav.points[next].y > 0.45 ? next : entry[node];
      queue[count++] = next;
    }
  }
  field.count = count;
  return field;
}

const eye = new Vector3(),
  targetEye = new Vector3(),
  probe = new Vector3();
function canSee(game, p, fromHeight = 1.54) {
  eye.copy(p).y += fromHeight;
  return visible(game.arena.colliders, eye, targetEye);
}

export function crowdCost(game, a, point) {
  let cost = 0;
  for (const b of game.actors) {
    if (b === a || !b.health) continue;
    const other = b.steering?.destination ?? b.steering?.goal ?? b.pos;
    const distance = Math.min(point.distanceTo(other), point.distanceTo(b.pos));
    cost += Math.max(0, 3.5 - distance) ** 2;
  }
  return cost;
}

// Pick a destination, not a prescribed map-specific path. An upper route
// can pass directly over another unit's ground route without claiming it.
export function chooseRoute(game, a, kind, target, noise) {
  const { nav } = game,
    s = a.steering;
  const { cost, parent, entry, queue, count } = explore(nav, a.pos, kind === 'high' ? 38 : 29);
  const x = a.pos.x - target.x,
    z = a.pos.z - target.z;
  const initial = Math.max(0.1, Math.hypot(x, z));
  targetEye.copy(target).y += 1.56;
  const reserved = game.actors.filter((b) => b !== a && b.health && b.steering?.route && b.steering.entry);
  let best = -Infinity,
    end = -1;
  for (let i = 1; i < count; i++) {
    const node = queue[i],
      travel = cost[node],
      point = nav.points[node];
    if (travel < 5 || nav.edges[node].length < 2) continue;
    const dx = point.x - target.x,
      dz = point.z - target.z,
      range = Math.hypot(dx, dz);
    if (range < 4.4 || range > Math.max(24, initial - 2)) continue;
    const forward = (x * dx + z * dz) / (initial * range);
    const across = (z * dx - x * dz) / initial;
    let score;
    if (kind === 'high') {
      if (point.y < 1.8 || !nav.edges[node].every((k) => Math.abs(nav.points[k].y - point.y) < 0.08))
        continue;
      score = point.y * 2.2 - Math.abs(range - 12) * 0.5 - travel * 0.32;
    } else {
      if (Math.abs(across) < 4.6 || forward > 0.9 || travel > initial + 13) continue;
      score =
        (across * s.role.side > 0 ? 2.2 : 0) -
        Math.abs(forward - 0.12) * 6 -
        Math.abs(range - s.role.range) * 0.67 -
        travel * 0.29;
    }
    // Cheap scoring first. Only test visibility if the bonus could win.
    score += noise(s) * 1.25;
    if (score + 5 <= best) continue;
    // Do not stack on the same ramp when there is an affordable alternative.
    const ramp = nav.points[entry[node]];
    if (ramp && reserved.some((b) => b.steering.entry.distanceToSquared(ramp) < 5 ** 2)) score -= 10;
    score -= crowdCost(game, a, point) * 1.35;
    if (score + 5 <= best) continue;
    if (canSee(game, point)) score += 5;
    if (score > best) {
      best = score;
      end = node;
    }
  }
  if (end === -1) return false;
  s.entry = nav.points[entry[end]];
  s.destination = nav.points[end];
  s.routeTarget.copy(target);
  s.route = [];
  for (let j = end; j !== -1; j = parent[j]) s.route.push(j);
  s.route.reverse();
  s.mode = kind;
  s.waypoint = 0;
  s.timer = (cost[end] / game.profile.speed) * 1.55 + 1;
  s.check = 0;
  s.pace = 1;
  s.bestRemaining = Infinity;
  s.stuckTime = 0;
  return true;
}

// Smooth each corner only as far as the agent can actually walk. Recheck
// after crowd avoidance moves the agent off the previous segment.
export function followRoute(nav, a, dt) {
  const s = a.steering;
  s.check -= dt;
  if (s.timer <= 0 || a.pos.distanceToSquared(s.destination) < 0.32 ** 2) return false;
  if (s.check > 0 && a.pos.distanceToSquared(s.goal) > 0.42 ** 2) return true;
  s.check = 0.12;
  const last = Math.min(s.route.length - 1, s.waypoint + 7);
  for (let i = last; i >= s.waypoint; i--) {
    const p = nav.points[s.route[i]];
    if (!nav.walkable(a.pos, p)) continue;
    const remaining = s.route.length - i + a.pos.distanceTo(p);
    if (remaining < s.bestRemaining - 0.18 || i > s.waypoint) {
      s.bestRemaining = remaining;
      s.stuckTime = 0;
    } else s.stuckTime += 0.12;
    if (s.stuckTime > 0.96) return false;
    s.waypoint = i;
    s.goal.copy(p);
    return true;
  }
  return false;
}

// Require a nearby place to reappear as well as a hidden position. For
// low dividers, standing up in the same cell can be the whole peek.
export function findCover(game, a, noise) {
  const { nav, player } = game,
    s = a.steering;
  targetEye.copy(player.eye);
  const { queue, count, cost } = explore(nav, a.pos, 7);
  let best = -Infinity;
  for (let i = 0; i < count; i++) {
    const node = queue[i],
      p = nav.points[node];
    if (p.distanceToSquared(player.pos) < 4 ** 2 || Math.abs(p.y - a.pos.y) > 0.35) continue;
    if (canSee(game, p, 1.13)) continue;
    const low = canSee(game, p);
    if (!low && canSee(game, p, 1.74)) continue;
    const score = 4 - cost[node] * 0.54 - crowdCost(game, a, p) + noise(s) * 0.7 + (low ? 0 : 0.8);
    if (score <= best || !nav.walkable(a.pos, p)) continue;
    if (low) probe.copy(p);
    else {
      let opening = false;
      const dx = targetEye.x - p.x,
        dz = targetEye.z - p.z;
      const inv = 1 / Math.hypot(dx, dz);
      for (const offset of [1.25, -1.25, 2.35, -2.35, 3.15, -3.15]) {
        probe.copy(p);
        probe.x += offset * dz * inv * a.strafe;
        probe.z -= offset * dx * inv * a.strafe;
        if (nav.walkable(p, probe) && canSee(game, probe)) {
          opening = true;
          break;
        }
      }
      if (!opening) continue;
    }
    best = score;
    s.goal.copy(p);
    s.peek.copy(probe);
    s.low = low;
  }
  if (best === -Infinity) return false;
  s.mode = 'cover';
  s.timer = a.pos.distanceTo(s.goal) / game.profile.speed + 0.82;
  s.coverDelay = 3.4 + noise(s) * 2;
  s.pace = 1;
  return true;
}

// Teammates can share a sighting. Without one, keep a snapshot rather
// than a reference to the live player transform. Noise gives a coarse
// search area. A quiet player can leave that area undetected.
export function updateContact(game) {
  const { player, actors, nav, elapsed, arena } = game;
  const known = game.contact;
  const witness = actors.find((a) => a.health && a.steering?.inView);
  if (witness) {
    known.pos.copy(witness.steering.lastSeen);
    known.time = elapsed;
  } else if (elapsed - known.time > 0.55) {
    const radius =
      player.shotAge < 0.14
        ? 30
        : player.gait.sprint > 0.3
          ? 17
          : player.motion > 0.42 && !player.crouch
            ? 9
            : 0;
    if (radius && actors.some((a) => a.health && a.pos.distanceToSquared(player.pos) < radius * radius)) {
      probe.copy(player.pos);
      probe.x = Math.round(probe.x / 4) * 4;
      probe.z = Math.round(probe.z / 4) * 4;
      known.pos.copy(nav.points[nav.cell(probe)]);
      known.time = elapsed;
    } else if (
      elapsed - known.time > 10 ||
      (elapsed - known.time > 4 &&
        actors.some((a) => a.health && a.pos.distanceToSquared(known.pos) < 3 ** 2))
    ) {
      // Fan back out when the group has searched the last reported spot.
      known.index = (known.index + 1) % arena.patrolPoints.length;
      known.pos.fromArray(arena.patrolPoints[known.index]);
      known.time = elapsed - 1;
    }
  }
  nav.update(known.pos);
}
