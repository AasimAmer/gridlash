import { Matrix4, Vector3 } from 'three';
import { clamp, damp } from './physics.js';
import { WEAPONS } from './config.js';

const smooth = (x) => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
const PI = Math.PI;
const ankle = 0.106;
const axis = new Vector3(),
  bend = new Vector3(),
  right = new Vector3(),
  up = new Vector3(),
  back = new Vector3(),
  target = new Vector3(),
  pole = new Vector3();
const basis = new Matrix4();

// Two-bone IK. The pole picks the plane of the bend. Both pieces share
// that plane, so a knee plate never spins around the shin during a turn.
function align(bone, end) {
  up.subVectors(bone.position, end).normalize();
  back.crossVectors(right, up);
  bone.quaternion.setFromRotationMatrix(basis.makeBasis(right, up, back));
}
function solve(base, joint, end, hint, upper, lower) {
  axis.subVectors(end, base.position);
  const distance = Math.max(axis.length(), 0.001);
  axis.multiplyScalar(1 / distance);
  bend.copy(hint).addScaledVector(axis, -hint.dot(axis));
  if (bend.lengthSq() < 1e-6) bend.set(0, 0, -1).addScaledVector(axis, axis.z);
  bend.normalize();
  right.crossVectors(axis, bend).normalize();
  const d = clamp(distance, Math.abs(upper - lower) + 0.001, upper + lower - 0.001);
  const projection = (upper * upper - lower * lower + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, upper * upper - projection * projection));
  joint.position.copy(base.position).addScaledVector(axis, projection).addScaledVector(bend, h);
  align(base, joint.position);
  align(joint, end);
}

function newStride(a) {
  const seed = typeof a.id === 'number' ? a.id : String(a.id).charCodeAt(0);
  const gait = {
    owner: a,
    life: a.life,
    last: a.pos.clone(),
    yaw: a.yaw,
    heading: a.yaw,
    pace: 0,
    vx: 0,
    vz: 0,
    clock: 0,
    turn: 0,
    lead: seed % 2,
    load: 0,
    bob: 0,
    twist: 0,
    lean: 0,
    drive: 0,
    crouch: a.crouch ? 1 : 0,
    ready: a.aimTime > 0 ? 1 : 0,
    pitch: 0,
    breath: seed * 2.4,
    recoil: 0,
    shock: 0,
    headSnap: 0,
    hitPower: 1,
    hitBack: 1,
    side: 1,
    shot: a.lastShot,
    strike: 1,
    weapon: a.weapon,
    draw: 1,
    sprint: 0,
    air: 0,
    landing: 1,
    airborne: false,
    aim: 0,
    hit: a.lastHit,
    fall: 0,
    feet: [-1, 1].map((side) => ({ side, x: 0, z: 0, yaw: a.yaw, progress: 1, age: 1, lift: 0, pitch: 0 })),
  };
  for (const foot of gait.feet) {
    rest(foot, gait, a.pos.x, a.pos.z, 0);
    foot.x = foot.homeX;
    foot.z = foot.homeZ;
    foot.yaw = foot.homeYaw;
  }
  return gait;
}

// Store the planted sole in world coordinates. A moving pelvis cannot drag
// a supporting foot, even when the torso turns or the render rate changes.
function rest(foot, g, x, z, run) {
  const w = foot.side * (0.202 - 0.082 * run);
  const offset = foot.side * (0.107 - 0.098 * run);
  const c = Math.cos(g.heading),
    s = Math.sin(g.heading);
  foot.homeX = x + c * w + s * offset;
  foot.homeZ = z - s * w + c * offset;
  foot.homeYaw = g.heading - foot.side * (0.16 - 0.1 * run);
  foot.error = Math.hypot(foot.homeX - foot.x, foot.homeZ - foot.z);
}

function lift(foot, duration, travel) {
  foot.fromX = foot.x;
  foot.fromZ = foot.z;
  foot.fromYaw = foot.yaw;
  foot.progress = 0;
  foot.duration = duration;
  foot.height = travel;
  foot.age = 0;
}

