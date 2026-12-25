import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacter } from '../src/models.js';
import { animateCharacter } from '../src/locomotion.js';
import { batchActor } from '../src/batching.js';
import { Vector3 } from 'three';

function fixture() {
  const model = batchActor(createCharacter());
  const actor = { id: 1, life: 1, health: 100, yaw: 0, pos: new Vector3(1, 0, -5), aimTime: 1 };
  function frame(dt, x = 0, z = 0, yaw = actor.yaw) {
    actor.pos.x += x * dt;
    actor.pos.z += z * dt;
    actor.yaw = yaw;
    model.position.copy(actor.pos);
    model.rotation.y = yaw;
    const sound = animateCharacter(model, actor, dt);
    model.updateMatrixWorld(true);
    return sound;
  }
  frame(0);
  return { frame, actor, rig: model.userData, model };
}
const world = (bone) => new Vector3().setFromMatrixPosition(bone.matrixWorld);
const sole = (foot) => new Vector3(0, -0.106, -0.045).applyMatrix4(foot.matrixWorld);

// Sample the soles after the model and all joint transforms, independently
// of the stride planner's bookkeeping for touchdown and support.
function checkLegs(rig) {
  for (let i = 0; i < 2; i++) {
    const hip = world(rig.legs[i]),
      knee = world(rig.calves[i]),
      ankle = world(rig.feet[i]);
    assert.ok(hip.distanceTo(ankle) <= 0.8, 'hip to ankle exceeded two 40 cm segments');
    assert.ok(Math.abs(hip.distanceTo(knee) - 0.4) < 0.001);
    assert.ok(Math.abs(knee.distanceTo(ankle) - 0.4) < 0.001);
  }
}
for (const fps of [24, 60, 144]) {
  test(`Running at ${fps} Hz alternates foot contacts and leaves planted soles fixed in world space`, () => {
    const { frame, rig } = fixture();
    const previous = rig.feet.map(sole);
    const steps = [];
    let planted = 0,
      highest = 0;
    for (let i = 0; i < 3 * fps; i++) {
      const step = frame(1 / fps, 0, -3.35);
      if (step) steps.push(step);
      checkLegs(rig);
      rig.feet.forEach((foot, k) => {
        const p = sole(foot);
        highest = Math.max(highest, p.y);
        assert.ok(p.y >= -1e-6);
        if (p.y < 1e-7 && previous[k].y < 1e-7) {
          const drift = p.distanceTo(previous[k]);
          assert.ok(drift < 0.001, `planted sole drifted ${drift} m`);
          planted++;
        }
        previous[k] = p;
      });
    }
    assert.ok(steps.length >= 8 && steps.length <= 12);
    assert.ok(steps.every((s, i) => !i || s === -steps[i - 1]));
    assert.ok(planted > fps * 0.75 && highest > 0.12);
  });
}

test('Forward run, backpedal and sidesteps orient hips independently of the gaze', () => {
  for (const [x, z] of [
    [0, -3.35],
    [0, 3.35],
    [-3.35, 0],
    [3.35, 0],
  ]) {
    const { frame, rig } = fixture();
    const first = rig.feet.map(sole);
    for (let i = 0; i < 90; i++) frame(1 / 60, x, z);
    for (let k = 0; k < 2; k++) {
      const travel = sole(rig.feet[k]).sub(first[k]);
      assert.ok(travel.dot(new Vector3(x, 0, z).normalize()) > 4);
    }
    const hipFacing = new Vector3(0, 0, -1).transformDirection(rig.body.matrixWorld);
    const gaze = new Vector3(0, 0, -1).transformDirection(rig.neck.matrixWorld);
    assert.ok(gaze.z < -0.94);
    if (x) assert.ok(hipFacing.x * Math.sign(x) > 0.55);
    else assert.ok(hipFacing.z < -0.9);
  }
});

test('Pivot across the yaw seam replants both feet, then settles without jitter', () => {
  const { frame, rig } = fixture();
  const dt = 1 / 60;
  let previous = new Vector3(0, 0, -1);
  const lifted = [false, false];
  for (let i = 0; i < 120; i++) {
    const yaw = Math.min(i * dt * 3.8, Math.PI + 0.2);
    const wrapped = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    frame(dt, 0, 0, wrapped);
    const facing = new Vector3(0, 0, -1).transformDirection(rig.body.matrixWorld);
    assert.ok(previous.angleTo(facing) < 0.16);
    previous = facing;
    checkLegs(rig);
    rig.feet.forEach((foot, k) => (lifted[k] ||= sole(foot).y > 0.025));
  }
  assert.ok(lifted.every(Boolean) && previous.z > 0.9);
  const rest = rig.feet.map(sole);
  for (let i = 0; i < 60; i++) {
    assert.equal(frame(dt), 0);
    rig.feet.forEach((foot, k) => assert.ok(sole(foot).distanceTo(rest[k]) < 1e-6));
  }
});

test('Variable frame times, speed changes and reversals keep knees connected and poses finite', () => {
  const { frame, rig, model } = fixture();
  let t = 0;
  for (let i = 0; i < 450; i++) {
    const dt = [1 / 120, 1 / 60, 1 / 24, 1 / 30, 1 / 90][i % 5];
    t += dt;
    const speed = 5.44 * Math.sin(t * 2.2);
    frame(dt, speed * Math.cos(2.2 * t), speed * Math.sin(2.2 * t), 3 * Math.sin(1.65 * t));
    checkLegs(rig);
    model.traverse((o) => assert.ok(o.matrixWorld.elements.every(Number.isFinite)));
  }
});

test('Hit reaction and collapse clear on respawn even at the same location', () => {
  const { frame, actor, rig } = fixture();
  for (let i = 0; i < 40; i++) frame(1 / 60, 2, -2);
  actor.lastHit = 1;
  actor.lastShot = 1;
  frame(1 / 60);
  assert.ok(rig.stride.shock > 0 && rig.stride.recoil > 0);
  const upright = world(rig.neck);
  actor.health = 0;
  for (let i = 0; i < 22; i++) assert.equal(frame(1 / 60), 0);
  assert.ok(world(rig.neck).y < upright.y - 0.4);
  actor.health = 100;
  actor.life++;
  frame(1 / 60);
  assert.ok(world(rig.neck).y > 1.4);
  assert.equal(rig.stride.shock + rig.stride.recoil + rig.stride.fall, 0);
  for (const foot of rig.feet) assert.ok(Math.abs(sole(foot).y) < 1e-6);
  checkLegs(rig);
});

test('Remote jumps tuck both legs, suppress footfalls and absorb landing before settling', () => {
  const { actor, rig, frame } = fixture();
  actor.weapon = 'rifle';
  actor.sprint = 1;
  for (let i = 0; i < 30; i++) frame(1 / 60, 0, -8);
  assert.ok(rig.stride.sprint > 0.95);
  actor.airborne = true;
  for (let i = 0; i < 32; i++) {
    assert.equal(frame(1 / 60, 0, -8), 0);
    checkLegs(rig);
  }
  assert.ok(rig.feet.every((foot) => foot.position.y > 0.23));
  actor.airborne = false;
  actor.sprint = 0;
  for (let i = 0; i < 4; i++) frame(1 / 60);
  const compressed = rig.body.position.y;
  for (let i = 0; i < 48; i++) frame(1 / 60);
  assert.ok(rig.body.position.y > compressed + 0.06);
  assert.ok(rig.stride.air < 0.001);
});
