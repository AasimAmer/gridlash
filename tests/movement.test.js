import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3, Box3 } from 'three';
import { JUMP_BUFFER, lookImpulse, resetMovement, stepMovement } from '../src/movement.js';
import { animateViewWeapon, createViewWeapon } from '../src/models.js';
import { WEAPON_IDS } from '../src/config.js';

function fixture(weapon = 'rifle', colliders = []) {
  const p = {
    pos: new Vector3(),
    velocity: new Vector3(),
    eye: new Vector3(),
    weapon,
    yaw: 0,
    aim: 0,
    shotAge: Infinity,
    melee: 0,
  };
  resetMovement(p);
  const arena = { bounds: 100, colliders };
  const keys = new Set(),
    events = [];
  const sound = {
    step: (...data) => events.push(['step', ...data]),
    jump: () => events.push(['jump']),
    land: (strength) => events.push(['land', strength]),
  };
  const advance = (seconds, rate = 120) => {
    const n = Math.round(seconds * rate);
    for (let i = 0; i < n; i++) stepMovement(p, keys, arena, sound, seconds / n, false, false);
  };
  return { p, events, keys, advance, arena, sound };
}
test('Ground response is normalized on diagonals, brakes immediately and reverses cleanly', () => {
  const { keys, p, advance } = fixture();
  keys.add('KeyW').add('KeyD').add('ShiftLeft');
  advance(0.1);
  assert.ok(p.velocity.length() > 9.5 && p.velocity.length() < 10);
  advance(0.4);
  const before = p.pos.clone();
  keys.clear();
  advance(0.1);
  assert.ok(p.velocity.length() < 0.06 && p.pos.distanceTo(before) < 0.2);
  keys.add('KeyA');
  advance(0.23);
  assert.ok(p.velocity.x < -6.9);
  keys.delete('KeyA');
  keys.add('KeyD');
  advance(0.04);
  assert.ok(p.velocity.x > 3.5);
});
test('Wall contact stops footsteps and sway but leaves the tangent free', () => {
  const wall = new Box3(new Vector3(-12, 0, -3), new Vector3(12, 3, -2));
  const { keys, p, advance, events } = fixture('rifle', [wall]);
  keys.add('KeyW').add('ShiftLeft');
  advance(0.65);
  const stuck = p.pos.z,
    count = events.length;
  advance(1);
  assert.ok(Math.abs(stuck + 1.64) < 1e-5);
  assert.ok(p.motion === 0 && p.gait.stride < 0.001 && p.gait.sprint < 0.001);
  assert.equal(events.length, count);
  keys.add('KeyD');
  advance(0.7);
  assert.equal(p.pos.z, stuck);
  assert.ok(p.pos.x > 4 && events.length > count);
});
test('Crouch reversals ease through a continuous camera height without moving the feet', () => {
  const { keys, p, advance } = fixture();
  keys.add('KeyC');
  advance(0.01);
  assert.ok(p.eyeHeight > 1.61 && p.eyeHeight < 1.65);
  advance(0.06);
  const mid = p.eyeHeight;
  keys.clear();
  advance(0.001, 1000);
  assert.ok(Math.abs(p.eyeHeight - mid) < 0.01);
  advance(0.4);
  assert.ok(p.eyeHeight > 1.649);
  keys.add('ControlRight');
  advance(0.32);
  assert.ok(Math.abs(p.eyeHeight - 1.08) < 0.001 && p.pos.y === 0);
});
test('A sprint jump carries speed through the air, lands once and recovers without camera drift', () => {
  const { p, keys, advance, events } = fixture();
  keys.add('KeyW').add('ShiftLeft');
  advance(0.5);
  p.jump = JUMP_BUFFER;
  advance(0.02);
  keys.clear();
  events.length = 0;
  advance(0.54);
  assert.ok(p.velocity.length() > 7.6 && p.vy < 0);
  assert.equal(events.length, 0);
  advance(0.14);
  assert.equal(events.length, 1);
  assert.equal(events[0][0], 'land');
  assert.ok(p.grounded && p.gait.dip < -0.045 && p.gait.dip > -0.095);
  advance(0.5);
  assert.ok(Math.abs(p.eyeHeight - 1.65) < 0.001);
  assert.ok(p.gait.dip <= 0 && p.pos.y === 0);
});
test('Jump apex, stopping distance and footfalls are consistent between 30 and 240 Hz', () => {
  const results = [];
  for (const rate of [30, 60, 90, 144, 240]) {
    const { p, keys, advance, events } = fixture();
    keys.add('KeyW');
    advance(1, rate);
    keys.clear();
    advance(0.5, rate);
    p.jump = JUMP_BUFFER;
    let peak = 0;
    for (let i = 0; i < rate; i++) {
      advance(1 / rate, rate);
      peak = Math.max(peak, p.pos.y);
    }
    assert.ok(peak > 1.412 && peak < 1.418);
    results.push([-p.pos.z, events.filter((e) => e[0] === 'step').length]);
  }
  for (const [dist, steps] of results) {
    assert.ok(Math.abs(dist - results[0][0]) < 0.002);
    assert.equal(steps, results[0][1]);
  }
});
test('Low cover can be vaulted, with short ledge grace and no second mid-air jump', () => {
  const box = new Box3(new Vector3(-2, 0, -4), new Vector3(2, 1.3, -2.7));
  const { p, keys, advance, events } = fixture('rifle', [box]);
  keys.add('KeyW');
  advance(0.1);
  p.jump = JUMP_BUFFER;
  advance(0.44);
  assert.ok(p.grounded && p.pos.y === 1.3);
  advance(0.16);
  assert.ok(!p.grounded && p.gait.grace > 0);
  p.jump = JUMP_BUFFER;
  advance(0.03);
  assert.ok(p.vy > 7);
  p.jump = JUMP_BUFFER;
  advance(0.23);
  assert.equal(events.filter((e) => e[0] === 'jump').length, 2);
});
test('Only a jump buffered just before landing carries into the next takeoff', () => {
  for (const early of [false, true]) {
    const { p, advance, events } = fixture();
    p.jump = JUMP_BUFFER;
    advance(early ? 0.35 : 0.57);
    p.jump = JUMP_BUFFER;
    advance(early ? 0.35 : 0.13);
    assert.equal(p.grounded, early);
    assert.equal(events.filter((e) => e[0] === 'jump').length, early ? 1 : 2);
  }
});
test('Every sprint pose responds to stride and look inertia while full aim remains centered', () => {
  const poses = new Set();
  for (const id of WEAPON_IDS) {
    const { p, keys, advance } = fixture(id);
    keys.add('KeyW').add('ShiftLeft');
    advance(0.8);
    const rig = createViewWeapon(id);
    const sample = (aim = 0, shotAge = Infinity) => {
      animateViewWeapon(rig, { gait: p.gait, aim, shotAge });
      rig.updateMatrixWorld(true);
      for (const hand of [rig.userData.leftHand, rig.userData.rightHand]) {
        const joint = new Vector3(0, -0.046, 0.009).applyMatrix4(hand.matrixWorld);
        assert.ok(joint.distanceTo(hand.userData.arm.getWorldPosition(new Vector3())) < 1e-5);
      }
      return rig.userData.rightHand.getWorldPosition(new Vector3());
    };
    const a = sample();
    poses.add(
      a
        .toArray()
        .map((x) => x.toFixed(2))
        .join(','),
    );
    assert.ok(a.distanceTo(sample(0, 0.8)) < 1e-6);
    lookImpulse(p, 85, 26);
    advance(0.04);
    assert.ok(p.gait.swayX < -0.004 && p.gait.swayY > 0);
    assert.ok(a.distanceTo(sample()) > 0.004);
    if (rig.userData.magazine) {
      sample(0);
      const hipRoll = Math.abs(rig.rotation.z);
      sample(1);
      // Moving while aiming keeps controlled tactile sway (< hipfire), then settles dead-center when stopped.
      assert.ok(Math.abs(rig.rotation.z) > 0 && Math.abs(rig.rotation.z) < hipRoll);
      assert.ok(Math.abs(rig.position.x) < 0.04);
    }
    keys.clear();
    advance(0.6);
    assert.ok(Math.abs(p.gait.swayX) < 1e-5 && p.gait.sprint < 1e-5);
    if (rig.userData.magazine) {
      sample(1);
      assert.ok(Math.abs(rig.position.x) < 1e-5 && Math.abs(rig.rotation.z) < 1e-5);
    }
  }
  assert.equal(poses.size, WEAPON_IDS.length);
});

