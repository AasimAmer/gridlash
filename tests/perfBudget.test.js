import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Group } from 'three';
import { DEFAULT_SAVE, QUALITY_IDS, QUALITY_PRESETS } from '../src/config.js';
import { Effects } from '../src/effects.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('Preset hard caps lock pixel fillrate, shadows, lights, and default Performance mode', () => {
  assert.equal(DEFAULT_SAVE.settings.quality, 'low', 'default preset must remain low (Performance)');
  const limits = {
    ultralow: { dprCap: 1.05, maxPixels: 720000, shadowSize: 0, maxPointLights: 0, postfx: 'off', atmosphere: false },
    low: { dprCap: 1.35, maxPixels: 1250000, shadowSize: 0, maxPointLights: 0, postfx: 'off', atmosphere: false },
    medium: { dprCap: 1.5, maxPixels: 1650000, shadowSize: 512, maxPointLights: 1, postfx: 'lite' },
    high: { dprCap: 1.75, maxPixels: 2300000, shadowSize: 1024, maxPointLights: 2, postfx: 'high' },
  };
  for (const id of QUALITY_IDS) {
    const p = QUALITY_PRESETS[id];
    const cap = limits[id];
    assert.ok(p.dprCap <= cap.dprCap, `${id}: dprCap ${p.dprCap} exceeded cap ${cap.dprCap}`);
    assert.ok(p.maxPixels <= cap.maxPixels, `${id}: maxPixels ${p.maxPixels} exceeded cap ${cap.maxPixels}`);
    assert.ok(p.shadowSize <= cap.shadowSize, `${id}: shadowSize ${p.shadowSize} exceeded cap ${cap.shadowSize}`);
    assert.ok(
      p.maxPointLights <= cap.maxPointLights,
      `${id}: maxPointLights ${p.maxPointLights} exceeded cap ${cap.maxPointLights}`,
    );
    assert.equal(p.postfx, cap.postfx, `${id}: postfx mode changed from ${cap.postfx}`);
    assert.equal(p.weaponPhysical, false, `${id}: weaponPhysical must stay false for mobile/desktop pacing`);
    if (cap.atmosphere !== undefined) {
      assert.equal(p.atmosphere, cap.atmosphere, `${id}: atmosphere must stay ${cap.atmosphere}`);
    }
  }
});

test('VFX atlas fragment shader stays lookup-based with early discard and capped overdraw', () => {
  const fx = new Effects(new Group());
  const mat = fx.mesh.material;
  const atlas = mat.uniforms?.uAtlas?.value;
  assert.ok(atlas?.isDataTexture, 'Effects must bind a procedural DataTexture uAtlas');
  assert.equal(atlas.image.width, 512);
  assert.equal(atlas.image.height, 256);

  const frag = mat.fragmentShader;
  assert.ok(/discard\s*;/.test(frag), 'VFX fragment shader must early-discard transparent pixels');
  for (const banned of ['exp(', 'sin(', 'cos(', 'atan(', 'length(']) {
    assert.ok(!frag.includes(banned), `VFX fragment shader must not call ${banned} (bake into uAtlas instead)`);
  }

  const src = read('src/effects.js');
  const drawBody = src.slice(src.indexOf('draw(camera, dt)'));
  const clampMatches = [...drawBody.matchAll(/dist\s*\*\s*(0\.\d+)/g)].map((m) => Number(m[1]));
  assert.ok(clampMatches.length >= 4, 'expected near-camera angular clamps in Effects.draw()');
  assert.ok(
    Math.max(...clampMatches) <= 0.45,
    `near-camera billboard clamp ${Math.max(...clampMatches)} exceeded 0.45`,
  );
  assert.ok(/maxSmoke\s*=\s*this\.tier\s*===\s*0\s*\?\s*3\s*:\s*this\.tier\s*===\s*1\s*\?\s*6\s*:\s*this\.tier\s*===\s*2\s*\?\s*10\s*:\s*14/.test(src));
  assert.ok(/surfaceNormal\([\s\S]*?_surfN\.set/.test(src), 'surfaceNormal must reuse scratch vector _surfN');
});

test('PostFX enforces lean pass counts, zero resting chroma, and algebraic linearToSRGB', () => {
  const src = read('src/postfx.js');
  const chromaHits = [...src.matchAll(/chroma:\s*([0-9.]+)/g)].map((m) => Number(m[1]));
  assert.equal(chromaHits.length, 4, 'expected chroma defined for all 4 arena grades');
  for (const c of chromaHits) assert.equal(c, 0, 'resting chroma must remain 0 to avoid extra full-screen fetches');

  assert.ok(/const\s+levels\s*=\s*isLite\s*\?\s*1\s*:\s*2;/.test(src), 'PostFX bloom levels must stay 1 (lite) / 2 (high)');
  const bloomMatch = src.match(/const\s+maxBloomW\s*=\s*isLite\s*\?\s*(\d+)\s*:\s*(\d+);/);
  assert.ok(bloomMatch, 'expected maxBloomW declaration in src/postfx.js');
  assert.ok(Number(bloomMatch[1]) <= 360, `lite maxBloomW ${bloomMatch[1]} exceeded 360`);
  assert.ok(Number(bloomMatch[2]) <= 480, `high maxBloomW ${bloomMatch[2]} exceeded 480`);

  const srgbBlock = src.match(/vec3\s+linearToSRGB\s*\([^)]*\)\s*\{[\s\S]*?\}/);
  assert.ok(srgbBlock && !srgbBlock[0].includes('pow('), 'linearToSRGB must avoid per-pixel pow()');
  assert.ok(!src.includes('atan('), 'PostFX shader must avoid per-pixel atan()');
});

