import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { CONTACT } from '../src/actions.js';
import { animateViewWeapon, createViewWeapon } from '../src/models.js';
import { batchWeapon } from '../src/batching.js';

function pose(root, frame) {
  animateViewWeapon(root, frame);
  root.updateMatrixWorld(true);
  const { leftHand, rightHand } = root.userData;
  for (const hand of [leftHand, rightHand]) {
    const arm = hand.userData.arm;
    const wrist = new Vector3(0, -0.046, 0.009).applyMatrix4(hand.matrixWorld);
    assert.ok(wrist.distanceTo(arm.getWorldPosition(new Vector3())) < 1e-6);
    assert.ok(arm.matrixWorld.elements.every(Number.isFinite));
  }
}

test('Each firearm rises, settles and has reduced aim motion, including during consecutive shots', () => {
  const peaks = new Set();
  for (const id of ['pistol', 'rifle', 'sniper', 'marksman', 'shotgun', 'railgun']) {
    const root = batchWeapon(createViewWeapon(id));
    const { flash, slide } = root.userData;
    pose(root, {});
    const rest = root.position.clone();
    const idle = slide.position.z;
    pose(root, { shotAge: 0.025, shotCount: 1 });
    assert.ok(flash.visible && slide.position.z > idle);
    assert.ok(root.rotation.x > 0.045 && root.position.z > rest.z);
    const rise = root.rotation.x;
    peaks.add(rise.toFixed(2));
    pose(root, { shotAge: 0.025, shotCount: 2, aim: 1 });
    assert.ok(root.rotation.x > 0 && root.rotation.x < rise);
    pose(root, { shotAge: 0.8, shotCount: 2 });
    assert.ok(!flash.visible && root.position.distanceTo(rest) < 1e-6);
    assert.equal(slide.position.z, idle);
    for (let i = 0; i <= 24; i++) pose(root, { reload: i / 24 });
  }
  assert.equal(peaks.size, 6);
});

test('The jab and cross use opposite wrists, extend near center and return to guard', () => {
  const root = batchWeapon(createViewWeapon('hands'));
  const { leftHand, rightHand } = root.userData;
  for (let attack = 0; attack < 2; attack++) {
    const active = attack ? rightHand : leftHand;
    const inactive = attack ? leftHand : rightHand;
    pose(root, { melee: CONTACT, attack });
    assert.ok(active.position.z < -0.75 && Math.abs(active.position.x) < 0.035);
    assert.ok(Math.abs(inactive.position.x) > 0.15);
    pose(root, { melee: 1, attack });
    assert.ok(active.position.distanceTo(active.userData.basePosition) < 1e-6);
  }
});

test('Knife stays in the hand through both arcs and the trail clears at rest', () => {
  const root = batchWeapon(createViewWeapon('knife'));
  const { assembly, rightHand, trail } = root.userData;
  const direction = [];
  for (let attack = 0; attack < 2; attack++) {
    for (let i = 0; i <= 40; i++) {
      pose(root, { melee: i / 40, attack, move: 0.8, time: i / 60 });
      assert.ok(Math.abs(assembly.position.distanceTo(rightHand.position) - 0.014) < 1e-6);
      if (i === 16) {
        assert.ok(trail.visible);
        assert.ok(trail.geometry.attributes.position.array.every(Number.isFinite));
        direction.push(assembly.rotation.z);
      }
    }
    assert.equal(trail.visible, false);
  }
  assert.ok(direction[0] > 1 && direction[1] < 0);
});
