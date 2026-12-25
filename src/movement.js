import { MathUtils } from 'three';
import { clamp, damp, floorAt, move, ceilingAt } from './physics.js';
import { onStation, PAD_RADIUS } from './stations.js';
import { WEAPONS } from './config.js';

const { smoothstep, lerp } = MathUtils;
const ascent = 25.5,
  descent = 29,
  takeoff = 8.5;
export const JUMP_BUFFER = 0.145;
const grace = 0.078;

export function resetMovement(p) {
  p.velocity.setScalar(0);
  p.grounded = true;
  p.crouch = false;
  p.slide = p.slideLock = p.boost = 0;
  p.pad = null;
  p.vy = p.jump = p.motion = 0;
  p.airJumped = false;
  p.dashTimer = p.dashRecharge = 0;
  p.dashCharges = 2;
  p.dashFov = 0;
  p.eyeHeight = 1.65;
  p.eye.copy(p.pos).y += p.eyeHeight;
  p.gait = {
    grace,
    phase: Math.PI * 0.48,
    stride: 0,
    sprint: 0,
    slide: 0,
    air: 0,
    lift: 0,
    duck: 0,
    duckSpeed: 0,
    dip: 0,
    dipSpeed: 0,
    lateral: 0,
    drive: 0,
    lagX: 0,
    lagZ: 0,
    swayX: 0,
    swayY: 0,
    turnX: 0,
    turnY: 0,
    lastStep: 1,
  };
}

// The mouse rotates the view immediately. Only the hands have inertia.
export function lookImpulse(p, dx, dy) {
  const g = p.gait;
  g.turnX = clamp(g.turnX - dx * 0.008, -2.25, 2.25);
  g.turnY = clamp(g.turnY + dy * 0.006, -1.65, 1.65);
}

// Exact critically damped step. Keep velocity when crouch is reversed
// midway or the landing spring is still moving on a second jump.
function spring(g, key, velocity, target, rate, dt) {
  const error = g[key] - target;
  const push = (g[velocity] + rate * error) * dt;
  const decay = Math.exp(-rate * dt);
  g[key] = target + (error + push) * decay;
  g[velocity] = (g[velocity] - rate * push) * decay;
}

function horizontal(p, keys, sprint, arena, dt, axis) {
  const x = Number(keys.has('KeyD')) - Number(keys.has('KeyA')) + (axis?.x || 0);
  const z = Number(keys.has('KeyS')) - Number(keys.has('KeyW')) + (axis?.z || 0);
  const length = Math.hypot(x, z);
  const c = Math.cos(p.yaw),
    s = Math.sin(p.yaw);
  const speed =
    lerp(sprint ? 10 : 6.95, 3.1, p.gait.duck) * (1 - p.aim * 0.32) * (WEAPONS[p.weapon].mag ? 1 : 1.14);
  const scale = (speed * (p.boost > 0 ? 1.22 : 1)) / Math.max(1, length);
  let tx = (x * c + z * s) * scale,
    tz = (z * c - x * s) * scale;
  if (p.dashTimer > 0 && p.dashDir) {
    tx = p.dashDir.x * 19.5;
    tz = p.dashDir.z * 19.5;
  }
  const v = p.velocity;
  const braking = v.x * tx + v.z * tz < 0;
  // A short ground stop, deliberate air steering, very little drag in
  // free flight. Integrate the exponential itself for stable stop distances.
  // Slide uses the velocity at entry. A small steering force lets the
  // player bend the path but cannot reverse momentum in a single frame.
  const rate =
    p.dashTimer > 0
      ? 36
      : p.slide > 0
        ? 1.74
        : p.grounded
          ? !length
            ? 53
            : braking
              ? 49
              : 34
          : !length
            ? 0.42
            : braking
              ? 3.35
              : 5.4;
  const blend = 1 - Math.exp(-rate * dt);
  const dx = tx * dt + ((v.x - tx) * blend) / rate,
    dz = tz * dt + ((v.z - tz) * blend) / rate;
  const px = p.pos.x,
    pz = p.pos.z;
  move(p.pos, dx, dz, arena, 0.36, p.grounded);
  const mx = p.pos.x - px,
    mz = p.pos.z - pz;
  v.x = Math.abs(dx - mx) > 1e-7 ? 0 : lerp(v.x, tx, blend);
  v.z = Math.abs(dz - mz) > 1e-7 ? 0 : lerp(v.z, tz, blend);
  if (!length && v.lengthSq() < 0.0001) v.setScalar(0);
  p.motion = v.length() / 10;
  const g = p.gait;
  const side = (v.x * c - v.z * s) / 10,
    forward = -(v.x * s + v.z * c) / 10;
  g.lateral = damp(g.lateral, side, 19, dt);
  g.drive = damp(g.drive, forward, 18, dt);
  g.lagX = damp(g.lagX, side - g.lateral, 31, dt);
  g.lagZ = damp(g.lagZ, forward - g.drive, 31, dt);
  return Math.hypot(mx, mz);
}

