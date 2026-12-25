import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3, Euler, Group } from 'three';
import { WEAPONS, WEAPON_IDS } from '../src/config.js';
import { animateViewWeapon, createViewWeapon } from '../src/models.js';
import { ArenaView } from '../src/render.js';
import { beginDraw, stepHandling, drawProgress, scopeAmount, zoomOffset } from '../src/handling.js';

const guns = WEAPON_IDS.filter((id) => WEAPONS[id].mag);
const fresh = () => ({ weapon: 'knife', aim: 0, aimVelocity: 0, reload: -1 });
function swap(p, id) {
  beginDraw(p, id, 74);
  p.weapon = id;
}
test('Four distinct draws and catches converge to the same pose as uninterrupted aim', () => {
  const rotations = new Set();
  for (const id of guns) {
    const m = createViewWeapon(id);
    const { leftHand, rightHand, aimY } = m.userData;
    const catching = id === 'sniper' ? rightHand : leftHand;
    const finger = catching.userData.digits.fingers[1].base;
    animateViewWeapon(m, {});
    const closed = finger.quaternion.clone();
    animateViewWeapon(m, { draw: 0.22 });
    rotations.add([m.rotation.x, m.rotation.y, m.rotation.z].map((v) => v.toFixed(1)).join());
    assert.ok(finger.quaternion.angleTo(closed) > 0.2);
    assert.ok(catching.position.distanceTo(catching.userData.basePosition) > 0.045);
    for (let i = 0; i <= 120; i++) {
      const draw = i / 120;
      animateViewWeapon(m, { draw, move: 1, time: i / 120, aim: draw, reload: -1 });
      m.updateMatrixWorld(true);
      for (const hand of [leftHand, rightHand]) {
        const joint = new Vector3(0, -0.046, 0.009).applyMatrix4(hand.matrixWorld);
        assert.ok(joint.distanceTo(hand.userData.arm.getWorldPosition(new Vector3())) < 1e-5);
      }
    }
    assert.ok(Math.abs(m.position.x) < 1e-6 && Math.abs(m.position.y - aimY) < 1e-6);
    assert.ok(Math.abs(m.rotation.z) < 1e-6 && Math.abs(m.rotation.x) < 1e-6);
    assert.ok(finger.quaternion.angleTo(closed) < 1e-5);
  }
  assert.equal(rotations.size, guns.length);
});
test('Aim overlaps the draw, reverses continuously and follows the same curve at different tick rates', () => {
  for (const id of guns) {
    const results = [];
    for (const rate of [30, 60, 120, 240]) {
      const p = fresh();
      swap(p, id);
      for (let i = 0; i < rate / 10; i++) stepHandling(p, true, 1 / rate, {});
      assert.ok(p.aim > 0.4 && p.aim < 1 && drawProgress(p.transition) < 1);
      results.push(p.aim);
      const middle = p.aim;
      stepHandling(p, false, 0.001, {});
      assert.ok(Math.abs(p.aim - middle) < 0.02);
      for (let i = 0; i < rate * 0.4; i++) stepHandling(p, false, 1 / rate, {});
      assert.equal(p.aim, 0);
      assert.equal(p.transition, null);
    }
    assert.ok(Math.max(...results) - Math.min(...results) < 1e-6);
  }
});
test('Switching under zoom preserves FOV and closes the old scope before the new draw', () => {
  const p = fresh();
  swap(p, 'sniper');
  stepHandling(p, true, 0.7, {});
  assert.equal(scopeAmount(p), 1);
  const before = zoomOffset(p, 74);
  swap(p, 'rifle');
  assert.equal(zoomOffset(p, 74), before);
  assert.equal(scopeAmount(p), 1);
  stepHandling(p, true, 0.021, {});
  assert.ok(scopeAmount(p) > 0.4 && scopeAmount(p) < 0.6);
  stepHandling(p, true, 0.021, {});
  assert.equal(scopeAmount(p), 0);
  stepHandling(p, true, 0.6, {});
  assert.equal(zoomOffset(p, 74), 12);
});
test('A second switch can interrupt a reload exit without resetting the old pose or duplicating hands', () => {
  const view = Object.assign(Object.create(ArenaView.prototype), {
    overlay: new Group(),
    weapons: Object.fromEntries(['rifle', 'knife', 'sniper'].map((id) => [id, createViewWeapon(id)])),
    exitPose: { position: new Vector3(), rotation: new Euler() },
    aperture: {},
  });
  view.equip('rifle');
  view.poseEquipment({ reload: 0.31 }, false);
  const before = view.held.position.clone();
  view.equip('knife', true);
  view.poseEquipment({ stow: 0 }, false);
  assert.ok(before.equals(view.held.position));
  view.poseEquipment({ stow: 0.47 }, false);
  assert.ok(view.held.position.y < before.y);
  const mid = view.held.position.clone();
  view.equip('sniper', true);
  view.poseEquipment({ stow: 0 }, false);
  assert.ok(mid.equals(view.held.position));
  view.poseEquipment({ stow: 1, draw: 0.41 }, false);
  assert.equal(view.held.userData.id, 'sniper');
  assert.equal(view.overlay.children.length, 1);
  view.equip('rifle');
  view.poseEquipment({ reload: -1 }, false);
  assert.ok(!view.held.userData.spent.visible && view.held.userData.magazine.visible);
});

test('Swap accents keep the blade attached and clear immediately for an attack or aim', () => {
  const root = createViewWeapon('knife');
  const { assembly, rightHand } = root.userData;
  const poses = [];
  for (const equipFrom of ['rifle', 'hands']) {
    animateViewWeapon(root, { equipAge: 0.11, equipFrom });
    assert.ok(Math.abs(assembly.position.distanceTo(rightHand.position) - 0.014) < 1e-6);
    poses.push(assembly.rotation.z);
    animateViewWeapon(root, { equipAge: 0.11, equipFrom, melee: 0.31 });
    const attack = assembly.quaternion.clone();
    animateViewWeapon(root, { melee: 0.31 });
    assert.ok(attack.angleTo(assembly.quaternion) < 1e-6);
  }
  assert.ok(Math.abs(poses[0] - poses[1]) > 1.7);
  for (const id of guns) {
    const m = createViewWeapon(id);
    animateViewWeapon(m, { equipAge: 0.1, aim: 1 });
    assert.ok(Math.abs(m.rotation.z) < 1e-6);
    animateViewWeapon(m, { equipAge: 0.1, shotAge: 0.06 });
    const active = m.quaternion.clone();
    animateViewWeapon(m, { shotAge: 0.06 });
    assert.ok(active.angleTo(m.quaternion) < 1e-6);
  }
});
test('Empty hands touch knuckles then separate and flex without drifting', () => {
  const m = createViewWeapon('hands');
  const { leftHand: l, rightHand: r } = m.userData;
  animateViewWeapon(m, { equipAge: 0.165 });
  assert.ok(l.position.distanceTo(r.position) < 0.17);
  animateViewWeapon(m, { equipAge: 1 });
  assert.ok(l.position.distanceTo(r.position) > 0.42);
  const closed = l.userData.digits.fingers[0].base.quaternion.clone();
  animateViewWeapon(m, { equipAge: 2.46 });
  assert.ok(closed.angleTo(l.userData.digits.fingers[0].base.quaternion) > 0.4);
  animateViewWeapon(m, { equipAge: 2.46, melee: 0.2 });
  assert.ok(closed.angleTo(l.userData.digits.fingers[0].base.quaternion) < 1e-6);
});
