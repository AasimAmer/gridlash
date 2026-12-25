import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3 } from 'three';
import { batchActor } from '../src/batching.js';
import { createCharacter } from '../src/models.js';
import { suits } from '../src/armor.js';

test('The two helmet profiles retain team optics and separate surface finishes after batching', () => {
  const heads = [];
  for (const team of ['blue', 'red']) {
    const rig = batchActor(createCharacter(team)).userData;
    const { helmet, head } = rig;
    assert.equal(head.parent, helmet);
    assert.ok(helmet.children.every((m) => m.userData.isHead));
    assert.ok(helmet.children.some((m) => m.material === suits[team].optic));
    const { position, finish } = head.geometry.attributes;
    assert.equal(finish.count, position.count);
    const roughness = new Set();
    for (let i = 0; i < finish.count; i++) roughness.add(finish.getX(i));
    assert.ok(Math.min(...roughness) < 0.2 && Math.max(...roughness) > 0.6);
    helmet.updateWorldMatrix(true, true);
    const bounds = new Box3().setFromObject(helmet, true);
    assert.ok(bounds.max.y <= 1.901 && bounds.min.y >= 1.53);
    heads.push(head.geometry);
  }
  assert.notEqual(heads[0].attributes.position.count, heads[1].attributes.position.count);
});

test('Bots share baked meshes but keep independent skeletons', () => {
  const a = batchActor(createCharacter()).userData,
    b = batchActor(createCharacter()).userData;
  assert.equal(a.head.geometry, b.head.geometry);
  a.neck.rotation.y = 1;
  assert.equal(b.neck.rotation.y, 0);
  a.arms[1].rotation.x = -1;
  assert.equal(b.arms[1].rotation.x, 0);
});