test('A sprint slide carries momentum, settles into crouch once and is frame-rate independent', () => {
  const distances = [];
  for (const rate of [30, 60, 144]) {
    const { p, keys, advance, sound } = fixture();
    let starts = 0;
    sound.slide = () => starts++;
    keys.add('KeyW').add('ShiftLeft');
    advance(0.35, rate);
    const start = p.pos.z;
    keys.add('KeyC');
    advance(0.22, rate);
    assert.ok(p.slide > 0 && p.eyeHeight < 1 && p.motion > 0.95);
    advance(0.52, rate);
    distances.push(start - p.pos.z);
    assert.equal(p.slide, 0);
    advance(1, rate);
    assert.ok(p.crouch && starts === 1);
  }
  assert.ok(Math.min(...distances) > 5 && Math.max(...distances) - Math.min(...distances) < 0.25);
});
test('Crouching from rest stays grounded and jumping cancels a slide', () => {
  const { p, keys, advance } = fixture();
  keys.add('KeyC');
  advance(0.1);
  assert.equal(p.slide, 0);
  keys.clear();
  keys.add('KeyW').add('ShiftLeft');
  advance(0.35);
  keys.add('Slide');
  advance(0.1);
  assert.ok(p.slide);
  p.jump = JUMP_BUFFER;
  advance(0.05);
  assert.equal(p.slide, 0);
  assert.ok(!p.grounded && p.vy > 0);
});
test('Launch pads propel a player once per entry even when they land on the same spot', () => {
  const { p, keys, advance, arena, sound } = fixture();
  arena.stations = [{ kind: 'pad', x: 0, y: 0, z: 0 }];
  let launches = 0;
  sound.pickup = () => launches++;
  advance(0.63);
  assert.ok(p.pos.y > 5);
  advance(2);
  assert.ok(p.grounded && launches === 1);
  keys.add('KeyW');
  advance(0.4);
  keys.delete('KeyW');
  keys.add('KeyS');
  advance(0.35);
  assert.equal(launches, 2);
});
test('Analog input permits slow walking and caps mixed keyboard and stick speed', () => {
  const { p, keys, arena, sound } = fixture();
  const drive = (axis) => {
    for (let i = 0; i < 60; i++) stepMovement(p, keys, arena, sound, 1 / 120, false, false, axis);
    return p.velocity.length();
  };
  const slow = drive({ x: 0, z: -0.25 });
  const full = drive({ x: 0, z: -1 });
  assert.ok(Math.abs(slow / full - 0.25) < 0.001);
  keys.add('KeyW').add('KeyD');
  assert.ok(Math.abs(drive({ x: 1, z: -1 }) - full) < 0.001);
  assert.ok(Math.abs(drive({ x: 0, z: -1, sprint: true }) - 10) < 0.001);
});