function stride(g, x, z, yaw, dt, vx, vz) {
  g.vx = damp(g.vx, vx, 32, dt);
  g.vz = damp(g.vz, vz, 32, dt);
  const speed = Math.hypot(g.vx, g.vz);
  const run = smooth((speed - 0.4) / 2.65);
  const moving = speed > 0.24;
  const forward = -g.vx * Math.sin(yaw) - g.vz * Math.cos(yaw);
  const lateral = g.vx * Math.cos(yaw) - g.vz * Math.sin(yaw);
  // During a sidestep the pelvis opens into the travel direction. Switch
  // to a backpedal only after an unambiguous change of direction.
  const ratio = forward / (speed + 0.001);
  if (ratio < -0.74) g.reverse = true;
  else if (ratio > -0.48) g.reverse = false;
  const angle = clamp(Math.atan2(-lateral * (g.reverse ? -1 : 1), Math.abs(forward) + 0.15), -1.08, 1.08);
  const desired = yaw + angle * smooth(speed / 1.3);
  const turn = wrap(desired - g.heading);
  g.heading += clamp(damp(0, turn, 12, dt), -6.6 * dt, 6.6 * dt);
  g.turn = damp(g.turn, clamp(turn, -0.8, 0.8), 10, dt);
  g.drive = damp(g.drive, clamp(forward / 4, -1, 1), 10, dt);
  g.lean = damp(g.lean, clamp(lateral / 3.6, -1, 1), 10, dt);
  g.pace = damp(g.pace, run, 14, dt);
  const cadence = Math.min(4.7, 1.22 + 1.16 * Math.sqrt(speed));
  // At a walk the stance phases overlap. Faster steps leave a short
  // flight phase; contact time shrinks to stay within the leg's reach.
  const contact = Math.min(1.12 / cadence, 0.57 / (speed + 0.01));
  const seconds = 2 / cadence - contact;
  g.clock -= dt;
  let landed = 0;
  for (const f of g.feet) {
    rest(f, g, x, z, run);
    f.age += dt;
    if (f.progress >= 1) continue;
    f.progress += dt / f.duration;
    if (f.progress >= 1 - 1e-8) f.progress = 1;
    const t = f.progress,
      k = smooth(t),
      arc = Math.sin(PI * t);
    const ahead = (1 - t) * f.duration + Math.min(contact * 0.395, 0.135);
    const lift = (f.height + 0.075 * run) * arc ** 1.45;
    f.x = f.fromX + (f.homeX + g.vx * ahead - f.fromX) * k;
    f.z = f.fromZ + (f.homeZ + g.vz * ahead - f.fromZ) * k;
    f.yaw = f.fromYaw + wrap(f.homeYaw - f.fromYaw) * k;
    f.pitch = arc * clamp(forward / 3, -0.55, 1) * (-0.35 - 0.66 * Math.cos(PI * t));
    f.lift = lift + Math.max(-0.17 * f.pitch, 0.078 * f.pitch);
    if (t >= 1) {
      f.age = 0;
      f.lift = f.pitch = 0;
      if (speed > 0.6) landed = f.side;
    }
  }
  // A fast change of direction can unload the opposite leg before its
  // usual toe-off. Release that foot immediately, regardless of phase.
  const [f0, f1] = g.feet;
  let index = g.lead;
  const both = f0.progress === 1 && f1.progress === 1;
  if (both) {
    const favor = (f) =>
      f.error + 0.15 * Math.abs(wrap(f.homeYaw - f.yaw)) + 0.04 * ((x - f.x) * g.vx + (z - f.z) * g.vz);
    if (!moving || g.clock < -0.05 || Math.max(f0.error, f1.error) > 0.31)
      index = favor(f0) > favor(f1) ? 0 : 1;
  } else if (f0.progress === 1 || f1.progress === 1) index = f0.progress === 1 ? 0 : 1;
  const foot = g.feet[index],
    other = g.feet[1 - index];
  const dx = foot.x - x - foot.side * 0.119 * Math.cos(g.heading);
  const dz = foot.z - z + foot.side * 0.119 * Math.sin(g.heading);
  const urgent = dx * dx + dz * dz > 0.297 ** 2;
  const adjust = foot.error > 0.112 || Math.abs(wrap(foot.homeYaw - foot.yaw)) > 0.52;
  const walking = moving && g.clock <= 0 && other.progress >= 1 - run * 0.47;
  const settling = !moving && adjust && both;
  if (foot.progress === 1 && (urgent || walking || settling)) {
    const start = both && Math.min(foot.age, other.age) > 0.16;
    const duration = settling ? 0.17 : start ? 0.225 : clamp(seconds, 0.2, 0.415);
    // A sudden sprint can release both soles in quick succession. Finish
    // the leading swing sooner to keep the landings staggered.
    if (other.progress < 1) {
      const gap = Math.min(0.195, 0.46 * duration);
      other.duration = Math.min(other.duration, (duration - gap) / (1 - other.progress));
    }
    lift(foot, duration, 0.052 + 0.063 * run);
    g.lead = 1 - index;
    g.clock = start ? 0.17 : 1 / cadence;
  }
  const [left, right] = g.feet;
  const weight = (f) => (f.progress === 1 ? 1 : 1 - Math.sin(f.progress * PI));
  g.load = damp(g.load, weight(right) - weight(left), 20, dt);
  const compression = (f) => (f.progress === 1 ? Math.sin(PI * Math.min(1, f.age / contact)) : 0);
  g.bob = damp(g.bob, Math.max(compression(left), compression(right)), 27, dt);
  const lunge = (left.x - right.x) * Math.sin(g.heading) + (left.z - right.z) * Math.cos(g.heading);
  g.twist = damp(g.twist, clamp(lunge * 0.118, -0.115, 0.115) * run, 20, dt);
  return landed;
}

