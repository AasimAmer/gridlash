import { crowdCost, chooseRoute, followRoute, findCover } from './botRoutes.js';
import { Vector3 } from 'three';
import { clamp, damp, move, visible, floorAt } from './physics.js';

// Positions on the same team have different comfortable ranges and preferred
// approach sides. The ranges are soft: they never keep a unit on a fixed orbit.
const roles = [
  { range: 6.8, side: 1, width: 2.6 },
  { range: 10, side: -1, width: 4.5 },
  { range: 8.8, side: 1, width: 4 },
  { range: 13, side: -1, width: 2.3 },
  { range: 6.3, side: -1, width: 3 },
  { range: 11, side: 1, width: 3.6 },
];

export function resetBotMovement(a, seed = Math.floor(Math.random() * 4294967296)) {
  const role = roles[a.id % roles.length];
  a.strafe = role.side;
  a.duck = 0;
  a.crouch = false;
  a.sprint = 0;
  a.velocity = new Vector3();
  a.motion = 0;
  a.fallSpeed = 0;
  a.airborne = false;
  a.steering = {
    role,
    goal: a.pos.clone(),
    peek: a.pos.clone(),
    mode: 'start',
    timer: 0,
    seen: 0,
    inView: false,
    stalled: 0,
    coverDelay: 0.75 + a.id * 0.11,
    routeDelay: a.id === 0 ? 5 : 0,
    preference: a.id === 1 || a.id === 3 ? 'high' : 'flank',
    lastSeen: a.pos.clone(),
    routeTarget: a.pos.clone(),
    memory: 0,
    destination: null,
    route: null,
    pace: 1,
    turnRate: 0,
    seed,
  };
}

// Separate sequences prevent one unit's route choices changing all the others.
function random(state) {
  state.seed = (Math.imul(1664525, state.seed) + 1013904223) >>> 0;
  return state.seed / 4294967296;
}

const candidate = new Vector3(),
  eye = new Vector3(),
  toward = new Vector3();

function plan(game, a, dir, distance, sight, melee, speed) {
  const s = a.steering;
  const { nav, player } = game;
  const range = melee ? 1.8 : s.role.range + (random(s) - 0.5) * 2.8;
  const gap = distance - range;
  s.pace = 1;
  if (!melee && !s.routeDelay && (!sight || distance > 5.5) && !a.airborne) {
    let kind = s.preference;
    if (kind === 'high' && a.pos.y > 1.7) kind = 'flank';
    const active = game.actors.filter((b) => b !== a && b.health && b.steering?.route);
    const limit = Math.max(1, Math.ceil(game.actors.length * 0.6));
    if (active.length < limit && active.filter((b) => b.steering.mode === kind).length < 2) {
      const target = sight ? player.pos : s.memory ? s.lastSeen : nav.target;
      if (chooseRoute(game, a, kind, target, random)) {
        s.preference = kind === 'flank' && random(s) < 0.65 ? 'high' : 'flank';
        if (followRoute(nav, a, 0)) return;
        s.route = s.destination = null;
      }
    }
    s.routeDelay = 1.4 + random(s);
  }
  // Re-plan frequently during pursuit, less often when committed to a
  // visible point. Paths on the shared field always respect low obstacles.
  if (!sight || ((melee || (gap > 3 && a.pos.y < player.pos.y + 0.55)) && !nav.walkable(a.pos, player.pos))) {
    s.mode = 'pursuit';
    if (!sight && s.memory && nav.walkable(a.pos, s.lastSeen) && a.pos.distanceToSquared(s.lastSeen) > 0.49)
      s.goal.copy(s.lastSeen);
    else s.goal.copy(nav.next(a.pos, a.id % 2));
    s.timer = 0.12;
    return;
  }
  if (melee) {
    s.mode = 'pursuit';
    s.goal.copy(player.pos).addScaledVector(dir, -Math.min(distance, range));
    s.timer = 0.11;
    return;
  }

  const side = s.mode === 'start' ? s.role.side : random(s) < 0.67 ? -a.strafe : a.strafe;
  const lateral = s.role.width * (0.66 + random(s) * 0.6);
  const forward = clamp(gap, -3.2, 4.8 + random(s) * 2.6);

  s.pace = gap > 3 ? 0.91 + 0.09 * random(s) : 0.61 + random(s) * 0.26;
  let best = -Infinity;
  // Test diagonal, lateral and straight alternatives. The chosen destination
  // stays in world space even as the player sidesteps or turns.
  for (const f of [forward, forward * 0.5, gap > 0 ? 0.85 : -0.85]) {
    for (const scale of [1, -1, 0.54, -0.54, 0]) {
      const slide = lateral * side * scale;
      const travel = Math.hypot(f, slide);
      if (travel < 1 || (gap > 5 && f < 2)) continue;
      candidate.copy(a.pos).addScaledVector(dir, f);
      candidate.x -= slide * dir.z;
      candidate.z += slide * dir.x;
      if (!nav.walkable(a.pos, candidate)) continue;
      eye.copy(candidate).y += 1.54;
      const covered = !visible(game.arena.colliders, eye, player.eye);
      if (covered) continue;
      const radius = candidate.distanceTo(player.pos);
      if (radius < 3.3 && radius < distance) continue;
      const spread = (scale > 0 ? 0.6 : 0) + Math.abs(scale) * 1.3;
      const score =
        spread - Math.abs(radius - range) * 0.82 - crowdCost(game, a, candidate) + random(s) * 0.6;
      if (score > best) {
        best = score;
        s.goal.copy(candidate);
        s.mode = 'move';
        s.timer = travel / (speed * s.pace) + 0.48;
        if (slide) a.strafe = Math.sign(slide);
      }
    }
  }
  if (best === -Infinity) {
    s.mode = gap > 2 ? 'pursuit' : 'hold';
    s.goal.copy(gap > 2 ? nav.next(a.pos, a.id % 2) : a.pos);
    s.timer = 0.38;
  }
}