test('Audio avoids HRTF convolvers and disables reverb on Performance/Ultra Low presets', () => {
  const src = read('src/audio.js');
  assert.ok(!/panningModel\s*=\s*['"]HRTF['"]/.test(src), 'HRTF PannerNode is banned; use StereoPannerNode');
  assert.ok(src.includes('createStereoPanner'), 'expected StereoPannerNode spatial panning');
  assert.ok(
    /this\.quality\s*===\s*'ultralow'\s*\|\|\s*this\.quality\s*===\s*'low'/.test(src),
    'reverb send must be disabled on low and ultralow presets',
  );
  assert.ok(src.includes('prewarmBatch('), 'audio must expose chunked prewarmBatch() for loading screen');
});

test('HUD and CSS avoid live backdrop-filter, drop-shadow, giant inset blur, and 3D tilt loops', () => {
  const overlays = read('src/overlays.css');
  const combat = read('src/combat.css');
  const hud = read('src/hud.js');

  const xhair = overlays.match(/#crosshair\s*\{[^}]*\}/);
  assert.ok(xhair && !xhair[0].includes('drop-shadow'), '#crosshair must not use filter: drop-shadow');

  const dmgFlash = overlays.match(/#damage-flash\s*\{[^}]*\}/);
  assert.ok(dmgFlash && !dmgFlash[0].includes('box-shadow'), '#damage-flash must use radial-gradient, not inset box-shadow');

  const dmgAngle = combat.match(/#damage-angle\s*\{[^}]*\}/);
  assert.ok(dmgAngle && !dmgAngle[0].includes('drop-shadow'), '#damage-angle must not use filter: drop-shadow');

  assert.ok(/backdrop-filter:\s*none\s*!important/.test(combat), '#hud must force backdrop-filter: none !important');
  assert.ok(!hud.includes('perspective(900px)'), 'HUD must not run per-frame 3D perspective() CSS transforms');
});

test('Preloading, static baking, shared caches, and hot-loop guards stay intact', () => {
  const render = read('src/render.js');
  const game = read('src/game.js');
  const maps = read('src/maps.js');
  const bots = read('src/botMovement.js');

  assert.ok(render.includes('freezeStaticGroup('), 'ArenaView must freeze static arena matrices');
  assert.ok(render.includes('this.bakedMaps'), 'ArenaView must reuse LRU bakedMaps cache');
  assert.ok(render.includes('userData?.shared'), 'disposeMap/sky teardown must guard shared textures');
  assert.ok(!render.includes('matrixWorldAutoUpdate = false'), 'never disable matrixWorldAutoUpdate on dynamic roots');

  assert.ok(game.includes('async preloadAndStart('), 'Game must preload match assets behind #loading-screen');
  assert.ok(game.includes('getCachedNavigation('), 'Game must reuse cached Navigation graph across rematches');
  assert.ok(game.includes('prewarmPhysics('), 'Game must prewarm spatial physics grid during load');
  assert.ok(/const\s+steps\s*=\s*dt\s*>\s*0\.034\s*\?\s*2\s*:\s*1;/.test(game), 'catch-up substeps must be capped at 2');

  const atmo = maps.match(/function\s+buildAtmosphere[\s\S]*?return\s+pts;/);
  assert.ok(atmo && !atmo[0].includes('exp('), 'buildAtmosphere shader must avoid exp()');
  assert.ok(bots.includes('_lastPlanTick'), 'botMovement must stagger multi-candidate plan() calls per tick');
});
