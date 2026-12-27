import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Group, PerspectiveCamera, Scene, Vector3, Vector4 } from 'three';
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
import { buildMap } from '../src/maps.js';
import { getCachedNavigation, prewarmPhysics, wallDistance } from '../src/physics.js';
import { rayBox } from '../src/surfaces.js';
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
  assert.equal(md.shadowSize, 512);
  assert.equal(hi.shadowSize, 1024);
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

test('buildMap caches shared procedural PBR textures across repeated builds', () => {
  const prevDoc = globalThis.document;
  const noop = () => {};
  const grad = { addColorStop: noop };
  const fakeCtx = new Proxy(
    {
      createLinearGradient: () => grad,
      createRadialGradient: () => grad,
      measureText: () => ({ width: 32 }),
    },
    {
      get(target, prop) {
        return prop in target ? target[prop] : noop;
      },
      set() {
        return true;
      },
    },
  );
  globalThis.document = {
    createElement: () => ({ width: 256, height: 256, getContext: () => fakeCtx }),
  };
  try {
    const first = buildMap(new Scene(), 'grid', { texSize: 256, anisotropy: 4, useDetailMaps: true });
    const second = buildMap(new Scene(), 'grid', { texSize: 256, anisotropy: 8, useDetailMaps: true });
    const collectShared = (root) => {
      const found = [];
      root.traverse((o) => {
        if (!o.isMesh || !o.material) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          for (const k of ['map', 'normalMap', 'roughnessMap']) {
            const t = m[k];
            if (t?.userData?.shared) found.push(t);
          }
        }
      });
      return new Set(found);
    };
    const setA = collectShared(first.group);
    const setB = collectShared(second.group);
    assert.ok(setA.size >= 8, `expected >= 8 cached procedural textures, got ${setA.size}`);
    assert.equal(setB.size, setA.size);
    let updatedAniso = 0;
    for (const tex of setA) {
      assert.ok(setB.has(tex), 'expected identical cached texture instance on second buildMap()');
      if (tex.anisotropy === 8) updatedAniso++;
    }
    assert.ok(updatedAniso >= 8, `expected >= 8 cached PBR textures updated to anisotropy=8, got ${updatedAniso}`);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('Effects idle draw fast-path and O(1) smokeCount bookkeeping stay exact', () => {
  const fx = new Effects(new Group());
  const cam = new PerspectiveCamera(75, 16 / 9, 0.05, 200);
  cam.position.set(0, 0, 0);
  cam.lookAt(0, 0, -1);
  cam.updateMatrixWorld(true);

  fx.draw(cam, 0.016);
  assert.equal(fx.mesh.visible, false);
  assert.equal(fx.smokeCount, 0);

  fx.tier = 0; // maxSmoke = 3
  for (let i = 0; i < 10; i++) {
    const s = fx.spawn(5, new Vector3(0, 0, -6), 0x8899aa, 0.5, 0.4);
    s.age = i * 0.02;
  }
  assert.equal(fx.smokeCount, 3);
  assert.equal(fx.live.filter((f) => f.kind === 5).length, 3);

  fx.draw(cam, 1.0); // age all smoke past duration
  fx.draw(cam, 0.016); // reap expired smoke on next draw
  assert.equal(fx.live.length, 0);
  assert.equal(fx.smokeCount, 0);
  assert.equal(fx.mesh.visible, false);

  fx.spawn(5, new Vector3(0, 0, -6), 0x8899aa, 1.0, 0.4);
  assert.equal(fx.smokeCount, 1);
  fx.clear();
  assert.equal(fx.smokeCount, 0);
  assert.equal(fx.live.length, 0);
});

function bruteWallDistance(colliders, origin, dir, limit = 100) {
  let best = limit;
  if (dir.y < 0) {
    const tFloor = -origin.y / dir.y;
    if (tFloor >= 0 && tFloor < best) best = tFloor;
  }
  const ro = [origin.x, origin.y, origin.z];
  const rd = [dir.x, dir.y, dir.z];
  for (const b of colliders) {
    if (b.slope) {
      const d = rayBox(ro, rd, [b.min.x, b.min.y, b.min.z], [b.max.x, b.max.y, b.max.z], b.slope);
      if (d < best) best = d;
      continue;
    }
    let tmin = -Infinity,
      tmax = Infinity;
    let miss = false;
    for (let i = 0; i < 3; i++) {
      const lo = i === 0 ? b.min.x : i === 1 ? b.min.y : b.min.z;
      const hi = i === 0 ? b.max.x : i === 1 ? b.max.y : b.max.z;
      if (Math.abs(rd[i]) > 1e-12) {
        const t1 = (lo - ro[i]) / rd[i];
        const t2 = (hi - ro[i]) / rd[i];
        const a = t1 < t2 ? t1 : t2;
        const c = t1 > t2 ? t1 : t2;
        if (a > tmin) tmin = a;
        if (c < tmax) tmax = c;
      } else if (ro[i] < lo || ro[i] > hi) {
        miss = true;
        break;
      }
    }
    if (miss || tmax < tmin || tmax < 0) continue;
    const tHit = tmin >= 0 ? tmin : tmax;
    if (tHit < best) best = tHit;
  }
  return best;
}

test('Spatial DDA wallDistance matches brute-force reference across 1,000 rays on all four maps', () => {
  let seed = 1337;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (const id of ['grid', 'relay', 'foundry', 'citadel']) {
    const arena = buildMap(new Scene(), id);
    prewarmPhysics(arena);
    for (let i = 0; i < 250; i++) {
      const outside = i % 10 === 0;
      const ox = (rand() * 2 - 1) * (outside ? arena.bounds + 12 : arena.bounds - 0.5);
      const oy = 0.2 + rand() * 5.2;
      const oz = (rand() * 2 - 1) * (outside ? arena.depth + 12 : arena.depth - 0.5);
      const origin = new Vector3(ox, oy, oz);
      let dir;
      if (i % 15 === 0) {
        dir = new Vector3(0, rand() > 0.5 ? -1 : 1, 0);
      } else {
        dir = new Vector3(rand() * 2 - 1, (rand() * 2 - 1) * 0.45, rand() * 2 - 1).normalize();
      }
      const limit = 18 + rand() * 85;
      const fast = wallDistance(arena.colliders, origin, dir, limit);
      const ref = bruteWallDistance(arena.colliders, origin, dir, limit);
      assert.ok(
        Math.abs(fast - ref) < 1e-7,
        `${id} ray #${i}: spatial wallDistance=${fast} !== brute=${ref} (o=${origin.toArray()}, d=${dir.toArray()})`,
      );
    }
  }
});

test('getCachedNavigation reuses baked map nav graph and resets transient BFS state', () => {
  const arenaA = buildMap(new Scene(), 'grid');
  const nav1 = getCachedNavigation(arenaA);
  nav1.update(new Vector3(0, 0, 12));
  const step1 = nav1.next(new Vector3(0, 0, -14), 0).clone();

  const arenaB = buildMap(new Scene(), 'grid');
  const nav2 = getCachedNavigation(arenaB);
  assert.equal(nav2, nav1, 'expected cached Navigation graph reused for same map id');
  assert.equal(nav2.last, -1, 'expected transient BFS state reset on cache hit');
  nav2.update(new Vector3(0, 0, 12));
  const step2 = nav2.next(new Vector3(0, 0, -14), 0);
  assert.deepEqual(step2.toArray(), step1.toArray());
});

test('Effects binds a 512x256 procedural VFX atlas and culls off-FOV particles', () => {
  const fx = new Effects(new Group());
  const atlas = fx.mesh.material.uniforms?.uAtlas?.value;
  assert.ok(atlas?.isDataTexture, 'expected procedural DataTexture VFX atlas');
  assert.equal(atlas.image.width, 512);
  assert.equal(atlas.image.height, 256);

  const cam = new PerspectiveCamera(75, 16 / 9, 0.05, 200);
  cam.position.set(0, 0, 0);
  cam.lookAt(0, 0, -1);
  cam.updateMatrixWorld(true);

  fx.spawn(0, new Vector3(40, 0, -5), 0xffffff, 1.0, 0.4); // far outside horizontal FOV cone
  fx.draw(cam, 0.016);
  assert.equal(fx.mesh.geometry.drawRange.count, 0, 'off-FOV particle must not emit quads');
  assert.equal(fx.mesh.visible, false);
});