function decide(game, a, dt, dir, distance, sight, melee, speed) {
  const s = a.steering;
  s.timer -= dt;
  s.inView = sight;
  s.seen = sight ? 0.48 : Math.max(0, s.seen - dt);
  if (sight) {
    s.lastSeen.copy(game.player.pos);
    s.memory = 2.25;
  } else s.memory = Math.max(0, s.memory - dt);
  s.coverDelay = Math.max(0, s.coverDelay - dt);
  s.routeDelay = Math.max(0, s.routeDelay - dt);
  if (s.melee !== melee) {
    s.melee = melee;
    s.timer = 0;
    s.mode = 'start';
    s.route = s.destination = null;
  }
  const hurt = a.stagger > 0.52;
  if (s.route) {
    const lostGoal = sight && s.routeTarget.distanceToSquared(game.player.pos) > 12 ** 2;
    if (!hurt && !lostGoal && !(sight && distance < 3.8) && followRoute(game.nav, a, dt)) return;
    const arrived = a.pos.distanceToSquared(s.destination) < 0.5 ** 2;
    s.route = s.destination = null;
    s.routeDelay = 3.3 + random(s) * 2.7;
    s.timer = 0;
    if (arrived && sight && !hurt) {
      s.mode = 'hold';
      s.timer = 0.46 + 0.45 * random(s);
      return;
    }
  }
  const arrived = s.goal.distanceToSquared(a.pos) < 0.15 ** 2;
  if (s.mode === 'cover' && arrived) {
    s.mode = 'hidden';
    s.timer = 0.42 + 0.46 * random(s);
    return;
  }
  if (s.mode === 'hidden' && s.timer <= 0 && game.nav.walkable(a.pos, s.peek)) {
    s.mode = 'peek';
    s.goal.copy(s.peek);
    s.timer = 1.8;
    s.pace = 0.82;
    return;
  }
  if (
    !melee &&
    sight &&
    !a.airborne &&
    distance > 4 &&
    !s.coverDelay &&
    (hurt || (a.shot > 0.58 && distance < 20)) &&
    !['cover', 'hidden', 'peek'].includes(s.mode)
  ) {
    if (findCover(game, a, random)) return;
    s.coverDelay = 0.38;
  }
  if (
    s.timer <= 0 ||
    (!s.seen && (s.mode === 'move' || s.mode === 'hold')) ||
    (s.mode === 'pursuit' && ((sight && !melee && distance < s.role.range + 2) || (arrived && distance > 3)))
  ) {
    // Stagger heavy multi-candidate replanning to at most 1 bot per tick to prevent frame spikes.
    if (s.mode !== 'start' && game._planTick != null && game._lastPlanTick === game._planTick) {
      s.timer = Math.max(s.timer, 0.02);
    } else {
      game._lastPlanTick = game._planTick;
      plan(game, a, dir, distance, sight, melee, speed);
    }
  } else if ((s.mode === 'move' || s.mode === 'peek') && arrived) {
    if (s.mode === 'peek' && !sight && a.duck > 0.04) return;
    const peeked = s.mode === 'peek';
    s.mode = 'hold';
    s.timer = peeked
      ? (game.profile.delay || 0.8) + 0.52
      : distance > s.role.range + 5
        ? 0.12
        : 0.29 + 0.44 * random(s) + (a.burst ? 0.14 : 0);
  }
}

