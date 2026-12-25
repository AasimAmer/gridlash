import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Group } from 'three';
import { DEFAULT_SAVE, QUALITY_IDS, QUALITY_PRESETS, WEAPON_IDS, qualityPreset } from '../src/config.js';
import {
  attachActorLOD,
  batchActor,
  batchWeapon,
  buildRemoteWeapon,
  setActorLOD,
  setActorShaderLite,
  skinActor,
} from '../src/batching.js';
import { scanMaterials } from '../src/effects.js';
import { Vector4 } from 'three';
import { createCharacter, createViewWeapon } from '../src/models.js';
import { Effects } from '../src/effects.js';

function countTris(root) {
  let tris = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
  });
  return tris;
}

test('All four quality presets exist with monotonic GPU budget scaling', () => {
  assert.deepEqual(QUALITY_IDS, ['ultralow', 'low', 'medium', 'high']);
  const [ul, lo, md, hi] = QUALITY_IDS.map((id) => QUALITY_PRESETS[id]);
  assert.ok(ul.maxPixels < lo.maxPixels && lo.maxPixels < md.maxPixels && md.maxPixels < hi.maxPixels);
  assert.ok(ul.vfxTier < lo.vfxTier && lo.vfxTier < md.vfxTier && md.vfxTier < hi.vfxTier);
  assert.ok(ul.maxPointLights <= lo.maxPointLights && lo.maxPointLights <= md.maxPointLights && md.maxPointLights <= hi.maxPointLights);
  assert.equal(ul.shadowSize, 0);
  assert.equal(lo.shadowSize, 0);
  assert.equal(md.shadowSize, 1024);
  assert.equal(hi.shadowSize, 2048);
  assert.equal(qualityPreset('unknown').id, 'high');
  assert.equal(DEFAULT_SAVE.settings.quality, 'low');
});

test('Character LOD1 cuts geometry significantly while preserving helmet bounds', () => {
  for (const team of ['blue', 'red']) {
    const model = batchActor(createCharacter(team, 0), 0);
    const tris0 = countTris(model);
    attachActorLOD(model, team, createCharacter);
    setActorLOD(model, true);
    const tris1 = countTris(model);
    assert.ok(tris1 < tris0 * 0.72, `${team}: expected LOD1 (${tris1}) < 72% of LOD0 (${tris0})`);
    model.userData.helmet.updateWorldMatrix(true, true);
    const bounds = new Box3().setFromObject(model.userData.helmet, true);
    assert.ok(bounds.max.y <= 1.901 && bounds.min.y >= 1.53, `${team}: LOD1 helmet bounds valid`);
    setActorLOD(model, false);
    assert.equal(countTris(model), tris0, `${team}: restoring LOD0 matches original tris`);
  }
});

test('buildRemoteWeapon compacts every firearm into <= 4 third-person draw calls and < 500 tris', () => {
  for (const id of WEAPON_IDS) {
    if (id === 'hands') continue;
    const fp = batchWeapon(createViewWeapon(id));
    const rw = buildRemoteWeapon(fp, id);
    let meshes = 0;
    let tris = 0;
    const count = (root) =>
      root.traverse((o) => {
        if (!o.isMesh) return;
        meshes++;
        const g = o.geometry;
        tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
      });
    count(rw.item);
    if (rw.cellTemplate) count(rw.cellTemplate);
    assert.ok(meshes >= 1 && meshes <= 4, `${id}: expected 1..4 3P meshes, got ${meshes}`);
    assert.ok(tris < 500, `${id}: expected < 500 3P tris, got ${tris}`);
    assert.equal(rw.grips.length, 2);
  }
});

test('skinActor collapses character into 2 SkinnedMeshes and armor-lite cache key activates properly', () => {
  const model = batchActor(createCharacter('red', 0), 0);
  attachActorLOD(model, 'red', createCharacter);
  skinActor(model);
  const skinned = [];
  model.traverse((o) => {
    if (o.isSkinnedMesh) skinned.push(o);
  });
  assert.equal(skinned.length, 2, 'expected armorSkin + glowSkin');
  const tris0 = countTris(model.userData.armorSkin);
  setActorLOD(model, true);
  const tris1 = countTris(model.userData.armorSkin);
  assert.ok(tris1 < tris0 * 0.72, `expected skinned LOD1 (${tris1}) < 72% of LOD0 (${tris0})`);
  setActorLOD(model, false);

  const scan = { value: new Vector4(1, 0, 0, 100) };
  const hitO = { value: new Vector4(0, 0, 0, 1) };
  const hitT = { value: new Vector4(0, 0, 0, 0) };
  scanMaterials(model, scan, true, hitO, hitT);
  setActorShaderLite(model, true);
  assert.ok(
    model.userData.armorSkin.material.customProgramCacheKey().startsWith('armor-lite'),
    `expected armor-lite cache key, got ${model.userData.armorSkin.material.customProgramCacheKey()}`,
  );
  setActorShaderLite(model, false);
  assert.ok(
    model.userData.armorSkin.material.customProgramCacheKey().startsWith('armor-full'),
    `expected armor-full cache key, got ${model.userData.armorSkin.material.customProgramCacheKey()}`,
  );
});

test('Effects tier 0 caps active particle count at 350 and preserves .low compatibility', () => {
  const fx = new Effects(new Group());
  fx.tier = 0;
  assert.equal(fx.low, true);
  for (let i = 0; i < 600; i++) {
    fx.spawn(0, { x: 0, y: 0, z: 0, copy() { return this; } }, 0xffffff, 10, 0.1);
  }
  assert.equal(fx.live.length, 350);
  fx.low = false;
  assert.equal(fx.tier, 3);
  assert.equal(fx.low, false);
});