function jump(p, sound) {
  p.jump = p.gait.grace = 0;
  p.vy = takeoff;
  p.grounded = false;
  sound.jump?.();
}

// Mid-air Exo Double-Jump (called explicitly from Game.press so single ground-jump invariants remain pure).
export function triggerAirJump(p, sound) {
  if (p.grounded || p.gait.grace > 0 || p.airJumped || p.vy >= 4.5 || !p.health) return false;
  p.airJumped = true;
  p.vy = 8.4;
  p.gait.dipSpeed = 1.6;
  p.dashFov = Math.max(p.dashFov || 0, 0.55);
  sound?.airJump?.();
  return true;
}

function vertical(p, arena, sound, dt) {
  const g = p.gait;
  const wasGrounded = p.grounded;
  if (p.jump > 0 && (wasGrounded || g.grace > 0)) jump(p, sound);
  const flying = !p.grounded;
  // Split precisely at the apex so a change of frame rate doesn't change
  // which ledges are reachable.
  const ceiling = ceilingAt(arena, p.pos);
  const up = clamp(p.vy / ascent, 0, dt);
  p.pos.y += up * (p.vy - ascent * up * 0.5);
  p.vy -= ascent * up;
  const down = dt - up;
  p.pos.y += down * (p.vy - descent * down * 0.5);
  p.vy -= descent * down;
  if (p.pos.y > ceiling) {
    p.pos.y = ceiling;
    p.vy = Math.min(0, p.vy);
  }
  const floor = floorAt(arena, p.pos);
  p.grounded = p.pos.y <= floor;
  if (p.grounded) {
    const impact = clamp((-p.vy - 1.7) / 7.6, 0, 1.3);
    p.pos.y = floor;
    p.vy = 0;
    p.airJumped = false;
    g.grace = grace;
    if (flying && impact > 0) {
      g.dipSpeed = -3.85 * impact;
      g.lastStep = 0;
      sound.land?.(impact, g.duck, p.pos.y);
    }
    if (p.jump > 0) jump(p, sound);
  } else {
    g.grace = Math.max(0, g.grace - dt);
  }
  p.jump = Math.max(0, p.jump - dt);
  spring(g, 'dip', 'dipSpeed', 0, 21, dt);
  g.air = damp(g.air, p.grounded ? 0 : 1, p.grounded ? 24 : 17, dt);
  g.lift = damp(g.lift, clamp(p.vy / takeoff, -1, 1), p.grounded ? 30 : 22, dt);
}

