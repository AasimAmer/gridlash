import test from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { WEAPONS } from '../src/config.js';
import { batchWeapon } from '../src/batching.js';
import { animateViewWeapon, createViewWeapon } from '../src/models.js';

function pose(model, reload) {
  animateViewWeapon(model, { reload, time: 0.5, move: 0.8 });
  model.updateMatrixWorld(true);
}

for (const id of ['pistol', 'rifle', 'marksman', 'sniper', 'shotgun', 'railgun']) {
  test(id + ' follows continuous wrist and finger arcs, then resets after completion or interruption', () => {
    const model = batchWeapon(createViewWeapon(id));
    const { leftHand, rightHand, magazine, slide } = model.userData;
    const moving = id === 'sniper' ? rightHand : leftHand;
    const finger = moving.userData.digits.fingers[1].base;
    const nodes = [
      model,
      magazine,
      slide,
      leftHand,
      rightHand,
      ...[leftHand, rightHand].flatMap((hand) => hand.children.find((o) => o.isSkinnedMesh).skeleton.bones),
    ];
    const matrices = () => nodes.map((o) => o.matrixWorld.toArray());
    pose(model, -1);
    const rest = matrices();
    const original = finger.quaternion.clone();
    const prior = new Quaternion();
    const point = new Vector3();
    let curl = 0,
      travel = 0;
    const samples = Math.ceil(WEAPONS[id].reload * 120);
    for (let f = 0; f <= samples; f++) {
      pose(model, f / samples);
      const q = moving.getWorldQuaternion(new Quaternion());
      const p = moving.getWorldPosition(new Vector3());
      if (f) {
        // Check even offscreen keyframes for flips or sudden teleports.
        assert.ok(prior.angleTo(q) < 0.19, 'wrist discontinuity at ' + f);
        assert.ok(point.distanceTo(p) < 0.09, 'position discontinuity at ' + f);
        travel += point.distanceTo(p);
      }
      curl = Math.max(curl, original.angleTo(finger.quaternion));
      prior.copy(q);
      point.copy(p);
    }
    assert.ok(curl > 0.25 && travel > 1);
    assert.deepEqual(matrices(), rest);
    for (const phase of [0.09, 0.23, 0.45, 0.63, 0.82, 0.97]) {
      pose(model, phase);
      pose(model, -1);
      assert.deepEqual(matrices(), rest);
      assert.ok(magazine.visible && !model.userData.spent?.visible);
    }
  });
}

test('The falling cell moves independently and the replacement stays in the moving hand', () => {
  for (const [id, overlap, start, end] of [
    ['pistol', 0.41, 0.38, 0.63],
    ['rifle', 0.5, 0.51, 0.66],
    ['sniper', 0.52, 0.56, 0.71],
  ]) {
    const m = batchWeapon(createViewWeapon(id));
    const d = m.userData;
    pose(m, overlap);
    assert.ok(d.spent.visible && d.magazine.visible);
    assert.ok(d.spent.position.distanceTo(d.magazine.position) > 0.1);
    const hand = id === 'sniper' ? d.rightHand : d.leftHand;
    const local = (t) => {
      pose(m, t);
      return d.magazine.matrixWorld.clone().invert().multiply(hand.matrixWorld);
    };
    const from = local(start),
      to = local(end);
    assert.ok(from.elements.every((x, i) => Math.abs(x - to.elements[i]) < 1e-6));
  }
});

test('The marksman disc spins freely above the open glove, then is caught and returned', () => {
  const m = batchWeapon(createViewWeapon('marksman'));
  const { magazine: disc, leftHand } = m.userData;
  function distance(t) {
    pose(m, t);
    return disc.position.distanceTo(leftHand.position);
  }
  assert.ok(distance(0.22) < 0.08);
  const before = disc.rotation.x;
  assert.ok(distance(0.48) > 0.14);
  assert.ok(disc.rotation.x - before > 4);
  assert.ok(distance(0.66) < 0.08);
  pose(m, 0.86);
  assert.ok(disc.position.distanceTo(disc.userData.basePosition) < 1e-6);
  assert.ok(disc.rotation.x - before > Math.PI * 2);
});