// Server snapshots arrive at 20 Hz. Run a continuous phase in between
// samples, easing out network jitter without queuing actions after a swap.
function reloadPhase(g, a, dt) {
  const duration = WEAPONS[a.weapon]?.reload;
  const progress = a.health && duration && a.reload >= 0 ? a.reload : -1;
  if (progress < 0 || g.reloadId !== a.weapon || g.reload < 0) {
    g.reload = progress;
  } else {
    const predicted = g.reload + dt / duration;
    g.reload = clamp(damp(predicted, progress, 12, dt), g.reload, 1);
  }
  g.reloadId = a.weapon;
}

const phase = (p, start, end) => smooth((p - start) / (end - start));
const pulse = (p, a, b, c, d) => phase(p, a, b) * (1 - phase(p, c, d));

// Compact third-person choreography. The hand follows the same local
// cell transform as the prop, so a running or crouching unit stays aligned.
function propPose(rig, p) {
  const { equipped: id, carry, hands, prop } = rig;
  const { cell, item, origin } = prop;
  cell.position.copy(origin);
  cell.rotation.set(0, 0, 0);
  if (p < 0) return;
  const brace = pulse(p, 0, 0.21, 0.79, 1);
  const hand = hands[id === 'sniper' ? 1 : 0];
  const v = cell.position;
  let grip;
  carry.rotation.x *= 1 - brace * 0.85;
  if (id === 'pistol') {
    const release = pulse(p, 0.18, 0.42, 0.45, 0.64);
    const snap = pulse(p, 0.6, 0.65, 0.66, 0.74);
    carry.rotation.x += 0.46 * brace - 0.115 * snap;
    carry.rotation.z -= 0.28 * brace;
    carry.position.z += 0.036 * brace;
    v.y -= 0.305 * release;
    v.x -= 0.13 * release;
    cell.rotation.z = -0.44 * release;
    grip = pulse(p, 0.08, 0.34, 0.7, 0.92);
    target.set(-0.038, -0.052, 0);
    hand.rotation.x = -0.56 * grip;
  } else if (id === 'rifle') {
    const draw = pulse(p, 0.21, 0.39, 0.52, 0.665);
    const tap = pulse(p, 0.68, 0.81, 0.82, 0.95);
    carry.rotation.z -= 0.51 * brace;
    carry.rotation.y += 0.28 * brace;
    carry.position.y -= 0.065 * brace;
    carry.position.z += 0.047 * brace;
    v.y -= 0.259 * draw;
    v.x -= 0.122 * draw;
    v.z += 0.048 * draw;
    cell.rotation.z = -0.31 * draw;
    grip = pulse(p, 0.045, 0.21, 0.82, 0.96);
    target.set(-0.047, -0.052 + 0.185 * tap, 0.02 + 0.04 * tap);
    hand.rotation.z = -0.55 * grip + 0.48 * tap;
  } else if (id === 'marksman') {
    const turn = pulse(p, 0.12, 0.24, 0.57, 0.745);
    const spin = phase(p, 0.32, 0.62);
    const out = pulse(p, 0.23, 0.37, 0.58, 0.72);
    carry.rotation.z -= 0.58 * brace;
    carry.rotation.y += 0.34 * brace;
    carry.rotation.x -= 0.13 * brace;
    v.x -= 0.288 * out;
    v.y -= 0.063 * out;
    v.z -= 0.045 * out;
    cell.rotation.x = turn * 0.72 + spin * 2 * PI;
    grip = pulse(p, 0.04, 0.18, 0.76, 0.945);
    target.set(-0.044, 0, 0);
    hand.rotation.x = turn * 0.84;
  } else {
    const lift = pulse(p, 0.2, 0.39, 0.57, 0.72);
    const seal = pulse(p, 0.73, 0.85, 0.86, 0.94);
    carry.rotation.z += 0.39 * brace;
    carry.rotation.x -= 0.25 * brace;
    carry.rotation.y += 0.18 * brace;
    carry.position.y -= 0.084 * brace;
    v.x += 0.214 * lift;
    v.y += 0.137 * lift;
    v.z -= 0.021 * lift;
    cell.rotation.z = -0.33 * lift;
    grip = pulse(p, 0.055, 0.195, 0.855, 0.987);
    target.set(0.044, 0.035 * seal, 0.013 + 0.055 * seal);
    hand.rotation.z = 0.57 * grip + 0.24 * lift;
  }
  target.applyQuaternion(cell.quaternion).add(v).multiplyScalar(item.scale.x);
  hand.position.lerp(target, grip);
}