function separate(game, a, desired, speed) {
  for (const b of game.actors) {
    if (b === a || !b.health || Math.abs(b.pos.y - a.pos.y) > 1.9) continue;
    const x = a.pos.x - b.pos.x,
      z = a.pos.z - b.pos.z;
    if (x * x + z * z > 3 * 3) continue;
    // Predict approaching neighbors a fraction of a step ahead. When
    // head-on, both units sidestep to the same relative side to pass.
    const px = x + (a.velocity.x - b.velocity.x) * 0.23;
    const pz = z + (a.velocity.z - b.velocity.z) * 0.23;
    const near = Math.hypot(px, pz);
    const d = Math.hypot(x, z) || 0.001;
    const force = Math.max(0, 1.25 - d) * 1.65;
    const dodge = Math.max(0, 1.12 - near) * 0.75;
    desired.x += (speed * (x * force - z * dodge)) / d;
    desired.z += (speed * (z * force + x * dodge)) / d;
  }
  const x = a.pos.x - game.player.pos.x,
    z = a.pos.z - game.player.pos.z;
  const d = Math.hypot(x, z);
  if (d < 1.2 && d > 0.001 && Math.abs(a.pos.y - game.player.pos.y) < 1.9) {
    desired.x += (speed * (1.2 - d) * x) / d;
    desired.z += (speed * (1.2 - d) * z) / d;
  }
  desired.clampLength(0, speed);
}

export function steerBot(game, a, dt, dir, distance, sight, melee, pressure) {
  if (dt <= 0 || (a.id === 0 && game.elapsed < 0.55)) return;
  const speed = game.profile.speed * pressure,
    s = a.steering;
  decide(game, a, dt, dir, distance, sight, melee, speed);
  a.crouch = s.mode === 'hidden' || (s.mode === 'cover' && s.low && s.goal.distanceToSquared(a.pos) < 0.62);
  a.duck = damp(a.duck, a.crouch ? 1 : 0, 16, dt);
  toward.subVectors(s.goal, a.pos).y = 0;
  const remaining = toward.length();
  const acceleration = speed * 5.7;
  const limit = Math.min(
    speed * s.pace * (1 - 0.37 * a.duck),
    Math.sqrt(2 * acceleration * remaining) * 0.86,
    remaining * 10,
  );
  toward.setLength(s.mode === 'hold' || s.mode === 'hidden' ? 0 : limit);
  separate(game, a, toward, speed);
  // Integrate velocity with bounded acceleration and brake before the goal,
  // including a full transfer of weight when reversing direction.
  toward.sub(a.velocity).clampLength(0, acceleration * dt);
  a.velocity.add(toward);
  const { x, z } = a.pos;
  move(a.pos, a.velocity.x * dt, a.velocity.z * dt, game.arena, 0.32);
  const ground = floorAt(game.arena, a.pos, 0.32);
  a.fallSpeed += 29 * dt;
  a.pos.y = Math.max(ground, a.pos.y - a.fallSpeed * dt);
  a.airborne = a.pos.y > ground;
  if (!a.airborne) a.fallSpeed = 0;
  a.velocity.set((a.pos.x - x) / dt, 0, (a.pos.z - z) / dt);
  const current = a.velocity.length();
  a.motion = damp(a.motion, current / speed, 16, dt);
  const blocked = remaining > 0.65 && current < 0.2 && s.mode !== 'hold' && s.mode !== 'hidden';
  s.stalled = blocked ? s.stalled + dt : 0;
  if (s.stalled > 0.16) {
    s.timer = 0;
    s.stalled = 0;
  }
  a.sprint = !sight && current > speed * 0.86 && (s.route || s.mode === 'pursuit') ? 1 : 0;
  const facing = sight
    ? dir
    : s.seen || s.mode === 'hidden' || s.mode === 'peek'
      ? toward.subVectors(s.lastSeen, a.pos).setY(0)
      : a.velocity;
  let desiredTurn = 0;
  if (facing.lengthSq() > 0.08) {
    const turn = Math.atan2(-facing.x, -facing.z) - a.yaw;
    const angle = Math.atan2(Math.sin(turn), Math.cos(turn));
    desiredTurn = clamp(11 * angle, -6, 6);
  }
  // A damped turn rate absorbs one-frame heading changes around corners.
  s.turnRate = damp(s.turnRate, desiredTurn, 35, dt);
  a.yaw += s.turnRate * dt;
}
