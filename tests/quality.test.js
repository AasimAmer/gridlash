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
import { detectPlatformPerf } from '../src/platformPerf.js';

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

test('detectPlatformPerf disables FBO MSAA on Android while preserving it on iOS and desktop', () => {
  const android = detectPlatformPerf(null, {
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36',
    gpuRenderer: 'Adreno (TM) 740',
  });
  assert.equal(android.isAndroid, true);
  assert.equal(android.isMobile, true);
  assert.equal(android.isAdreno, true);
  assert.equal(android.useFboMsaa, false);
  assert.equal(android.enableThermalHalfSync, true);
  assert.equal(android.maxAnisotropy, 4);

  const ios = detectPlatformPerf(null, {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
    gpuRenderer: 'Apple GPU',
  });
  assert.equal(ios.isIOS, true);
  assert.equal(ios.isAppleGpu, true);
  assert.equal(ios.useFboMsaa, true);
  assert.equal(ios.enableThermalHalfSync, false);

  const desktop = detectPlatformPerf(null, {
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0 Safari/537.36',
    navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 },
  });
  assert.equal(desktop.isMobile, false);
  assert.equal(desktop.useFboMsaa, true);
  assert.equal(desktop.fboSamples, 2);
  assert.equal(desktop.maxAnisotropy, 8);

  const winUhd = detectPlatformPerf(null, {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0 Safari/537.36',
    gpuRenderer: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0)',
  });
  assert.equal(winUhd.isWindows, true);
  assert.equal(winUhd.isWeakIntegratedGpu, true);
  assert.equal(winUhd.useFboMsaa, false);
  assert.equal(winUhd.fboSamples, 0);
  assert.equal(winUhd.shadowCap, 1536);

  const winRtx = detectPlatformPerf(null, {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0 Safari/537.36',
    gpuRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0)',
  });
  assert.equal(winRtx.isDiscreteGpu, true);
  assert.equal(winRtx.useFboMsaa, true);
  assert.equal(winRtx.fboSamples, 2);
  assert.equal(winRtx.shadowCap, 2048);
});

test('skinActor enables frustum culling with fixed bounding spheres and overlay draw calls stay lean', () => {
  const model = batchActor(createCharacter('blue', 0), 0);
  attachActorLOD(model, 'blue', createCharacter);
  skinActor(model);
  assert.equal(model.userData.armorSkin.frustumCulled, true);
  assert.ok(model.userData.armorSkin.boundingSphere.radius >= 1.5);
  assert.equal(model.userData.glowSkin.frustumCulled, true);
  assert.ok(model.userData.glowSkin.boundingSphere.radius >= 1.5);

  const countVisibleMeshes = (root) => {
    let n = 0;
    root.traverse((o) => {
      if (o.isMesh && o.visible) n++;
    });
    return n;
  };
  assert.ok(countVisibleMeshes(batchWeapon(createViewWeapon('hands'))) <= 16);
  assert.ok(countVisibleMeshes(batchWeapon(createViewWeapon('rifle'))) <= 32);
  assert.ok(countVisibleMeshes(batchWeapon(createViewWeapon('railgun'))) <= 42);
});