function pose(rig, g, a, ramp) {
  const { body, spine, neck, carry, legs, calves, feet, arms, forearms, hands } = rig;
  const yaw = a.yaw;
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  const hipYaw = wrap(g.heading - yaw) + g.twist;
  const breath = Math.sin(g.breath);
  const slide = g.slide || 0;
  const down = smooth(g.fall / 0.35),
    drop = smooth((g.fall - 0.1) / 0.3);
  const side = g.side || 1;
  const move = g.pace;
  const weight = g.load * (0.037 - 0.017 * move);
  const power = g.hitPower || 1;
  const hitBack = g.hitBack ?? 1;
  // Fast visceral hit recoil curve + head whiplash + directional fatal stagger!
  const brace = g.shock;
  const headWhip = g.headSnap || 0;
  const deathWhip = !a.health ? Math.sin(Math.PI * smooth(g.fall / 0.24)) * Math.min(1.45, power) : 0;
  const compression = pulse(g.landing, 0, 0.21, 0.21, 1);
  const hipHeight =
    0.838 +
    0.013 * move +
    0.004 * breath -
    (0.012 + 0.047 * move) * g.bob -
    0.405 * g.crouch -
    0.115 * slide -
    0.49 * down -
    0.09 * compression -
    0.055 * g.air -
    0.058 * Math.min(1.4, power) * brace * (1 - down);
  body.position.set(
    weight * Math.cos(hipYaw) + side * 0.042 * power * brace * (1 - down),
    hipHeight,
    -weight * Math.sin(hipYaw) +
      0.07 * g.crouch +
      0.04 * down +
      0.068 * hitBack * power * brace * (1 - down) +
      0.16 * hitBack * drop,
  );
  body.rotation.set(
    0.08 * hitBack * power * brace * (1 - down),
    hipYaw - 0.14 * side * power * brace * (1 - down),
    0.041 * g.load + 0.095 * side * power * brace * (1 - down),
    'YXZ',
  );
  for (let i = 0; i < 2; i++) {
    const f = g.feet[i],
      foot = feet[i];
    const dx = f.x - a.pos.x,
      dz = f.z - a.pos.z;
    foot.position.set(
      c * dx - s * dz,
      ankle + f.lift * (1 - down) + 0.09 * down,
      s * dx + c * dz + 0.22 * down,
    );
    foot.rotation.set(f.pitch * (1 - down) - 0.7 * down, wrap(f.yaw - yaw), 0, 'YXZ');
    if (slide > 0) {
      foot.position.z += (-0.55 + i * 0.32 - foot.position.z) * slide;
      foot.position.y += (0.11 - foot.position.y) * slide;
      foot.rotation.x += 0.36 * slide;
    }
    f.contactY = 0;
    f.tiltX = f.tiltZ = 0;
    if (ramp) {
      const { axis, start, grade } = ramp.slope;
      const along = (f[axis] - start) * grade;
      f.contactY = clamp(clamp(along, 0, ramp.max.y) - a.pos.y, -0.33, 0.2);
      foot.position.y += f.contactY;
      if (along > 0 && along < ramp.max.y) {
        const angle = Math.atan(grade) * (1 - g.air);
        f.tiltX = -angle * (axis === 'x' ? Math.sin(f.yaw) : Math.cos(f.yaw));
        f.tiltZ = angle * (axis === 'x' ? Math.cos(f.yaw) : -Math.sin(f.yaw));
        foot.rotation.x += f.tiltX;
        foot.rotation.z += f.tiltZ;
      }
    }
    if (g.air > 0) {
      const lead = f.side === 1;
      foot.position.x += (f.side * 0.14 - foot.position.x) * g.air;
      foot.position.y += (ankle + (lead ? 0.156 : 0.29) - foot.position.y) * g.air;
      foot.position.z += ((lead ? -0.235 : 0.244) - foot.position.z) * g.air;
      foot.rotation.x += ((lead ? 0.19 : -0.68) - foot.rotation.x) * g.air;
    }
    const hip = legs[i].position
      .set(0.119 * f.side, 0, 0)
      .applyQuaternion(body.quaternion)
      .add(body.position);
    // Limit the free ankle's arc as it follows a fast pivot. The planted
    // foot never slides; the pelvis absorbs the last few cm of extension.
    const reach = 0.794;
    const free = (f.progress > 0 && f.progress < 1) || down;
    const dxHip = foot.position.x - hip.x,
      dzHip = foot.position.z - hip.z;
    const horizontal = Math.hypot(dxHip, dzHip);
    const limit = Math.sqrt(Math.max(0.33 ** 2, reach ** 2 - (hip.y - foot.position.y) ** 2));
    if (horizontal > limit && free) {
      foot.position.x = hip.x + (dxHip * limit) / horizontal;
      foot.position.z = hip.z + (dzHip * limit) / horizontal;
    }
    const maxY =
      foot.position.y +
      Math.sqrt(Math.max(0, reach ** 2 - (free ? Math.min(limit, horizontal) : horizontal) ** 2));
    body.position.y -= Math.min(
      Math.max(0, body.position.y - (ramp ? 0.62 : 0.787)),
      Math.max(0, hip.y - maxY),
    );
  }
  for (let i = 0; i < 2; i++) {
    const f = g.feet[i];
    const kneeYaw = hipYaw + 0.32 * wrap(f.yaw - yaw - hipYaw) - f.side * (0.12 + 0.17 * g.crouch);
    legs[i].position
      .set(0.119 * f.side, 0, 0)
      .applyQuaternion(body.quaternion)
      .add(body.position);
    pole.set(-Math.sin(kneeYaw), 0, -Math.cos(kneeYaw));
    solve(legs[i], calves[i], feet[i].position, pole, 0.4, 0.4);
  }

  // Counter-rotation stabilizes the gaze while the hips drive each stride.
  // Incoming shots and punches violently twist the struck shoulder and whip the helmet back!
  const lean = -g.lean * 0.118 - 0.042 * g.turn + brace * side * 0.25 * power + deathWhip * side * 0.22;
  const focus = pulse(g.reload, 0, 0.24, 0.71, 0.975);
  const roll = (a.weapon === 'sniper' ? 1 : -1) * focus;
  const incline =
    0.29 * slide -
    0.09 -
    0.135 * g.drive -
    0.09 * g.crouch +
    0.34 * hitBack * power * brace +
    0.32 * hitBack * deathWhip -
    (0.94 + 0.22 * hitBack) * drop;
  const sway = 0.011 * Math.sin(0.6 * g.breath);
  spine.position.copy(body.position);
  spine.position.y += 0.06;
  spine.rotation.set(
    incline + 0.005 * breath - 0.043 * focus,
    -0.21 +
      0.12 * hipYaw -
      0.61 * g.twist +
      sway +
      0.13 * roll -
      0.38 * side * power * brace -
      0.35 * side * deathWhip,
    lean - 0.035 * g.load + 0.56 * side * drop,
    'YXZ',
  );
  neck.position.set(0, 0.594, 0).applyQuaternion(spine.quaternion).add(spine.position);
  neck.rotation.set(
    0.69 * g.pitch * (1 - focus) -
      0.094 +
      0.46 * hitBack * headWhip +
      0.44 * hitBack * deathWhip -
      0.98 * drop -
      0.235 * focus,
    0.08 * hipYaw + sway - 0.36 * side * headWhip - 0.28 * side * deathWhip,
    0.33 * lean + 0.04 * g.ready + 0.3 * side * headWhip + side * 0.54 * down,
    'YXZ',
  );

  const low = 1 - g.ready;
  const melee = a.weapon === 'knife' || a.weapon === 'hands';
  const lift = 0.525 + 0.061 * g.ready - 0.05 * low * move - 0.048 * power * brace - 0.025 * g.crouch;
  carry.position.set(
    0.104 - 0.41 * lean + 0.015 * g.load + 0.02 * low + 0.055 * side * power * brace,
    body.position.y + lift + 0.005 * breath + 0.028 * g.recoil + 0.042 * power * brace,
    -0.356 - 0.055 * g.drive + 0.072 * g.recoil + 0.085 * hitBack * power * brace,
  );
  carry.position.y -= 0.3 * drop;
  carry.position.z -= 0.2 * drop;
  carry.rotation.set(
    g.pitch -
      0.26 * low -
      0.1 * move * low +
      0.107 * g.recoil +
      0.29 * hitBack * power * brace +
      0.26 * deathWhip -
      1.05 * drop,
    0.04 + 0.063 * low - 0.29 * g.twist - 0.24 * side * power * brace,
    lean - 0.045 - 0.07 * low + 0.22 * side * power * brace + 0.48 * side * drop,
    'YXZ',
  );
  // In Versus the remote gloves can leave the shared two-handed grip.
  // Keep the wrist targets in character space, then solve the same elbows.
  if (melee) {
    carry.position.set(0, body.position.y + 0.565, -0.05);
    carry.rotation.set(g.pitch, 0, lean, 'YXZ');
    const cut = a.weapon === 'knife';
    const strike = smooth(g.strike / 0.26) * (1 - smooth((g.strike - 0.3) / 0.7));
    const swing = smooth(g.strike / 0.48) * (1 - smooth((g.strike - 0.48) / 0.52));
    const active = cut ? 1 : (a.attack || 0) % 2;
    for (let i = 0; i < 2; i++) {
      const reach = i === active ? strike : 0;
      const glove = hands[i];
      const sign = 2 * i - 1;
      glove.position.set(
        sign * (0.192 - 0.105 * reach),
        0.015 + 0.017 * sign * g.load + 0.022 * reach,
        -0.322 - 0.224 * reach - 0.041 * g.drive,
      );
      glove.rotation.set(0.17 - reach, sign * 0.11, -sign * 0.38 * reach);
      if (cut && i === 1) {
        glove.position.x -= 0.24 * swing;
        glove.position.y -= 0.092 * swing;
        glove.rotation.set(-0.68 - 0.76 * strike, 0.12, 0.15 + swing * 1.58, 'ZXY');
      }
    }
  } else {
    for (const hand of hands) hand.rotation.set(0, 0, 0);
    if (rig.prop?.cell) {
      hands[0].position.copy(rig.prop.grips[0]);
      hands[1].position.copy(rig.prop.grips[1]);
      propPose(rig, g.reload);
    } else {
      hands[0].position.set(-0.028, -0.043, -0.145);
      hands[1].position.set(0, -0.065, 0.105);
    }
  }
  // Apply draw and focus before solving the arms. The wrists then follow
  // the same carry pivot, including when a snapshot changes mid-stride.
  if (!a.weapon) {
    // The training rig has no remote equipment channel. Ease it down
    // during a run and let the shoulders settle when the bot stops.
    const rest = low * (1 - g.sprint) * (1 - drop);
    carry.position.y -= 0.072 * g.sprint + 0.118 * rest;
    carry.rotation.y += 0.46 * rest;
    carry.position.x -= 0.058 * rest;
    carry.rotation.x -= 0.18 * g.sprint;
    carry.rotation.z += (0.25 + 0.25 * g.twist) * g.sprint;
  }
  if (a.weapon) {
    const draw = (1 - smooth(g.draw / 0.76)) * (1 - focus);
    const settle = pulse(g.draw, 0.38, 0.7, 0.7, 1) * (1 - focus);
    const sight = melee ? 0 : g.aim * (1 - draw) * (1 - focus);
    const twist =
      { pistol: -0.34, rifle: -0.51, marksman: 0.55, sniper: 0.29, knife: -0.65, hands: 0.08 }[a.weapon] || 0;
    carry.position.y += 0.084 * sight - 0.205 * draw + 0.012 * settle;
    carry.position.x += 0.058 * draw - 0.061 * sight;
    carry.position.z += 0.061 * draw - 0.031 * sight;
    carry.rotation.x += -0.55 * draw + 0.036 * settle;
    carry.rotation.z += twist * (draw - 0.081 * settle) + 0.045 * sight;
    neck.rotation.z += 0.105 * sight;
    const sprint = g.sprint * (1 - focus) * (1 - draw) * (1 - sight) * smooth(g.strike / 0.78);
    carry.position.y -= 0.096 * sprint + 0.05 * g.air;
    carry.rotation.x -= 0.27 * sprint + 0.126 * g.air;
    carry.rotation.y += (melee ? 0 : 0.32) * sprint;
    carry.rotation.z += 0.44 * twist * sprint;
    if (melee) {
      for (let i = 0; i < 2; i++) {
        const swing = (i === 0 ? 1 : -1) * g.twist * sprint;
        hands[i].position.z += swing * 0.84;
        hands[i].position.y -= swing * 0.53;
      }
    }
  }
  if (a.showcase) {
    carry.position.set(0.034, body.position.y + 0.314 + 0.005 * breath, -0.31);
    carry.rotation.set(-0.44, 1.04, -0.085, 'YXZ');
  }
  for (let i = 0; i < 2; i++) {
    const sign = i * 2 - 1;
    arms[i].position
      .set(sign * 0.266, 0.496, 0.012)
      .applyQuaternion(spine.quaternion)
      .add(spine.position);
    // During extreme pitch + strafe, tuck the whole loadout closer before
    // either elbow straightens fully. Both wrists stay on the prop.
    if (rig.prop?.cell) {
      target
        .copy(hands[i].position)
        .applyQuaternion(carry.quaternion)
        .add(carry.position)
        .sub(arms[i].position);
      const d = target.length(),
        excess = d - 0.586;
      if (excess > 0)
        carry.position.addScaledVector(target, (0.018 * (1 - Math.exp(-excess / 0.018)) - excess) / d);
    }
  }
  for (let i = 0; i < 2; i++) {
    const sign = i * 2 - 1;
    target.copy(hands[i].position).applyQuaternion(carry.quaternion).add(carry.position);
    pole.set(sign * (0.44 + 0.18 * move), -1, 0.44);
    solve(arms[i], forearms[i], target, pole, 0.3, 0.315);
  }
}

