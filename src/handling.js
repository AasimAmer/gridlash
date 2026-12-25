import { MathUtils } from 'three';
import { QUICK_DRAW, WEAPONS } from './config.js';

const { smoothstep, clamp } = MathUtils;
// Seconds for the full pose, including the follow-through. Readiness has
// its own shorter clock so the last few frames never lock out input.
const profiles = {
  pistol: { draw: 0.136, spring: 54 },
  rifle: { draw: 0.162, spring: 44 },
  marksman: { draw: 0.171, spring: 41 },
  sniper: { draw: 0.196, spring: 33 },
  shotgun: { draw: 0.175, spring: 40 },
  railgun: { draw: 0.192, spring: 35 },
  knife: { draw: 0.145 },
  hands: { draw: 0.136 },
};

export function zoomOffset(p, fov) {
  const change = p.transition;
  const incoming = Math.max(8, fov - WEAPONS[p.weapon].zoom) * p.aim;
  if (!change || !change.zoom) return incoming;
  return MathUtils.lerp(change.zoom, incoming, smoothstep(change.age, 0, 0.102));
}

export function scopeAmount(p) {
  const current = p.weapon === 'sniper' ? smoothstep(p.aim, 0.58, 0.964) : 0;
  const change = p.transition;
  return Math.max(current, change ? change.scope * (1 - smoothstep(change.age, 0, change.exit)) : 0);
}

export function beginDraw(p, id, fov) {
  const quick = p.weapon === 'knife' && WEAPONS[id].mag > 0;
  const exit = quick ? 0.028 : 0.042;
  const ready = quick ? QUICK_DRAW : 0.085;
  p.equipAge = -exit;
  p.equipFrom = p.weapon;
  p.transition = {
    age: 0,
    exit,
    ready,
    draw: profiles[id].draw * (quick ? 0.77 : 1),
    zoom: zoomOffset(p, fov),
    scope: scopeAmount(p),
  };
  p.aim = 0;
  p.aimVelocity = 0;
  p.cooldown = ready;
}

export function drawProgress(change) {
  return change ? clamp((change.age - change.exit) / change.draw, 0, 1) : 1;
}

// Closed-form critically damped motion preserves velocity on a quick
// reversal. Only the part of the tick after the handoff counts toward aim.
export function stepHandling(p, held, dt, sound) {
  p.equipAge = (p.equipAge ?? Infinity) + dt;
  const change = p.transition;
  if (change) {
    const previous = change.age;
    change.age += dt;
    if (previous < change.ready && change.age >= change.ready && p.reload < 0)
      sound.equipCue?.(p.weapon, true);
    dt = clamp(change.age - change.exit - 0.012, 0, dt);
    if (change.age >= change.exit + change.draw) p.transition = null;
  }
  const rate = profiles[p.weapon].spring;
  if (!rate || !dt) return;
  const target = held && p.reload < 0 ? 1 : 0;
  const omega = target ? rate : Math.max(rate, 47);
  const error = p.aim - target;
  const impulse = (p.aimVelocity + omega * error) * dt;
  const decay = Math.exp(-omega * dt);
  p.aim = clamp(target + (error + impulse) * decay, 0, 1);
  p.aimVelocity = (p.aimVelocity - omega * impulse) * decay;
  if (Math.abs(target - p.aim) < 0.0004 && Math.abs(p.aimVelocity) < 0.02) {
    p.aim = target;
    p.aimVelocity = 0;
  }
}
