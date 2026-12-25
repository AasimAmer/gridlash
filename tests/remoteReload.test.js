import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { WEAPONS } from '../src/config.js';
import { createCharacter } from '../src/models.js';
import { animateCharacter } from '../src/locomotion.js';
import { batchActor } from '../src/batching.js';
import { ArenaView } from '../src/render.js';

const view = Object.assign(Object.create(ArenaView.prototype), { weapons: {} });
function riggedPlayer() {
  const model = batchActor(createCharacter());
  const actor = { id: 'remote', life: 1, health: 100, yaw: 0, pos: new Vector3() };
  function frame(weapon, reload) {
    actor.weapon = weapon;
    actor.reload = reload;
    view.remoteLoadout(model, weapon);
    animateCharacter(model, actor, 1 / 60);
    model.updateMatrixWorld(true);
  }
  return { model, rig: model.userData, actor, frame };
}
const position = (o) => o.getWorldPosition(new Vector3());

for (const id of ['pistol', 'rifle', 'marksman', 'sniper']) {
  test(id + ' remote reload follows the moving cell while turning and interpolates between snapshots', () => {
    const { rig, actor, frame } = riggedPlayer();
    frame(id, -1);
    const { cell, origin, grips } = rig.prop;
    assert.ok(cell.visible && !rig.gun.visible);
    const active = id === 'sniper' ? 1 : 0;
    let previous = -1,
      travel = 0;
    const duration = WEAPONS[id].reload;
    for (let i = 0; i < duration * 60; i++) {
      const t = i / 60;
      actor.pos.x += 0.091;
      actor.pitch = 0.67 * Math.sin(6 * t);
      actor.yaw += 0.042;
      actor.crouch = t > 0.55;
      frame(id, (Math.floor(i / 3) * 0.05) / duration);
      const phase = rig.stride.reload;
      assert.ok(phase > previous && Math.abs(phase - t / duration) < 0.055);
      previous = phase;
      const delta = cell.position.distanceTo(origin);
      travel = Math.max(travel, delta);
      if (phase > 0.435 && phase < 0.52) {
        assert.ok(position(cell).distanceTo(position(rig.hands[active])) < 0.08);
        assert.ok(delta > 0.15);
      }
      assert.ok(rig.hands[1 - active].position.equals(grips[1 - active]));
      for (const i of [0, 1]) {
        assert.ok(position(rig.arms[i]).distanceTo(position(rig.hands[i])) < 0.615);
      }
    }
    assert.ok(travel > 0.19);
    frame(id, -1);
    assert.ok(cell.position.equals(origin));
    assert.ok(rig.hands.every((h, i) => h.position.equals(grips[i])));
  });
}

test('Remote loadouts are independent of local animation, other players and re-equips', () => {
  const a = riggedPlayer(),
    b = riggedPlayer();
  a.frame('rifle', 0.45);
  const template = view.weapons.rifle.userData.magazine;
  template.visible = false;
  template.position.y -= 0.4;
  b.frame('rifle', -1);
  const bProp = b.rig.prop;
  assert.ok(bProp.cell.visible && bProp.cell.position.equals(bProp.origin));
  assert.notEqual(a.rig.prop.cell, bProp.cell);
  assert.ok(!a.rig.prop.cell.position.equals(bProp.cell.position));
  a.frame('hands', -1);
  assert.equal(a.rig.prop, null);
  a.frame('rifle', -1);
  assert.ok(a.rig.prop.cell.position.equals(bProp.cell.position));
  a.frame(undefined, -1);
  assert.equal(a.rig.prop, null);
  assert.ok(a.rig.gun.visible);
  template.visible = true;
  template.position.copy(template.userData.basePosition);
});