// Called once per rendered character. Subdivide low-frame-rate motion so
// a swing, touchdown or pivot cannot be skipped between animation frames.
export function animateCharacter(model, a, dt, ramp = null) {
  const rig = model.userData;
  let g = rig.stride;
  if (!g || g.owner !== a || g.life !== a.life || g.last.distanceToSquared(a.pos) > 2.25) {
    g = rig.stride = newStride(a);
    dt = 0;
  }
  const dx = a.pos.x - g.last.x,
    dz = a.pos.z - g.last.z;
  const dyaw = wrap(a.yaw - g.yaw);
  const n = Math.ceil(dt * 120);
  let step = 0;
  if (!a.health) g.fall += dt;
  else
    for (let j = 1; j <= n; j++) {
      const k = j / n;
      step =
        stride(g, g.last.x + dx * k, g.last.z + dz * k, g.yaw + dyaw * k, dt / n, dx / dt, dz / dt) || step;
    }
  g.last.copy(a.pos);
  g.yaw = a.yaw;
  g.breath += dt * (2.72 + 0.23 * g.pace);
  if (g.airborne && !a.airborne) g.landing = 0;
  g.landing = Math.min(1, g.landing + dt / 0.247);
  g.airborne = !!a.airborne;
  g.air = damp(g.air, g.airborne ? 1 : 0, 19, dt);
  g.sprint = damp(g.sprint, a.sprint || 0, 22, dt);
  g.slide = damp(g.slide || 0, a.sliding ? 1 : 0, 18, dt);
  g.crouch = damp(g.crouch, a.crouch ? 1 : 0, 16, dt);
  g.pitch = damp(g.pitch, clamp(a.pitch || 0, -0.68, 0.76), 17, dt);
  g.ready = damp(g.ready, a.aimTime === undefined || a.aimTime > 0 ? 1 : 0, 9, dt);
  g.recoil = g.shot !== a.lastShot ? 1 : g.recoil * Math.exp(-21 * dt);
  g.strike = g.shot !== a.lastShot ? 0 : Math.min(1, g.strike + dt / (a.weapon === 'knife' ? 0.4 : 0.28));
  g.shot = a.lastShot;
  if (a.lastHit !== g.hit) {
    g.hit = a.lastHit;
    g.side = a.hitSide || 1;
    g.hitPower = clamp(a.hitPower ?? 1, 0.55, 1.85);
    g.hitBack = clamp(a.hitBack ?? 1, -1, 1);
    g.shock = 1;
    g.headSnap = a.hitHead ? 1.55 : 0.72 * g.hitPower;
  } else {
    g.shock *= Math.exp(-8.2 * dt);
    g.headSnap *= Math.exp(-10.5 * dt);
  }
  if (g.weapon !== a.weapon) {
    g.draw = 0;
    g.drawDuration = g.weapon === 'knife' ? 0.147 : 0.199;
    g.weapon = a.weapon;
    g.strike = 1;
    g.aim = 0;
  }
  if (g.draw < 1) g.draw = Math.min(1, g.draw + dt / g.drawDuration);
  g.aim = damp(g.aim, a.aim || 0, 26, dt);
  reloadPhase(g, a, dt);
  pose(rig, g, a, ramp);
  return g.airborne || a.sliding ? 0 : step;
}