function stride(p, distance, sprint, sound, dt) {
  const g = p.gait;
  const speed = p.motion;
  const run = sprint ? smoothstep(speed, 0.42, 0.94) : 0;
  g.sprint = damp(g.sprint, run * (1 - 0.57 * g.air), run > g.sprint ? 16 : 29, dt);
  const strength = p.slide > 0 ? 0 : smoothstep(speed, 0, 0.83) * (1 - 0.5 * g.duck);
  g.stride = damp(g.stride, p.grounded ? strength : 0, 22, dt);
  g.lastStep += dt;
  if (p.grounded && !p.slide && distance > 0) {
    // Phase advances by pi per actual footfall. The leg extends with
    // speed so the cadence stays natural through walk/sprint changes.
    const span = 1.17 + 1.04 * Math.min(1.18, speed);
    const old = g.phase;
    g.phase += (Math.PI * distance) / span;
    if (Math.floor(old / Math.PI) !== Math.floor(g.phase / Math.PI) && g.lastStep > 0.14 && speed > 0.08) {
      sound.step(speed, g.duck, g.phase >= 2 * Math.PI ? 1 : -1, p.pos.y);
      g.lastStep = 0;
    }
    g.phase %= Math.PI * 2;
  }
}

export function stepMovement(p, keys, arena, sound, dt, aiming, firing, axis) {
  const g = p.gait;
  const gun = WEAPONS[p.weapon].mag > 0;
  const wasCrouched = p.crouch;
  p.crouch = keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('KeyC') || keys.has('Slide');
  p.slideLock = Math.max(0, p.slideLock - dt);
  const wasSliding = p.slide > 0;
  if (
    p.crouch &&
    !wasCrouched &&
    p.grounded &&
    !p.slideLock &&
    g.sprint > 0.34 &&
    p.motion > 0.73 &&
    !p.jump
  ) {
    p.slide = 0.68;
    p.slideLock = 1.03;
    p.velocity.setLength(Math.min(14.1, p.velocity.length() + 3.7));
    sound.slide?.();
  }
  if (!p.crouch || p.jump || !p.grounded || p.motion < 0.34) p.slide = 0;
  const pad = arena.stations?.find((s) => s.kind === 'pad' && onStation(s, p.pos, PAD_RADIUS));
  if (p.pad && Math.hypot(p.pos.x - p.pad.x, p.pos.z - p.pad.z) > PAD_RADIUS + 0.16) p.pad = null;
  if (pad && !p.pad && p.grounded) {
    p.pad = pad;
    p.slide = p.jump = g.grace = 0;
    p.grounded = false;
    p.vy = 16.1;
    sound.pickup?.('pad');
  }
  spring(g, 'duck', 'duckSpeed', p.crouch ? 1 : 0, p.crouch ? 32 : 36, dt);
  const sprint =
    (axis?.sprint || keys.has('ShiftLeft') || keys.has('ShiftRight')) &&
    !p.crouch &&
    !(aiming && gun) &&
    !firing &&
    p.shotAge > 0.14 &&
    !p.melee;
  const distance = horizontal(p, keys, sprint, arena, dt, axis);
  vertical(p, arena, sound, dt);
  g.slide = damp(g.slide, p.slide > 0 ? 1 : 0, p.slide > 0 ? 24 : 16, dt);
  stride(p, distance, sprint, sound, dt);
  p.slide = Math.max(0, p.slide - dt);
  if (wasSliding && !p.slide) sound.cut?.('slide');
  const response = gun ? (p.weapon === 'sniper' ? 23 : p.weapon === 'pistol' ? 36 : 28) : 32;
  spring(g, 'swayX', 'turnX', 0, response, dt);
  spring(g, 'swayY', 'turnY', 0, response, dt);
  // Never roll the camera or move the reticle away from world aim.
  const bob = -Math.cos(2 * g.phase) * g.stride * (0.008 + 0.006 * g.sprint);
  p.eyeHeight = 1.65 - 0.57 * g.duck - 0.19 * g.slide + g.dip * (1 - 0.65 * p.aim) + bob * (1 - p.aim);
  p.eye.copy(p.pos).y += p.eyeHeight;
}
