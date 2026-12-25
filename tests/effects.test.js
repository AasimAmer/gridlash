import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { Effects } from '../src/effects.js';

function makeRig() {
  const world = new T.Group();
  const fx = new Effects(world);
  const cam = new T.PerspectiveCamera(75, 16 / 9, 0.045, 300);
  cam.position.set(0, 0, 0);
  cam.lookAt(0, 0, -1);
  cam.updateMatrixWorld(true);
  return { fx, cam };
}

function readQuads(fx) {
  const count = fx.mesh.geometry.drawRange.count / 6;
  const arr = fx.stream.array;
  const quads = [];
  for (let q = 0; q < count; q++) {
    const verts = [];
    for (let i = 0; i < 4; i++) {
      const k = (q * 4 + i) * 10;
      verts.push({
        x: arr[k],
        y: arr[k + 1],
        z: arr[k + 2],
        u: arr[k + 3],
        v: arr[k + 4],
        r: arr[k + 5],
        g: arr[k + 6],
        b: arr[k + 7],
        a: arr[k + 8],
        kind: arr[k + 9],
      });
    }
    quads.push(verts);
  }
  return quads;
}

test('near-camera laser clips cleanly in front of near plane with zero NaN and full brightness', () => {
  const { fx, cam } = makeRig();
  fx.laser(new T.Vector3(0, 0, -14), new T.Vector3(0, 0, 10), 1, false);
  fx.draw(cam, 0.016);

  const quads = readQuads(fx);
  assert.equal(quads.length, 1, `expected 1 beam quad, got ${quads.length}`);

  const verts = quads[0];
  assert.equal(verts[0].kind, 7);
  assert.ok(verts[0].a >= 0.8, `expected full laser alpha >= 0.8, got ${verts[0].a}`);
  for (const v of verts) {
    assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z), 'finite vertex pos');
    assert.ok(Number.isFinite(v.u) && Number.isFinite(v.v), 'finite vertex uv');
    assert.ok(Number.isFinite(v.a), 'finite vertex alpha');
    assert.ok(v.z <= -0.075, `beam vertex z=${v.z} crossed behind near cut`);
  }
  const nearVert = verts.reduce((a, b) => (Math.abs(a.z) < Math.abs(b.z) ? a : b));
  assert.ok(Math.abs(nearVert.v) < 0.01, `near-end half-width ${Math.abs(nearVert.v)} bloated`);
});

test('fully behind-camera beam emits zero quads while still expiring on schedule', () => {
  const { fx, cam } = makeRig();
  fx.laser(new T.Vector3(0, 0, 4), new T.Vector3(0, 0, 14), 1, false);
  assert.equal(fx.live.length, 1);
  fx.draw(cam, 0.016);
  assert.equal(fx.mesh.geometry.drawRange.count, 0, 'behind-camera beam must emit zero indices');
  assert.equal(fx.mesh.visible, false);
  // Next frame the aged 0.001s laser must expire cleanly from live list.
  fx.draw(cam, 0.016);
  assert.equal(fx.live.length, 0, 'skipped behind-camera beam must still age and expire');
});

test('sideways laser emits beam and wall dot with finite coordinates', () => {
  const { fx, cam } = makeRig();
  fx.laser(new T.Vector3(-6, 0, -12), new T.Vector3(6, 0, -12), 1, true);
  fx.draw(cam, 0.016);

  const quads = readQuads(fx);
  const beams = quads.filter((verts) => verts[0].kind === 7);
  const glows = quads.filter((verts) => verts[0].kind === 0);
  assert.equal(beams.length, 1, 'expected 1 sideways laser beam');
  assert.equal(glows.length, 1, 'expected 1 wall dot glow');
  for (const verts of quads) {
    for (const v of verts) {
      assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z), 'finite pos');
      assert.ok(v.z < -10, 'all sideways laser vertices stay around z=-12');
    }
  }
});

test('local RG-7 railBeam emits finite quads and fades smoothly over lifetime', () => {
  const { fx, cam } = makeRig();
  fx.railBeam(new T.Vector3(0.18, -0.14, -0.75), new T.Vector3(0, 0, -30), true, true, 1.1);
  fx.draw(cam, 0.016);
  const early = readQuads(fx);
  assert.ok(early.length >= 5, `expected railBeam core, halo, corkscrew & gates, got ${early.length}`);
  const earlyCoreAlpha = early.find((verts) => verts[0].kind === 7)[0].a;
  for (const verts of early) {
    for (const v of verts) {
      assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z), 'finite rail pos');
      assert.ok(v.z <= -0.13, `local rail vertex z=${v.z} crossed behind local nearCut`);
    }
  }
  fx.draw(cam, 0.35);
  const late = readQuads(fx);
  const lateCoreAlpha = late.find((verts) => verts[0].kind === 7)[0].a;
  assert.ok(lateCoreAlpha < earlyCoreAlpha, `expected rail alpha decay (${earlyCoreAlpha} -> ${lateCoreAlpha})`);
});

test('concurrent smoke cap recycles oldest smoke and partial VBO upload matches live cursor', () => {
  const { fx, cam } = makeRig();
  fx.tier = 3;
  for (let i = 0; i < 60; i++) {
    const s = fx.spawn(5, new T.Vector3(0, 0, -6), 0x8899aa, 1.0, 0.5);
    s.hasVel = true;
    s.velocity.set(0, 0.5, 0);
    s.age = i * 0.01;
  }
  const smokeCount = fx.live.filter((f) => f.kind === 5).length;
  assert.ok(smokeCount <= 26, `expected <= 26 concurrent smoke particles, got ${smokeCount}`);
  fx.draw(cam, 0.016);
  if (fx.stream.updateRanges) {
    assert.equal(fx.stream.updateRanges.length, 1);
    assert.equal(fx.stream.updateRanges[0].count, fx.cursor);
  }
});

test('near-camera billboard glow/smoke culls inside lens zone and clamps angular radius', () => {
  const { fx, cam } = makeRig();
  fx.spawn(0, new T.Vector3(0, 0, -0.1), 0xffffff, 1.0, 2.0); // inside 0.22m lens cull
  const s = fx.spawn(5, new T.Vector3(0, 0, -0.8), 0x8899aa, 1.0, 2.5); // close smoke -> clamped radius
  s.hasVel = true;
  s.velocity.set(0, 0, 0);
  s.age = 0.2;
  fx.draw(cam, 0.016);
  const quads = readQuads(fx);
  assert.equal(quads.length, 1, 'inside-lens glow should be culled, close smoke retained');
  const xs = quads[0].map((v) => v.x);
  const halfSpan = (Math.max(...xs) - Math.min(...xs)) * 0.5;
  assert.ok(halfSpan < 0.35, `close smoke half-span ${halfSpan} exceeded angular clamp`);
});
