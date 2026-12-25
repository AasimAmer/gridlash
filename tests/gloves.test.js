import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Vector3 } from 'three';
import { makeHand, poseFingers } from '../src/gloves.js';

const skinOf = (hand) => hand.children.find((child) => child.isSkinnedMesh);
const position = (joint) => joint.getWorldPosition(new Vector3());

test('The glove skin curls each finger at three joints and returns exactly to rest', () => {
  for (const side of ['left', 'right']) {
    const root = new Group();
    const hand = makeHand(root, side, [0, 0, 0]);
    hand.rotation.set(0, 0, 0);
    const { fingers, tip } = hand.userData.digits;
    const skin = skinOf(hand);
    assert.equal(skin.skeleton.bones.length, 14);
    const rest = skin.skeleton.bones.map((j) => j.quaternion.clone());
    const closed = fingers.map(({ end }) => position(end));
    const thumb = position(tip);
    poseFingers(hand, 0, 0, 1, 0);
    assert.ok(position(fingers[0].end).y > closed[0].y + 0.075);
    for (let i = 1; i < 4; i++) assert.ok(position(fingers[i].end).distanceTo(closed[i]) < 1e-6);
    assert.ok(position(tip).distanceTo(thumb) < 1e-6);
    poseFingers(hand, 1, 1, 0, 1);
    assert.ok(Math.abs(position(tip).x) > Math.abs(thumb.x) + 0.012);
    for (let i = 0; i < 4; i++) {
      const { base, middle, end } = fingers[i];
      assert.ok(position(end).y > closed[i].y + 0.062);
      assert.ok(Math.abs(position(end).x) > Math.abs(closed[i].x));
      for (const part of [base, middle, end]) assert.ok(Math.abs(part.rotation.x) < 0.1);
    }
    poseFingers(hand);
    for (const [i, bone] of skin.skeleton.bones.entries()) assert.ok(bone.quaternion.equals(rest[i]));
  }
});

test('Shared digital glove geometry has independent poses and survives inventory reparenting', () => {
  const root = new Group(),
    inventory = new Group();
  const a = makeHand(root, 'left', [0.1, 0.15, -0.3]),
    b = makeHand(root, 'left', [0.1, 0.15, -0.3]);
  const skin = skinOf(a),
    other = skinOf(b);
  assert.equal(skin.geometry, other.geometry);
  assert.notEqual(skin.skeleton, other.skeleton);
  const { skinIndex } = skin.geometry.attributes;
  let vertex = 0;
  while (vertex < skinIndex.count && skinIndex.getX(vertex) !== 2) vertex++;
  assert.ok(vertex < skinIndex.count);
  function sample(mesh) {
    mesh.parent.parent.updateMatrixWorld(true);
    return mesh.getVertexPosition(vertex, new Vector3());
  }
  const reference = sample(other);
  poseFingers(a, 0.88, 0.55, 0.48, 0.13);
  const posed = sample(skin);
  assert.ok(reference.distanceTo(posed) > 0.06);
  assert.ok(reference.distanceTo(sample(other)) < 1e-6);
  inventory.add(a);
  inventory.rotation.set(0.23, 0.5, -0.11);
  inventory.position.set(0.35, -0.14, -0.62);
  assert.ok(posed.distanceTo(sample(skin)) < 1e-6);
});
