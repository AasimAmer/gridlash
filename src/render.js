import * as T from 'three';
import { Effects, FADE_TIME, scanMaterials, surfaceNormal } from './effects.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { clamp, supportingRamp, wallDistance } from './physics.js';
import { installStations } from './beacons.js';
import { buildMap } from './maps.js';
import { createCharacter, createViewWeapon, animateViewWeapon } from './models.js';
import { lowerPose } from './draw.js';
import { WEAPON_IDS, qualityPreset } from './config.js';
import { animateCharacter } from './locomotion.js';
import {
  attachActorLOD,
  bakeWeaponVertexData,
  batchActor,
  batchWeapon,
  buildRemoteWeapon,
  createTexturedVertexPaint,
  ensureIndexed,
  setActorLOD,
  setActorShaderLite,
  setArenaLighting,
  skinActor,
  weaponGlow,
  weaponPaint,
} from './batching.js';
import { setWeaponMaterialQuality } from './equipment.js';
import { setGloveMaterialQuality } from './gloves.js';
import { PostFX } from './postfx.js';
import { detectPlatformPerf } from './platformPerf.js';

const V = T.Vector3;
// Zero-allocation scratch vectors shared inside ArenaView.render()!
const _w0 = new V(),
  _w1 = new V(),
  _w2 = new V(),
  _w3 = new V(),
  _w6 = new V(),
  _camFwd = new V();
const _shadowDummy = new T.Object3D();
const skyTexCache = new Map();
let sharedCoronaTex = null;

function createGrenadeMesh() {
  const g = new T.Group();
  const shellMat = new T.MeshStandardMaterial({ color: 0x1b273a, roughness: 0.28, metalness: 0.78 });
  const ringMat = new T.MeshBasicMaterial({ color: new T.Color(0x3ceeff).multiplyScalar(2.6), toneMapped: false });
  const core = new T.Mesh(new T.OctahedronGeometry(0.088, 1), shellMat);
  const ring1 = new T.Mesh(new T.TorusGeometry(0.09, 0.013, 8, 18), ringMat);
  const ring2 = new T.Mesh(new T.TorusGeometry(0.09, 0.011, 8, 18), ringMat);
  ring2.rotation.x = Math.PI / 2;
  g.add(core, ring1, ring2);
  g.userData.ringMat = ringMat;
  g.visible = false;
  return g;
}

// Contested OVERCHARGE CORE 3D world landmark (zero extra allocations at runtime!).
function createPowerCoreMesh() {
  const g = new T.Group();
  const coreMat = new T.MeshBasicMaterial({ color: new T.Color(0xffd24c).multiplyScalar(2.4), toneMapped: false });
  const ringMat = new T.MeshBasicMaterial({ color: new T.Color(0x3cf0ff).multiplyScalar(2.0), toneMapped: false });
  const gem = new T.Mesh(new T.OctahedronGeometry(0.42, 0), coreMat);
  const r1 = new T.Mesh(new T.TorusGeometry(0.68, 0.032, 8, 28), ringMat);
  const r2 = new T.Mesh(new T.TorusGeometry(0.86, 0.022, 8, 32), coreMat);
  r2.rotation.x = Math.PI / 2;
  const beamMat = new T.MeshBasicMaterial({
    color: new T.Color(0xffd86c).multiplyScalar(1.4),
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    toneMapped: false,
  });
  const pillar = new T.Mesh(new T.CylinderGeometry(0.18, 0.44, 5.2, 16, 1, true), beamMat);
  pillar.position.y = 2.0;
  g.add(gem, r1, r2, pillar);
  g.userData = { gem, r1, r2, pillar };
  g.visible = false;
  return g;
}

// Anti-circle 90-degree Orthogonal Holo-Cage for CONTROL Mode Capture Zones!
function createControlZoneMesh() {
  const g = new T.Group();
  const wallMat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    toneMapped: false,
    uniforms: {
      uColor: { value: new T.Color(0x78e8ff) },
      uTime: { value: 0 },
      uAlert: { value: 0 },
    },
    vertexShader: 'varying highp vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `
      precision mediump float;
      uniform vec3 uColor;
      uniform float uTime, uAlert;
      varying highp vec2 vUv;
      void main() {
        float bottom = pow(max(0.0001, 1.0 - vUv.y), 2.1);
        float scan = 0.65 + 0.35 * sin(vUv.y * 28.0 - uTime * 5.0);
        float border = step(0.955, vUv.x) + step(vUv.x, 0.045) + step(0.94, vUv.y);
        float pulse = 1.0 + uAlert * 0.45 * sin(uTime * 14.0);
        float a = clamp((bottom * 0.34 * scan + border * 0.55) * pulse, 0.0, 0.92);
        gl_FragColor = vec4(uColor * (1.25 + border * 0.85) * pulse, a);
      }`,
  });
  const pylonMat = new T.MeshBasicMaterial({ color: new T.Color(0x78e8ff).multiplyScalar(1.9), toneMapped: false });
  const r = 4.6;
  const h = 2.8;
  const wallGeo = new T.PlaneGeometry(r * 2, h);
  for (let i = 0; i < 4; i++) {
    const wall = new T.Mesh(wallGeo, wallMat);
    const ang = (i * Math.PI) / 2;
    wall.position.set(Math.sin(ang) * r, h * 0.5, Math.cos(ang) * r);
    wall.rotation.y = ang;
    g.add(wall);
  }
  const pylonGeo = new T.BoxGeometry(0.18, h + 0.7, 0.18);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const pylon = new T.Mesh(pylonGeo, pylonMat);
      pylon.position.set(sx * r, (h + 0.7) * 0.5, sz * r);
      g.add(pylon);
    }
  }
  const floorMat = new T.MeshBasicMaterial({
    color: 0x78e8ff,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    blending: T.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    toneMapped: false,
  });
  const floorPad = new T.Mesh(new T.PlaneGeometry(r * 2, r * 2), floorMat);
  floorPad.rotation.x = -Math.PI / 2;
  floorPad.position.y = 0.04;
  g.add(floorPad);
  g.userData = { wallMat, pylonMat, floorMat };
  g.visible = false;
  return g;
}

// Expanding NaN-safe additive Fresnel Recon Sonar dome + ground pulse ring!
function createSonarMesh() {
  const g = new T.Group();
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    toneMapped: false,
    uniforms: { uAlpha: { value: 0 }, uTime: { value: 0 } },
    vertexShader: `
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vL;
      void main() {
        vL = position;
        vN = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vV = normalize(-mv.xyz + vec3(0.0, 0.0, 0.0001));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      precision mediump float;
      uniform float uAlpha, uTime;
      varying vec3 vN, vV, vL;
      void main() {
        float ndv = abs(dot(normalize(vN + vec3(1e-5)), normalize(vV + vec3(1e-5))));
        float fres = pow(max(0.0001, 1.0 - ndv), 2.8);
        float grid = 0.55 + 0.45 * sin(vL.y * 18.0 - uTime * 16.0);
        vec3 col = mix(vec3(0.14, 0.72, 1.65), vec3(0.45, 2.2, 2.4), fres);
        float a = clamp((fres * 0.75 + 0.08) * grid * uAlpha, 0.0, 0.85);
        gl_FragColor = vec4(col * a, a);
      }`,
  });
  const dome = new T.Mesh(new T.SphereGeometry(1, 32, 20), mat);
  g.add(dome);
  g.userData = { mat };
  g.visible = false;
  return g;
}

// Bespoke per-arena AAA sci-fi lighting, fog, sky, sun & overlay themes.
const ARENA_THEMES = {
  grid: {
    sunPos: [-26, 31, 14],
    sunColor: 0xfff5e4,
    sunIntensity: 3.05,
    hemiSky: 0x9ad2ff,
    hemiGround: 0x4b688a,
    hemiIntensity: 0.84,
    rimPos: [24, 14, -22],
    rimColor: 0x46dcff,
    rimIntensity: 0.64,
    fogColor: 0xb2d8f6,
    fogDensity: 0.0096,
    envIntensity: 0.56,
    coronaColor: 0xfff6e2,
    coronaScale: 24,
    overlayKey: 0xfff6ea,
    overlayKeyInt: 2.25,
    overlayRim: 0x4ae0ff,
    overlayRimInt: 1.7,
    overlaySky: 0xd0e8ff,
    overlayGround: 0x627ea0,
    overlayHemiInt: 1.24,
    overlayEnvInt: 0.92,
  },
  relay: {
    sunPos: [24, 21, -18],
    sunColor: 0xf4f0ff,
    sunIntensity: 2.75,
    hemiSky: 0xaab0dc,
    hemiGround: 0x454b66,
    hemiIntensity: 0.86,
    rimPos: [-22, 14, 20],
    rimColor: 0x64ccf2,
    rimIntensity: 0.52,
    fogColor: 0x9fa0cc,
    fogDensity: 0.0106,
    envIntensity: 0.52,
    coronaColor: 0xe8dcf8,
    coronaScale: 24,
    overlayKey: 0xf4f0ff,
    overlayKeyInt: 2.15,
    overlayRim: 0x62ccf0,
    overlayRimInt: 1.55,
    overlaySky: 0xc2c4ea,
    overlayGround: 0x545a78,
    overlayHemiInt: 1.22,
    overlayEnvInt: 0.88,
  },
  foundry: {
    sunPos: [-28, 21, 14],
    sunColor: 0xffd29a,
    sunIntensity: 3.15,
    hemiSky: 0x7cb6d4,
    hemiGround: 0x3e5260,
    hemiIntensity: 0.82,
    rimPos: [24, 15, -20],
    rimColor: 0x4cc4e2,
    rimIntensity: 0.74,
    fogColor: 0xd2ac8c,
    fogDensity: 0.0104,
    envIntensity: 0.58,
    coronaColor: 0xffca7a,
    coronaScale: 28,
    overlayKey: 0xffd8aa,
    overlayKeyInt: 2.25,
    overlayRim: 0x4ec8e8,
    overlayRimInt: 1.75,
    overlaySky: 0xa0cce2,
    overlayGround: 0x526470,
    overlayHemiInt: 1.2,
    overlayEnvInt: 0.92,
  },
  citadel: {
    sunPos: [-20, 28, -24],
    sunColor: 0xfff6e0,
    sunIntensity: 3.0,
    hemiSky: 0x8ad8f5,
    hemiGround: 0x38546c,
    hemiIntensity: 0.86,
    rimPos: [22, 16, 22],
    rimColor: 0x3cf0ff,
    rimIntensity: 0.7,
    fogColor: 0xa2cce6,
    fogDensity: 0.0094,
    envIntensity: 0.58,
    coronaColor: 0xe6fbff,
    coronaScale: 26,
    overlayKey: 0xfff6ea,
    overlayKeyInt: 2.2,
    overlayRim: 0x40e8ff,
    overlayRimInt: 1.72,
    overlaySky: 0xc2e8ff,
    overlayGround: 0x4e6c84,
    overlayHemiInt: 1.22,
    overlayEnvInt: 0.92,
  },
};

function batchMap(group) {
  group.updateMatrixWorld(true);
  const bins = new Map();
  const flatPbrBins = new Map();
  const flatGlowBins = new Map();
  const texturedPbrBins = new Map();
  group.traverse((o) => {
    if (
      o.userData.moving ||
      !o.isMesh ||
      o.isInstancedMesh ||
      Array.isArray(o.material)
    )
      return;
    const m = o.material;
    if (m.transparent && m.depthWrite !== false) return;
    if (
      m.isMeshStandardMaterial &&
      !m.isShaderMaterial &&
      !m.transparent &&
      !m.map &&
      !m.normalMap &&
      !m.roughnessMap
    ) {
      if (m.emissive?.getHex?.()) {
        const gKey = `g:${o.renderOrder}`;
        if (!flatGlowBins.has(gKey)) flatGlowBins.set(gKey, []);
        flatGlowBins.get(gKey).push(o);
        return;
      }
      const pKey = `p:${o.castShadow}:${o.receiveShadow}:${o.renderOrder}`;
      if (!flatPbrBins.has(pKey)) flatPbrBins.set(pKey, []);
      flatPbrBins.get(pKey).push(o);
      return;
    }
    if (
      m.isMeshStandardMaterial &&
      !m.isShaderMaterial &&
      !m.transparent &&
      !m.emissive?.getHex?.() &&
      !m.map &&
      m.normalMap &&
      m.roughnessMap
    ) {
      const tKey = `t:${m.normalMap.uuid}:${m.roughnessMap.uuid}:${o.castShadow}:${o.receiveShadow}:${o.renderOrder}`;
      if (!texturedPbrBins.has(tKey)) texturedPbrBins.set(tKey, []);
      texturedPbrBins.get(tKey).push(o);
      return;
    }
    const key =
      m.uuid +
      ':' +
      o.castShadow +
      ':' +
      o.receiveShadow +
      ':' +
      o.renderOrder +
      ':' +
      !!m.transparent;
    if (!bins.has(key)) bins.set(key, []);
    bins.get(key).push(o);
  });
  for (const objects of bins.values()) {
    if (objects.length < 2) continue;
    const first = objects[0];
    const pieces = objects.map((o) => ensureIndexed(o.geometry.clone()).applyMatrix4(o.matrixWorld));
    const mesh = new T.Mesh(mergeGeometries(pieces), first.material);
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.renderOrder = first.renderOrder;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    group.add(mesh);
    objects.forEach((o) => {
      o.removeFromParent();
      o.geometry.dispose();
    });
    pieces.forEach((g) => g.dispose());
  }
  const mergeBaked = (mapBins, targetMat, isGlow) => {
    for (const objects of mapBins.values()) {
      if (objects.length < 2) continue;
      const first = objects[0];
      const mat =
        typeof targetMat === 'function'
          ? targetMat(first.material)
          : targetMat;
      const pieces = objects.map((o) => {
        const g = ensureIndexed(o.geometry.clone());
        g.applyMatrix4(o.matrixWorld);
        for (const attr of Object.keys(g.attributes)) {
          if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') g.deleteAttribute(attr);
        }
        bakeWeaponVertexData(g, o.material, isGlow);
        return g;
      });
      const mesh = new T.Mesh(mergeGeometries(pieces, false), mat);
      mesh.castShadow = isGlow ? false : first.castShadow;
      mesh.receiveShadow = isGlow ? false : first.receiveShadow;
      mesh.renderOrder = first.renderOrder;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
      objects.forEach((o) => {
        o.removeFromParent();
        o.geometry.dispose();
      });
      pieces.forEach((g) => g.dispose());
    }
  };
  mergeBaked(flatPbrBins, weaponPaint, false);
  mergeBaked(flatGlowBins, weaponGlow, true);
  mergeBaked(
    texturedPbrBins,
    (m) => createTexturedVertexPaint(m.normalMap, m.roughnessMap, m.normalScale),
    false,
  );
}

// Prune empty static wrappers, precompute bounding spheres, and freeze static local matrices
// so Three.js skips redundant per-frame matrix multiplications on the static arena graph.
function freezeStaticGroup(group) {
  const u = group.userData || {};
  const dynamicRoots = new Set();
  if (u.hoist) dynamicRoots.add(u.hoist);
  if (u.rotor) dynamicRoots.add(u.rotor);
  if (u.rotor2) dynamicRoots.add(u.rotor2);
  if (u.orbitalRing) dynamicRoots.add(u.orbitalRing);
  if (u.atmosphere) dynamicRoots.add(u.atmosphere);
  if (u.drones) for (const d of u.drones) dynamicRoots.add(d.mesh);

  const isDynamicBranch = (obj) => {
    if (obj.userData?.moving || dynamicRoots.has(obj)) return true;
    for (let i = 0; i < obj.children.length; i++) {
      if (isDynamicBranch(obj.children[i])) return true;
    }
    return false;
  };

  // Prune empty non-moving Groups left behind after geometry merging.
  for (let i = group.children.length - 1; i >= 0; i--) {
    const ch = group.children[i];
    if (ch.isGroup && ch.children.length === 0 && !isDynamicBranch(ch)) {
      ch.removeFromParent();
    }
  }

  group.updateMatrixWorld(true);
  let frozenCount = 0;
  const freeze = (obj, ancestorDynamic) => {
    const dyn = ancestorDynamic || obj.userData?.moving || dynamicRoots.has(obj);
    if (!dyn) {
      if (obj.geometry && !obj.geometry.boundingSphere) obj.geometry.computeBoundingSphere();
      obj.matrixAutoUpdate = false;
      obj.updateMatrix();
      frozenCount++;
    }
    for (let i = 0; i < obj.children.length; i++) {
      freeze(obj.children[i], dyn);
    }
  };
  freeze(group, false);
  group.userData.frozenStaticNodes = frozenCount;
}

// Bake a rich cinematic sci-fi sky dome with directional sun Mie halo, sculpted clouds,
// subtle orbital atmosphere detail, and zero per-frame shader overhead.
function sky(id, sunPos, skyW = 2048, skyH = 1024) {
  const dir = new V(...sunPos).normalize();
  const skyKey = `${id}:${skyW}`;
  let t = skyTexCache.get(skyKey);
  if (t) {
    skyTexCache.delete(skyKey);
    skyTexCache.set(skyKey, t);
  } else {
    const palette = {
      grid: ['#06216b', '#1b6be0', '#8cd8ff', '#eafaff', '#1f3556'],
      relay: ['#12123c', '#333078', '#7d72b8', '#cfc0e8', '#2b2d52'],
      foundry: ['#0d243b', '#2b5474', '#d07a42', '#ffdca2', '#1d2d3a'],
      citadel: ['#061c3a', '#0f4c7d', '#5ec8e8', '#e6fbff', '#1a334a'],
    }[id];
    const sx = skyW / 2048;
    const sy = skyH / 1024;
    const c = document.createElement('canvas');
    c.width = skyW;
    c.height = skyH;
    const ctx = c.getContext('2d'),
      grad = ctx.createLinearGradient(0, 0, 0, skyH);
    grad.addColorStop(0, palette[0]);
    grad.addColorStop(0.24, palette[1]);
    grad.addColorStop(0.44, palette[2]);
    grad.addColorStop(0.515, palette[3]);
    grad.addColorStop(0.62, palette[4]);
    grad.addColorStop(1, palette[4]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, skyW, skyH);

    let seed = id === 'relay' ? 1941 : id === 'foundry' ? 3017 : 773;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;

    // Relay twilight starfield + subtle orbital atmosphere band in upper hemisphere.
    if (id === 'relay') {
      const stars = Math.round(200 * Math.max(0.4, sx));
      for (let i = 0; i < stars; i++) {
        const px = random() * skyW;
        const py = (16 + random() * 310) * sy;
        const r = Math.max(0.5, (0.45 + random() * 0.75) * sx);
        ctx.fillStyle = random() > 0.35 ? 'rgba(220,238,255,0.48)' : 'rgba(190,170,255,0.52)';
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (id === 'grid') {
      ctx.save();
      ctx.strokeStyle = 'rgba(180,235,255,0.16)';
      ctx.lineWidth = Math.max(1, 2.2 * sx);
      ctx.beginPath();
      ctx.moveTo(0, 210 * sy);
      ctx.bezierCurveTo(640 * sx, 92 * sy, 1408 * sx, 320 * sy, skyW, 210 * sy);
      ctx.stroke();
      ctx.restore();
    }

    // Directional solar Mie scattering glow aligned with sunPos on Three.js SphereGeometry UVs.
    const uSun = (0.5 - Math.atan2(dir.z, dir.x) / (Math.PI * 2) + 1) % 1;
    const vSun = Math.acos(Math.max(-1, Math.min(1, dir.y))) / Math.PI;
    const sunX = uSun * skyW;
    const sunY = vSun * skyH;
    const glowTint =
      id === 'foundry'
        ? ['rgba(255,244,210,0.95)', 'rgba(255,180,96,0.44)', 'rgba(255,120,42,0.12)', 'rgba(255,120,42,0)']
        : id === 'relay'
          ? ['rgba(248,232,255,0.9)', 'rgba(176,120,255,0.38)', 'rgba(72,220,255,0.14)', 'rgba(72,220,255,0)']
          : ['rgba(255,252,240,0.95)', 'rgba(180,234,255,0.38)', 'rgba(84,186,255,0.10)', 'rgba(84,186,255,0)'];
    for (const shift of [-skyW, 0, skyW]) {
      const sg = ctx.createRadialGradient(sunX + shift, sunY, 6 * sx, sunX + shift, sunY, 440 * sx);
      sg.addColorStop(0, glowTint[0]);
      sg.addColorStop(0.14, glowTint[1]);
      sg.addColorStop(0.48, glowTint[2]);
      sg.addColorStop(1, glowTint[3]);
      ctx.fillStyle = sg;
      ctx.fillRect(0, 0, skyW, Math.ceil(620 * sy));
    }

    // Sculpted two-tone clouds: luminous sunlit tops over cool/moody shaded undersides.
    const makePuff = (inner, mid) => {
      const layer = document.createElement('canvas');
      const ps = Math.max(32, Math.round(128 * sx));
      layer.width = layer.height = ps;
      const half = ps * 0.5;
      const l = layer.getContext('2d'),
        cloud = l.createRadialGradient(half, half, 0, half, half, half);
      cloud.addColorStop(0, inner);
      cloud.addColorStop(0.48, mid);
      cloud.addColorStop(1, 'rgba(0,0,0,0)');
      l.fillStyle = cloud;
      l.fillRect(0, 0, ps, ps);
      return layer;
    };
    const litPuff = makePuff(
      id === 'foundry'
        ? 'rgba(255,222,174,0.72)'
        : id === 'relay'
          ? 'rgba(216,184,255,0.58)'
          : 'rgba(255,255,255,0.76)',
      id === 'foundry'
        ? 'rgba(255,168,104,0.34)'
        : id === 'relay'
          ? 'rgba(116,220,255,0.24)'
          : 'rgba(218,242,255,0.36)',
    );
    const darkPuff = makePuff(
      id === 'foundry'
        ? 'rgba(32,54,74,0.56)'
        : id === 'relay'
          ? 'rgba(22,16,66,0.58)'
          : 'rgba(46,92,158,0.40)',
      id === 'foundry'
        ? 'rgba(42,66,88,0.22)'
        : id === 'relay'
          ? 'rgba(48,30,112,0.22)'
          : 'rgba(66,120,188,0.16)',
    );
    const cloudPuffs = Math.round(44 * Math.max(0.55, sx));
    for (let i = 0; i < 32; i++) {
      const x = random() * skyW,
        y = (110 + random() * 335) * sy;
      for (let j = 0; j < cloudPuffs; j++) {
        const u = random() - 0.5,
          w = (32 + random() * 150) * sx,
          h = w * (0.24 + 0.42 * random());
        const ox = x + u * 320 * sx - w / 2,
          oy = y + random() * 28 * sy - h * (1 - Math.abs(u));
        const a = 0.036 + random() * 0.075;
        ctx.globalAlpha = a * 0.78;
        for (const shift of [-skyW, 0, skyW]) ctx.drawImage(darkPuff, ox + shift, oy + h * 0.22, w, h * 0.9);
        ctx.globalAlpha = a;
        for (const shift of [-skyW, 0, skyW]) ctx.drawImage(litPuff, ox + shift, oy, w, h);
      }
    }
    ctx.globalAlpha = 1;

    // Crisp subtle sci-fi horizon glow band separates distant skyline towers cleanly.
    const hg = ctx.createLinearGradient(0, 445 * sy, 0, 560 * sy);
    hg.addColorStop(0, 'rgba(0,0,0,0)');
    hg.addColorStop(
      0.55,
      id === 'foundry'
        ? 'rgba(255,196,126,0.34)'
        : id === 'relay'
          ? 'rgba(130,224,255,0.26)'
          : 'rgba(160,236,255,0.28)',
    );
    hg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = hg;
    ctx.fillRect(0, 445 * sy, skyW, Math.ceil(115 * sy));

    t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.userData = { shared: true };
    if (skyTexCache.size >= 4) {
      const oldestKey = skyTexCache.keys().next().value;
      skyTexCache.get(oldestKey)?.dispose();
      skyTexCache.delete(oldestKey);
    }
    skyTexCache.set(skyKey, t);
  }

  const segsW = skyW <= 512 ? 20 : skyW <= 1024 ? 28 : 40;
  const segsH = skyW <= 512 ? 14 : skyW <= 1024 ? 20 : 32;
  const dome = new T.Mesh(
    new T.SphereGeometry(130, segsW, segsH),
    new T.MeshBasicMaterial({ map: t, side: T.BackSide, fog: false, depthWrite: false }),
  );
  dome.matrixAutoUpdate = false;
  dome.updateMatrix();

  // HDR optical solar corona disc triggers gentle realistic sky bloom when looking toward the sun!
  const theme = ARENA_THEMES[id];
  if (!sharedCoronaTex) {
    const sc = document.createElement('canvas');
    sc.width = sc.height = 128;
    const sctx = sc.getContext('2d');
    const srad = sctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    srad.addColorStop(0, 'rgba(255,255,255,1)');
    srad.addColorStop(0.18, 'rgba(255,255,255,0.72)');
    srad.addColorStop(0.45, 'rgba(255,255,255,0.18)');
    srad.addColorStop(1, 'rgba(255,255,255,0)');
    sctx.fillStyle = srad;
    sctx.fillRect(0, 0, 128, 128);
    sharedCoronaTex = new T.CanvasTexture(sc);
    sharedCoronaTex.userData = { shared: true };
  }
  const coronaMat = new T.SpriteMaterial({
    map: sharedCoronaTex,
    color: new T.Color(theme.coronaColor).multiplyScalar(2.4),
    blending: T.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const corona = new T.Sprite(coronaMat);
  corona.position.copy(dir).multiplyScalar(118);
  corona.scale.setScalar(theme.coronaScale);
  corona.matrixAutoUpdate = false;
  corona.updateMatrix();
  dome.add(corona);
  dome.userData.corona = corona;
  return dome;
}

// Bake a compact per-arena HDR PMREM environment cubemap ONCE per map so every metallic surface
// (floors, steel girders, held weapons, gloves, and bots) reflects real Grid / Relay / Foundry light!
function buildArenaEnv(pm, id) {
  const s = new T.Scene();
  const cfg = {
    grid: {
      top: 0x1a5ee0,
      mid: 0x9ce2ff,
      bot: 0x243b5a,
      sun: 0xfff4dd,
      sunPos: [-12, 14, 6],
      neon: 0x20e4ff,
      neonPos: [10, 4, -10],
    },
    relay: {
      top: 0x2c2868,
      mid: 0xa694d8,
      bot: 0x2b304c,
      sun: 0xf4ecff,
      sunPos: [12, 10, -8],
      neon: 0x58ccf0,
      neonPos: [-10, 4, 10],
    },
    foundry: {
      top: 0x1d4b72,
      mid: 0xffb86c,
      bot: 0x1c2c38,
      sun: 0xffb454,
      sunPos: [-14, 9, 6],
      neon: 0x3ec0e0,
      neonPos: [10, 5, -10],
    },
    citadel: {
      top: 0x0c3c6e,
      mid: 0x82def8,
      bot: 0x1c344a,
      sun: 0xfff4dc,
      sunPos: [-12, 12, -12],
      neon: 0x3ef0ff,
      neonPos: [12, 6, 12],
    },
  }[id];

  // Gradient HDR environment dome.
  const domeGeo = new T.SphereGeometry(24, 24, 16);
  const domeMat = new T.ShaderMaterial({
    side: T.BackSide,
    uniforms: {
      uTop: { value: new T.Color(cfg.top).multiplyScalar(1.35) },
      uMid: { value: new T.Color(cfg.mid).multiplyScalar(1.55) },
      uBot: { value: new T.Color(cfg.bot).multiplyScalar(1.1) },
    },
    vertexShader: 'varying vec3 vDir; void main(){ vDir=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `
      uniform vec3 uTop, uMid, uBot;
      varying vec3 vDir;
      void main(){
        float y = vDir.y;
        vec3 col = y > 0.0 ? mix(uMid, uTop, pow(y, 0.55)) : mix(uMid * 0.65, uBot, pow(-y, 0.45));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  s.add(new T.Mesh(domeGeo, domeMat));

  // Bright HDR solar box & sci-fi neon accent strip inside the reflection probe.
  const sunGeo = new T.SphereGeometry(3.2, 12, 8);
  const sunMat = new T.MeshBasicMaterial({ color: new T.Color(cfg.sun).multiplyScalar(5.5) });
  const sunMesh = new T.Mesh(sunGeo, sunMat);
  sunMesh.position.set(...cfg.sunPos);
  s.add(sunMesh);

  const neonGeo = new T.BoxGeometry(14, 1.4, 1.4);
  const neonMat = new T.MeshBasicMaterial({ color: new T.Color(cfg.neon).multiplyScalar(3.4) });
  const neonMesh = new T.Mesh(neonGeo, neonMat);
  neonMesh.position.set(...cfg.neonPos);
  neonMesh.lookAt(0, 0, 0);
  s.add(neonMesh);

  const tex = pm.fromScene(s, 0.035).texture;
  domeGeo.dispose();
  domeMat.dispose();
  sunGeo.dispose();
  sunMat.dispose();
  neonGeo.dispose();
  neonMat.dispose();
  return tex;
}

function disposeMap(map) {
  if (!map) return;
  map.group.removeFromParent();
  const mats = new Set(map.group.userData.materials);
  const texs = new Set(map.group.userData.textures || []);
  map.group.traverse((o) => {
    o.geometry?.dispose();
    if (o.isInstancedMesh) o.dispose();
    if (o.material) mats.add(o.material);
  });
  for (const m of mats) {
    if (m.map) texs.add(m.map);
    if (m.normalMap) texs.add(m.normalMap);
    if (m.roughnessMap) texs.add(m.roughnessMap);
    m.dispose();
  }
  for (const t of texs) {
    if (t && !t.userData?.shared) t.dispose();
  }
}

function makeContact() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d'),
    g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(6,17,40,.65)');
  g.addColorStop(0.55, 'rgba(8,20,45,.22)');
  g.addColorStop(1, 'rgba(8,20,45,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), depthWrite: false, transparent: true });
}

export class ArenaView {
  constructor(sound) {
    this.sound = sound;
    this.stepPoint = new V();
    const gl = (this.gl = new T.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    }));
    gl.autoClear = false;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = T.PCFShadowMap;
    gl.toneMapping = T.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.06;
    this.perf = detectPlatformPerf(gl);
    this.targetFrameMs = 16.67;
    this.shadowAccum = 0;
    this.shadowDirty = true;
    const world = (this.world = new T.Scene()),
      overlay = (this.overlay = new T.Scene());
    this.camera = new T.PerspectiveCamera(80, 1, 0.045, 220);
    this.handCam = new T.PerspectiveCamera(70, 1, 0.015, 5);
    world.fog = new T.FogExp2(0x9ac8ee, 0.0102);

    // Pre-bake neutral studio env (for operatorStage) + cache per-arena HDR sci-fi IBL maps.
    this.pm = new T.PMREMGenerator(gl);
    const studio = new RoomEnvironment();
    this.studioEnv = this.pm.fromScene(studio, 0.04).texture;
    studio.dispose();
    this.arenaEnvs = new Map();
    world.environment = overlay.environment = this.studioEnv;
    world.environmentIntensity = 0.52;
    overlay.environmentIntensity = 0.85;

    const sun = (this.sun = new T.DirectionalLight(0xfff1da, 3.15));
    sun.position.set(-26, 31, 14);
    sun.castShadow = true;
    Object.assign(sun.shadow.camera, { left: -49, right: 49, top: 49, bottom: -49, near: 0.1, far: 115 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.normalBias = 0.019;
    sun.shadow.bias = -0.00015;
    sun.shadow.radius = 2.2;
    this.fill = new T.HemisphereLight(0x7ec2ff, 0x263c5a, 0.66);
    this.fill.matrixAutoUpdate = false;
    this.fill.updateMatrix();
    this.rim = new T.DirectionalLight(0x32d4ff, 0.58);
    this.rim.position.set(24, 14, -22);
    this.rim.matrixAutoUpdate = false;
    this.rim.updateMatrix();
    world.add(sun, sun.target, this.fill, this.rim);

    // First-person viewmodel lights synced dynamically to each arena's sci-fi palette.
    this.overlayKey = new T.DirectionalLight(0xfff4e4, 2.15);
    this.overlayKey.position.set(-2, 5, 2);
    this.overlayKey.matrixAutoUpdate = false;
    this.overlayKey.updateMatrix();
    this.overlayRim = new T.DirectionalLight(0x34d8ff, 1.65);
    this.overlayRim.position.set(4, 3, -4);
    this.overlayRim.matrixAutoUpdate = false;
    this.overlayRim.updateMatrix();
    this.overlayFill = new T.HemisphereLight(0xb8dcff, 0x304a6c, 0.92);
    this.overlayFill.matrixAutoUpdate = false;
    this.overlayFill.updateMatrix();
    overlay.add(this.overlayKey, this.overlayRim, this.overlayFill);

    this.bakedMaps = new Map();
    this.bakedMapKey = null;

    // Build weapon rigs lazily on demand + stagger background prewarm 1 per idle slice
    // (or eagerly in chunked slices during the match loading screen!).
    this.weapons = {};
    this._prewarmQueue = [...WEAPON_IDS];
    this._ambientAccum = 1;
    this._frameCounter = 0;
    this.scheduleWeaponPrewarm();
    this.remoteWeapons = new Map();
    this.exitPose = { position: new V(), rotation: new T.Euler() };
    // The growing opening writes depth only, revealing the already rendered
    // world through the lens without a second world pass or frame capture.
    this.aperture = new T.Mesh(new T.CircleGeometry(1, 96), new T.MeshBasicMaterial({ colorWrite: false }));
    this.aperture.position.z = -0.016;
    this.aperture.renderOrder = -100;
    this.aperture.visible = false;
    overlay.add(this.aperture);
    this.units = [];
    this.effects = new Effects(world);
    this.fillFlash = new T.PointLight(0x41ceff, 0, 2.2);
    overlay.add(this.fillFlash);
    // Single shared dynamic world PointLight handles both muzzle flash and grenade detonation
    // (cuts NUM_POINT_LIGHTS by 1 in every PBR world shader with zero visual loss!).
    this.fxLight = new T.PointLight(0x41ceff, 0, 26, 1.7);
    this.worldFlash = this.fxLight;
    this.blastLight = this.fxLight;
    world.add(this.fxLight);
    this.blastFlash = 0;
    this.blastPos = new V();
    // Pooled 3D plasma grenade meshes (zero runtime geometry/material creation!).
    this.grenadeMeshes = Array.from({ length: 6 }, () => {
      const m = createGrenadeMesh();
      world.add(m);
      return m;
    });
    this.coreMesh = createPowerCoreMesh();
    world.add(this.coreMesh);
    this.zoneMesh = createControlZoneMesh();
    world.add(this.zoneMesh);
    this.sonarMesh = createSonarMesh();
    world.add(this.sonarMesh);
    this.shockwave = { active: false, cx: 0.5, cy: 0.5, radius: 0, strength: 0, speed: 1.5 };
    // Adaptive Dynamic Resolution Scaling (DRS) protects 60 FPS under heavy explosions on Retina displays!
    this.drs = 1;
    this.frameAvgMs = 14;
    this.drsCooldown = 0;
    this.lastShotCount = 0;
    this.ejectedShotCount = 0;
    this.chargeTick = 0;
    this.ventTimer = 0;
    this.lastMeleeAttack = -1;
    this.lastMeleeSwung = false;
    this.smokeTimer = 0;
    this.splat = new T.PlaneGeometry(0.48, 0.62);
    this.bodySplat = new T.PlaneGeometry(1.24, 1.24);
    this.shade = makeContact();
    // Single shared InstancedMesh for ALL bots' foot + body contact shadows (1 draw call vs 12–18!).
    this.botShadows = new T.InstancedMesh(new T.PlaneGeometry(1, 1), this.shade, 48);
    this.botShadows.frustumCulled = false;
    this.botShadows.renderOrder = 1;
    this.botShadows.count = 0;
    world.add(this.botShadows);
    this.preset = qualityPreset('low');
    this.lastPostPasses = 0;
    this.postfx = new PostFX(gl, 'off', this.perf);
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }
  resize() {
    const p = this.preset || qualityPreset(this.quality);
    const ratio = innerWidth / innerHeight;
    const basePr = Math.min(
      devicePixelRatio,
      p.dprCap,
      Math.sqrt(p.maxPixels / Math.max(1, innerWidth * innerHeight)),
    );
    const scale = this.postfx?.enabled ? 1 : this.drs || 1;
    this.gl.setPixelRatio(Math.max(0.55, basePr * scale));
    this.gl.setSize(innerWidth, innerHeight);
    for (const cam of [this.camera, this.handCam]) {
      cam.aspect = ratio;
      cam.updateProjectionMatrix();
    }
    this.postfx?.ensureTargets();
    this.drsCooldown = Math.max(this.drsCooldown || 0, 1.5);
  }
  getWeapon(id) {
    return (this.weapons[id] ??= batchWeapon(createViewWeapon(id)));
  }
  prewarmWeapon(id) {
    const template = this.getWeapon(id);
    if (id !== 'hands') {
      const rwCache = (this.remoteWeapons ??= new Map());
      if (!rwCache.has(id)) rwCache.set(id, buildRemoteWeapon(template, id));
    }
    return template;
  }
  prewarmUnits(count = 6) {
    for (let i = 0; i < count; i++) {
      const u = this.unit(i, 'red');
      u.visible = false;
    }
  }
  scheduleWeaponPrewarm() {
    if (typeof window === 'undefined' || !this._prewarmQueue?.length) return;
    const step = () => {
      while (this._prewarmQueue.length) {
        const nextId = this._prewarmQueue.shift();
        if (!this.weapons[nextId]) {
          this.weapons[nextId] = batchWeapon(createViewWeapon(nextId));
          break;
        }
      }
      if (this._prewarmQueue.length) this.scheduleWeaponPrewarm();
    };
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(step, { timeout: 600 });
    } else {
      setTimeout(step, 120);
    }
  }
  applyLightingForPreset(id) {
    const p = this.preset || qualityPreset(this.quality);
    const theme = ARENA_THEMES[id || this.mapId || 'grid'] || ARENA_THEMES.grid;
    const noEnv = p.envMap === 'none';
    if (noEnv) {
      // Ultra Low has no IBL/rim/point lights — lift ambient bounce, ground fill & sun so dark steel stays bright & crisp.
      this.world.environment = this.overlay.environment = null;
      this.fill.intensity = theme.hemiIntensity + 0.72;
      this.fill.groundColor.setHex(theme.hemiGround).lerp(this.fill.color, 0.28);
      this.sun.intensity = theme.sunIntensity * 1.16;
      this.overlayFill.intensity = theme.overlayHemiInt + 0.68;
      this.overlayKey.intensity = theme.overlayKeyInt * 1.12;
    } else {
      const env = this.arenaEnvs.get(id || this.mapId);
      if (env) this.world.environment = this.overlay.environment = env;
      const isBalanced = p.id === 'medium';
      const isHigh = p.id === 'high';
      const isLow = p.id === 'low';
      this.world.environmentIntensity = theme.envIntensity + (isHigh ? 0.14 : isBalanced ? 0.14 : 0);
      this.overlay.environmentIntensity = theme.overlayEnvInt + (isHigh ? 0.1 : isBalanced ? 0.08 : 0);
      this.fill.intensity = theme.hemiIntensity + (isHigh ? 0.22 : isBalanced ? 0.2 : isLow ? 0.08 : 0);
      this.fill.groundColor.setHex(theme.hemiGround);
      this.sun.intensity = theme.sunIntensity * (isHigh ? 1.05 : 1);
      this.overlayFill.intensity = theme.overlayHemiInt + (isHigh ? 0.16 : isBalanced ? 0.14 : 0);
      this.overlayKey.intensity = theme.overlayKeyInt;
    }
    if (p.useRimLight) {
      if (!this.rim.parent) this.world.add(this.rim);
    } else {
      this.rim.removeFromParent();
    }
    if (p.vfxTier >= 2) {
      if (!this.fxLight.parent) this.world.add(this.fxLight);
    } else {
      this.fxLight.removeFromParent();
    }
    const accents = this.map?.group.userData.accentLights;
    if (accents) {
      accents.forEach((l, idx) => {
        if (idx < p.maxPointLights) {
          if (!l.parent) this.map.group.add(l);
        } else {
          l.removeFromParent();
        }
      });
    }
  }
  level(id, quality = 'low', opts = {}) {
    this.clear();
    const nextPreset = qualityPreset(quality);
    const effAnisotropy = Math.min(nextPreset.anisotropy, this.perf?.maxAnisotropy ?? nextPreset.anisotropy);
    const effShadowSize =
      nextPreset.shadowSize > 0
        ? Math.min(nextPreset.shadowSize, this.perf?.shadowCap ?? this.perf?.mobileShadowCap ?? nextPreset.shadowSize)
        : 0;
    const qualityChanged = this.quality !== nextPreset.id;
    const mapKey = `${id}:${nextPreset.mapTexSize}:${nextPreset.mapDetailMaps ? 1 : 0}`;
    const needMapRebuild = mapKey !== this.bakedMapKey;
    const needSkyRebuild = id !== this.mapId || nextPreset.skyW !== this.skyW;

    this.quality = nextPreset.id;
    this.preset = nextPreset;
    this.shadowFrame = 0;
    this.shadowAccum = 1;
    this.shadowDirty = true;
    this._ambientAccum = 1;
    this.lastShadowTx = NaN;
    this.lastShadowTz = NaN;
    this.drs = 1;
    this.frameAvgMs = 16.6;
    this.drsCooldown = 2.5;
    this.postfx?.setRenderScale(1);
    if (qualityChanged) {
      this.effects.tier = nextPreset.vfxTier;
      this.gl.toneMappingExposure =
        nextPreset.id === 'ultralow' ? 1.24 : nextPreset.postfx === 'off' ? 1.12 : 1.08;
      this.gl.shadowMap.enabled = effShadowSize > 0;
      this.gl.shadowMap.autoUpdate = false;
      if (effShadowSize > 0 && this.sun.shadow.mapSize.x !== effShadowSize) {
        this.sun.shadow.mapSize.set(effShadowSize, effShadowSize);
        this.sun.shadow.map?.dispose();
        this.sun.shadow.map = null;
      }
      if (effShadowSize > 0) this.gl.shadowMap.needsUpdate = true;
      this.sun.shadow.radius = nextPreset.shadowRadius;
      const f = nextPreset.shadowFrustum;
      Object.assign(this.sun.shadow.camera, { left: -f, right: f, top: f, bottom: -f });
      this.sun.shadow.camera.updateProjectionMatrix();
      this.postfx?.setMode(nextPreset.postfx);
      this.postfx?.setRenderScale(1);
      setWeaponMaterialQuality(nextPreset.weaponPhysical, nextPreset.mapDetailMaps);
      setGloveMaterialQuality(nextPreset.weaponPhysical, nextPreset.mapDetailMaps);
      for (const u of this.units) {
        if (u) setActorShaderLite(u, nextPreset.botLiteShader);
      }
      this.resize();
    }

    const theme = ARENA_THEMES[id] || ARENA_THEMES.grid;
    const applyMapAnisotropy = (group, aniso) => {
      const touched = new Set();
      group.traverse((o) => {
        const m = o.material;
        if (!m || Array.isArray(m)) return;
        for (const t of [m.map, m.normalMap, m.roughnessMap]) {
          if (t && !touched.has(t) && t.anisotropy !== aniso) {
            touched.add(t);
            t.anisotropy = aniso;
            t.needsUpdate = true;
          }
        }
      });
    };

    if (needMapRebuild) {
      if (this.map) {
        if (this.bakedMapKey && this.bakedMaps.has(this.bakedMapKey)) {
          this.map.group.removeFromParent();
        } else {
          disposeMap(this.map);
        }
      }
      this.mapTexSize = nextPreset.mapTexSize;
      this.mapDetailMaps = nextPreset.mapDetailMaps;
      this.mapAnisotropy = effAnisotropy;
      const cached = this.bakedMaps.get(mapKey);
      if (cached) {
        this.bakedMaps.delete(mapKey);
        this.bakedMaps.set(mapKey, cached);
        this.map = cached.map;
        this.updateStations = cached.updateStations;
        this.mapId = id;
        this.bakedMapKey = mapKey;
        this.world.add(this.map.group);
        applyMapAnisotropy(this.map.group, effAnisotropy);
        this.updateStations(0, []);
      } else {
        this.map = buildMap(this.world, id, {
          texSize: nextPreset.mapTexSize,
          useDetailMaps: nextPreset.mapDetailMaps,
          anisotropy: effAnisotropy,
        });
        this.mapId = id;
        this.bakedMapKey = mapKey;
        batchMap(this.map.group);
        this.updateStations = installStations(this.map, nextPreset.mapTexSize);
        this.updateStations(0, []);
        freezeStaticGroup(this.map.group);
        if (this.bakedMaps.size >= 2) {
          const oldestKey = this.bakedMaps.keys().next().value;
          const oldest = this.bakedMaps.get(oldestKey);
          this.bakedMaps.delete(oldestKey);
          if (oldest && oldest.map !== this.map) disposeMap(oldest.map);
        }
        this.bakedMaps.set(mapKey, { map: this.map, updateStations: this.updateStations });
      }
    } else if (this.map && effAnisotropy !== this.mapAnisotropy) {
      this.mapAnisotropy = effAnisotropy;
      applyMapAnisotropy(this.map.group, effAnisotropy);
    }

    if (needSkyRebuild) {
      if (this.sky) {
        const corona = this.sky.userData.corona;
        if (corona) {
          if (corona.material.map && !corona.material.map.userData?.shared) corona.material.map.dispose();
          corona.material.dispose();
        }
        this.sky.removeFromParent();
        this.sky.geometry.dispose();
        if (this.sky.material.map && !this.sky.material.map.userData?.shared) this.sky.material.map.dispose();
        this.sky.material.dispose();
      }
      this.skyW = nextPreset.skyW;
      this.sky = sky(id, theme.sunPos, nextPreset.skyW, nextPreset.skyH);
      this.world.add(this.sky);
    }

    if (nextPreset.envMap !== 'none' && !this.arenaEnvs.has(id)) {
      if (this.arenaEnvs.size >= 2) {
        const oldestKey = this.arenaEnvs.keys().next().value;
        this.arenaEnvs.get(oldestKey)?.dispose();
        this.arenaEnvs.delete(oldestKey);
      }
      this.arenaEnvs.set(id, buildArenaEnv(this.pm, id));
    }

    this.world.fog.color.setHex(theme.fogColor);
    this.world.fog.density = theme.fogDensity;
    this.sun.color.setHex(theme.sunColor);
    this.sun.intensity = theme.sunIntensity;
    this.sun.position.set(...theme.sunPos);
    this.fill.color.setHex(theme.hemiSky);
    this.fill.groundColor.setHex(theme.hemiGround);
    this.rim.color.setHex(theme.rimColor);
    this.rim.intensity = theme.rimIntensity;
    this.rim.position.set(...theme.rimPos);
    this.rim.updateMatrix();

    this.overlayKey.color.setHex(theme.overlayKey);
    this.overlayKey.intensity = theme.overlayKeyInt;
    this.overlayRim.color.setHex(theme.overlayRim);
    this.overlayRim.intensity = theme.overlayRimInt;
    this.overlayFill.color.setHex(theme.overlaySky);
    this.overlayFill.groundColor.setHex(theme.overlayGround);

    this.applyLightingForPreset(id);
    setArenaLighting(id);
    this.postfx?.setGrade(id);
    const u = this.map?.group.userData;
    if (u?.atmosphere) u.atmosphere.visible = nextPreset.atmosphere;
    if (u?.drones) for (const d of u.drones) d.mesh.visible = nextPreset.drones;
    if ((needMapRebuild || qualityChanged) && !opts.deferShaderWarm) this.warmShaders();
    return this.map;
  }
  warmShaders(loadoutId = null, warmUpload = false) {
    if (!this.gl?.compile) return;
    try {
      const bot = this.unit(0, 'red');
      const prevLite = !!bot.userData.shaderLite;
      const prev = [
        [bot, bot.visible],
        [this.grenadeMeshes[0], this.grenadeMeshes[0].visible],
        [this.sonarMesh, this.sonarMesh.visible],
        [this.coreMesh, this.coreMesh.visible],
        [this.zoneMesh, this.zoneMesh.visible],
        [this.effects.mesh, this.effects.mesh.visible],
      ];
      if (this.held?.userData.flash) prev.push([this.held.userData.flash, this.held.userData.flash.visible]);
      for (const [obj] of prev) obj.visible = true;
      // Pre-compile both active shader variant and armor-lite distance-LOD variant so mid-match
      // transitions never stall ANGLE/Vulkan pipelines on Android.
      this.gl.compile(this.world, this.camera);
      if (!this.preset?.botLiteShader) {
        setActorShaderLite(bot, true);
        this.gl.compile(this.world, this.camera);
        setActorShaderLite(bot, prevLite);
      }
      // Pre-compile unique first-person weapon shader variants (scope lens, railgun coils, muzzle flash)
      // while loading so mid-match swaps never trigger WebGL shader compilation stalls.
      const prevHeld = this.held;
      const warmWeapons = loadoutId
        ? [...new Set([loadoutId, 'railgun', 'sniper', 'shotgun', 'knife'])]
        : null;
      if (warmWeapons) {
        for (const wid of warmWeapons) {
          const rig = this.weapons[wid];
          if (!rig) continue;
          const wasIn = rig.parent === this.overlay;
          const flash = rig.userData.flash;
          const prevFlashVis = flash?.visible;
          if (!wasIn) this.overlay.add(rig);
          if (flash) flash.visible = true;
          this.gl.compile(this.overlay, this.handCam);
          if (flash) flash.visible = prevFlashVis;
          if (!wasIn) rig.removeFromParent();
        }
        if (prevHeld && prevHeld.parent !== this.overlay) this.overlay.add(prevHeld);
      } else {
        this.gl.compile(this.overlay, this.handCam);
      }
      for (const [obj, vis] of prev) obj.visible = vis;
      if (this.postfx?.enabled) {
        const prevTargets = this.gl.getRenderTarget();
        this.postfx.warm();
        this.gl.setRenderTarget(prevTargets);
      }
      if (warmUpload) {
        // Trigger one warm world + shadow pass while covered by the loading screen
        // so all PBR textures, env maps, and shadow buffers finish GPU upload before frame 1.
        if (this.gl.shadowMap.enabled) this.gl.shadowMap.needsUpdate = true;
        this.gl.clear();
        this.gl.render(this.world, this.camera);
      }
    } catch {}
  }
  clear() {
    for (const u of this.units) if (u) u.visible = false;
    for (const m of this.grenadeMeshes) m.visible = false;
    this.coreMesh.visible = false;
    this.zoneMesh.visible = false;
    this.sonarMesh.visible = false;
    this.shockwave.active = false;
    this.postfx?.setShockwave(0.5, 0.5, 0, 0);
    this.blastFlash = 0;
    this.fxLight.intensity = 0;
    this.effects.clear();
  }
  pulseShockwave(worldPos, strength = 0.85, speed = 1.65) {
    if (!this.postfx?.supported) return;
    if (worldPos) {
      _w6.copy(worldPos).project(this.camera);
      if (_w6.z > 1) return;
      this.shockwave.cx = clamp(_w6.x * 0.5 + 0.5, 0.05, 0.95);
      this.shockwave.cy = clamp(_w6.y * 0.5 + 0.5, 0.05, 0.95);
    } else {
      this.shockwave.cx = 0.5;
      this.shockwave.cy = 0.5;
    }
    this.shockwave.radius = 0.02;
    this.shockwave.strength = strength;
    this.shockwave.speed = speed;
    this.shockwave.active = true;
  }
  explode(pos) {
    this.effects.explosion(pos);
    this.blastPos.copy(pos);
    this.blastPos.y += 0.45;
    this.blastFlash = 1;
    this.pulseShockwave(pos, 1.0, 1.85);
  }
  unit(index, team) {
    let model = this.units[index];
    if (model?.userData.team !== team) {
      model?.removeFromParent();
      model = batchActor(createCharacter(team));
      attachActorLOD(model, team, createCharacter);
      skinActor(model);
      model.userData.scan = {
        value: team === 'blue' ? new T.Vector4(0.03, 0.7, 1, 100) : new T.Vector4(1, 0.025, 0.09, 100),
      };
      model.userData.hitOrigin = { value: new T.Vector4(0, 0, 0, 1) };
      model.userData.hitTint = { value: new T.Vector4(0, 0, 0, 0) };
      scanMaterials(model, model.userData.scan, true, model.userData.hitOrigin, model.userData.hitTint);
      setActorShaderLite(model, this.preset?.botLiteShader ?? false);
      model.userData.shadows = [];
      model.traverse((m) => {
        if (m.castShadow) model.userData.shadows.push(m);
      });
      this.world.add(model);
      this.units[index] = model;
    }
    return model;
  }
  equip(id, transition = false) {
    if (transition && this.held) {
      this.pending = id;
      this.exitPose.position.copy(this.held.position);
      this.exitPose.rotation.copy(this.held.rotation);
      this.exitPose.hidden = this.handsHidden;
      return;
    }
    this.pending = null;
    if (this.held?.userData.id === id) return;
    this.held?.removeFromParent();
    this.held = this.getWeapon(id);
    this.overlay.add(this.held);
  }
  poseEquipment(animation, hideHands) {
    if (this.pending && !(animation.stow < 1)) this.equip(this.pending);
    this.handsHidden = hideHands || (this.pending && this.exitPose.hidden);
    if (this.handsHidden) return;
    if (this.pending) {
      lowerPose(this.held, this.exitPose, animation.stow);
    } else {
      animateViewWeapon(this.held, animation);
    }
    this.aperture.visible = animation.scope > 0;
    if (this.aperture.visible) {
      const diameter = 0.68 * animation.scope;
      this.aperture.scale.setScalar(
        -this.aperture.position.z * diameter * Math.tan((this.handCam.fov * Math.PI) / 360),
      );
    }
  }
  remoteLoadout(model, id) {
    const rig = model.userData;
    if (rig.equipped === id) return;
    rig.equipped = id;
    rig.prop?.item.removeFromParent();
    rig.prop = null;
    // Bots have no loadout id and keep the compact training model.
    rig.gun.visible = !id;
    if (!id || id === 'hands') return;

    // Reuse ultra-lean cached 3rd-person weapon (2-3 draw calls vs 32-45!), keeping reload cell independent.
    const cache = (rig.props ??= new Map());
    if (!cache.has(id)) {
      const template = this.getWeapon(id);
      const rwCache = (this.remoteWeapons ??= new Map());
      if (!rwCache.has(id)) rwCache.set(id, buildRemoteWeapon(template, id));
      const shared = rwCache.get(id);
      const item = shared.item.clone();
      let cell = null;
      if (shared.cellTemplate) {
        cell = shared.cellTemplate.clone();
        cell.position.copy(shared.origin);
        item.add(cell);
      }
      if (rig.scan) scanMaterials(item, rig.scan, false);
      cache.set(id, {
        item,
        grips: shared.grips,
        cell,
        origin: shared.origin,
      });
    }
    rig.prop = cache.get(id);
    const parent = id === 'knife' ? rig.hands[1] : rig.carry;
    parent.add(rig.prop.item);
  }
  trail(a, b, blue, weapon, local = false) {
    this.effects.trail(a, b, blue, weapon, local);
  }
  impact(pos, team = null, head = false) {
    const normal = team
      ? _w6.copy(this.camera.position).sub(pos).normalize()
      : surfaceNormal(pos, this.map.colliders);
    if (normal) this.effects.impact(pos, normal, team, head);
  }
  look(eye, yaw, pitch, fov, roll = 0) {
    const c = this.camera;
    c.position.copy(eye);
    c.rotation.set(pitch, yaw, roll, 'YXZ');
    if (Math.abs(fov - c.fov) > 0.01) {
      c.fov = fov;
      c.updateProjectionMatrix();
    }
  }
  render(dt, actors, time, animation, hideHands, grenades = null, worldFx = null) {
    const preset = this.preset || qualityPreset(this.quality);
    // Proactive fast-reacting DRS keeps PostFX locked inside 55–60 FPS before drops become visible.
    if (dt > 0.002 && dt < 0.095) {
      const frameMs = dt * 1000;
      this.frameAvgMs += (frameMs - this.frameAvgMs) * 0.12;
      if (this.postfx?.enabled) {
        const targetMs = this.targetFrameMs || 16.67;
        this.drsCooldown = Math.max(0, this.drsCooldown - dt);
        const spike = frameMs > targetMs * 1.45;
        if (this.drsCooldown <= 0 || spike) {
          const nextDrs =
            spike || this.frameAvgMs > targetMs * 0.92
              ? Math.max(preset.drsMin, this.drs - (spike ? 0.08 : 0.06))
              : this.frameAvgMs < targetMs * 0.72 && this.drs < 1
                ? Math.min(1, this.drs + 0.04)
                : this.drs;
          if (Math.abs(nextDrs - this.drs) > 0.02) {
            this.drs = nextDrs;
            this.postfx.setRenderScale(this.drs);
            this.drsCooldown = nextDrs < this.drs || spike ? 0.35 : 1.2;
          }
        }
      }
    }
    // 4-texel-snapped sun shadow frustum paced at 20 Hz (High) / 15 Hz (Balanced) — cuts shadow passes by 67–75%!
    this._frameCounter = (this._frameCounter + 1) | 0;
    const activeShadowSize = this.gl.shadowMap.enabled ? this.sun.shadow.mapSize.x : 0;
    if (activeShadowSize > 0) {
      const theme = ARENA_THEMES[this.mapId] || ARENA_THEMES.grid;
      const texel = (preset.shadowFrustum * 2) / activeShadowSize;
      const snapStep = texel * 4;
      const tx = Math.round(this.camera.position.x / snapStep) * snapStep;
      const tz = Math.round(this.camera.position.z / snapStep) * snapStep;
      const moved = tx !== this.lastShadowTx || tz !== this.lastShadowTz;
      let bigJump = false;
      if (moved) {
        bigJump =
          Number.isNaN(this.lastShadowTx) ||
          Math.hypot(tx - this.lastShadowTx, tz - this.lastShadowTz) > 4;
        this.lastShadowTx = tx;
        this.lastShadowTz = tz;
        this.sun.target.position.set(tx, 0, tz);
        _w6.set(...theme.sunPos).normalize().multiplyScalar(52);
        this.sun.position.set(tx + _w6.x, _w6.y, tz + _w6.z);
        this.sun.target.updateMatrixWorld();
        this.shadowDirty = true;
      }
      this.shadowAccum = (this.shadowAccum || 0) + dt;
      const minInterval = preset.shadowUpdateRate >= 3 ? 1 / 15 : 1 / 20;
      const hasActor = actors.length > 0;
      if (bigJump || (this.shadowAccum >= minInterval && (this.shadowDirty || hasActor))) {
        this.shadowAccum = 0;
        this.shadowDirty = false;
        this.gl.shadowMap.needsUpdate = true;
      }
    }
    this.sound?.listen?.(this.camera, this.map, this.mapId);
    for (const u of this.units) if (u) u.visible = false;
    let shadowCount = 0;
    const maxShadowDistSq = preset.botShadowDist * preset.botShadowDist;
    const lodDist = preset.botLodDist;
    _camFwd.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    actors.forEach((a, i) => {
      const age = a.health ? 0 : time - a.disabledAt;
      if (!a.health && (a.disabledAt == null || age >= FADE_TIME)) return;
      const model = this.unit(i, a.team);
      this.remoteLoadout(model, a.weapon);
      model.visible = true;
      model.position.copy(a.pos);
      model.rotation.y = a.yaw;
      model.scale.setScalar(a.scale || 1);
      const dxC = a.pos.x - this.camera.position.x;
      const dyC = a.pos.y - this.camera.position.y;
      const dzC = a.pos.z - this.camera.position.z;
      const distSq = dxC * dxC + dyC * dyC + dzC * dzC;
      // Distance-based LOD0/LOD1 with 2m hysteresis to prevent popping.
      if (lodDist <= 0) {
        setActorLOD(model, true);
      } else {
        const curLow = !!model.userData.usingLod1;
        const thresh = curLow ? lodDist - 2 : lodDist + 2;
        setActorLOD(model, distSq > thresh * thresh);
      }
      // On High, switch bots beyond 9m (where triplanar micro-grain is sub-pixel) to lite shader with 2m hysteresis.
      if (!preset.botLiteShader) {
        const curLite = !!model.userData.shaderLite;
        const sThresh = curLite ? 7 : 9;
        setActorShaderLite(model, distSq > sThresh * sThresh);
      }
      // Stagger full 4-limb analytical 2-bone IK to 30 Hz for far (>=18m) or behind-camera bots.
      const fwdDot = dxC * _camFwd.x + dyC * _camFwd.y + dzC * _camFwd.z;
      const nearFront = distSq < 18 * 18 && fwdDot > -1.2;
      const mustStepIk = !a._ikReady || !a.health || a._ikLife !== a.life;
      let step = 0;
      if (nearFront || mustStepIk) {
        const stepDt = (a._ikDt || 0) + dt;
        a._ikDt = 0;
        a._ikReady = true;
        a._ikLife = a.life;
        step = animateCharacter(model, a, stepDt, a.airborne ? null : supportingRamp(this.map, a.pos));
      } else {
        a._ikDt = (a._ikDt || 0) + dt;
        if (((this._frameCounter + i) & 1) === 0) {
          const stepDt = a._ikDt;
          a._ikDt = 0;
          step = animateCharacter(model, a, stepDt, a.airborne ? null : supportingRamp(this.map, a.pos));
        }
      }
      this.effects.dissolve(model, a, age, dt);
      const { feet, shadows } = model.userData;
      const castBotShadow = preset.shadowSize > 0 && age < 0.38 && distSq < maxShadowDistSq;
      if (shadows.length) {
        for (const part of shadows) {
          part.castShadow = castBotShadow && (!preset.botCoreShadowsOnly || !!part.userData.coreShadow);
        }
      }
      // Shared 1-draw-call InstancedMesh contact shadows for all bots.
      if (!a.airborne && shadowCount + 3 <= 48) {
        const cy = Math.cos(a.yaw),
          sy = Math.sin(a.yaw);
        const sc = a.scale || 1;
        if (age < 0.55) {
          const c0 = model.userData.stride.feet[0],
            c1 = model.userData.stride.feet[1];
          _shadowDummy.position.set(a.pos.x, a.pos.y + Math.min(c0.contactY, c1.contactY) + 0.018, a.pos.z);
          _shadowDummy.rotation.set((c0.tiltX + c1.tiltX) * 0.5, a.yaw, (c0.tiltZ + c1.tiltZ) * 0.5, 'YXZ');
          _shadowDummy.rotateX(-Math.PI / 2);
          _shadowDummy.scale.set(1.24 * sc, 1.24 * sc, 1);
          _shadowDummy.updateMatrix();
          this.botShadows.setMatrixAt(shadowCount++, _shadowDummy.matrix);
        }
        if (age < 0.69) {
          for (let j = 0; j < 2; j++) {
            const foot = feet[j];
            const contact = model.userData.stride.feet[j];
            const fx = foot.position.x * sc,
              fz = foot.position.z * sc;
            _shadowDummy.position.set(
              a.pos.x + fx * cy + fz * sy,
              a.pos.y + contact.contactY + 0.014,
              a.pos.z - fx * sy + fz * cy,
            );
            _shadowDummy.rotation.set(contact.tiltX, a.yaw + foot.rotation.y, contact.tiltZ, 'YXZ');
            _shadowDummy.rotateX(-Math.PI / 2);
            const fs = Math.max(0.15, 1.26 - 2.75 * (foot.position.y - contact.contactY)) * sc;
            _shadowDummy.scale.set(0.48 * fs, 0.62 * fs, 1);
            _shadowDummy.updateMatrix();
            this.botShadows.setMatrixAt(shadowCount++, _shadowDummy.matrix);
          }
        }
      }
      if (step && a.health && this.sound?.botStep) {
        const stride = model.userData.stride;
        const foot = stride.feet[step < 0 ? 0 : 1];
        this.stepPoint.set(foot.x, a.pos.y + foot.contactY + 0.32, foot.z);
        this.sound.botStep(a, this.stepPoint, Math.hypot(stride.vx, stride.vz), step);
      }
      // Visible crimson enemy targeting laser beam (zero allocations!).
      const laserPower = a.laser ?? (a.weapon === 'sniper' && a.aim > 0.25 ? a.aim : 0);
      if (a.health && a.team === 'red' && laserPower > 0.06 && this.map?.colliders) {
        const cy = Math.cos(a.yaw),
          sy = Math.sin(a.yaw),
          cp = Math.cos(a.pitch || 0),
          sp = Math.sin(a.pitch || 0);
        _w0.set(-sy * cp, sp, -cy * cp).normalize();
        _w1.copy(a.pos).addScaledVector(_w0, 0.78);
        _w1.x -= _w0.z * 0.09;
        _w1.z += _w0.x * 0.09;
        _w1.y += 1.42 - 0.405 * (a.duck || 0) + sp * 0.44;
        const maxRange = a.weapon === 'sniper' ? 75 : 46;
        const yawDiff = Math.abs((a.yaw || 0) - (a._laserYaw ?? 99));
        const pitchDiff = Math.abs((a.pitch || 0) - (a._laserPitch ?? 99));
        const posDiff = Math.abs(a.pos.x - (a._laserX ?? 999)) + Math.abs(a.pos.z - (a._laserZ ?? 999));
        let wall = a._laserWall;
        if (
          wall == null ||
          a._laserMap !== this.mapId ||
          time - (a._laserTime ?? -1) >= 0.05 ||
          time < (a._laserTime ?? 0) ||
          yawDiff > 0.015 ||
          pitchDiff > 0.015 ||
          posDiff > 0.08
        ) {
          wall = wallDistance(this.map.colliders, _w1, _w0, maxRange);
          a._laserWall = wall;
          a._laserTime = time;
          a._laserYaw = a.yaw || 0;
          a._laserPitch = a.pitch || 0;
          a._laserX = a.pos.x;
          a._laserZ = a.pos.z;
          a._laserMap = this.mapId;
        }
        _w3.subVectors(this.camera.position, _w1);
        const camDistSq = _w3.lengthSq();
        const proj = _w3.dot(_w0);
        const perp = Math.sqrt(Math.max(0, camDistSq - proj * proj));
        // Skip only when the laser ray directly hits the camera lens.
        if (!(proj > 0.2 && proj < wall + 0.25 && perp < 0.13)) {
          _w2.copy(_w1).addScaledVector(_w0, Math.max(0.2, wall - 0.04));
          const hitsPlayer = proj > 0.2 && proj < wall + 0.25 && perp < 0.68;
          const showDot =
            !hitsPlayer && wall < maxRange - 0.08 && _w2.distanceToSquared(this.camera.position) >= 1.44;
          this.effects.laser(_w1, _w2, laserPower, showDot);
        }
      }
    });
    this.botShadows.count = shadowCount;
    if (shadowCount > 0) this.botShadows.instanceMatrix.needsUpdate = true;

    // Update pooled 3D plasma grenades + flight trails & detonation light decay!
    for (let i = 0; i < this.grenadeMeshes.length; i++) {
      const m = this.grenadeMeshes[i];
      const g = grenades?.[i];
      if (!g) {
        m.visible = false;
        continue;
      }
      m.visible = true;
      m.position.copy(g.pos);
      m.rotation.set(time * 9.5 + i, time * 13.0, time * 6.2);
      const hot = g.fuse < 0.55;
      const blink = hot ? 0.5 + 0.5 * Math.sin(time * 42) : 0.75 + 0.25 * Math.sin(time * 14);
      m.userData.ringMat.color.setHex(hot && blink > 0.5 ? 0xff2848 : 0x3ceeff).multiplyScalar(2.4 + blink);
      if (dt > 0 && g.vel.lengthSq() > 0.5) this.effects.grenadeTrail(g.pos, hot);
    }
    if (this.blastFlash > 0) {
      this.blastFlash = Math.max(0, this.blastFlash - dt * 2.6);
    }

    // Contested OVERCHARGE CORE 3D world beacon.
    const coreState = worldFx?.powerCore;
    if (coreState?.active && coreState.pos) {
      this.coreMesh.visible = true;
      this.coreMesh.position.set(coreState.pos.x, coreState.pos.y + 1.05 + Math.sin(time * 2.8) * 0.16, coreState.pos.z);
      const { gem, r1, r2 } = this.coreMesh.userData;
      gem.rotation.set(time * 1.4, time * 2.2, 0);
      r1.rotation.set(time * 1.8, time * 1.1, 0);
      r2.rotation.set(Math.PI / 2 + Math.sin(time * 1.5) * 0.4, -time * 2.1, 0);
    } else this.coreMesh.visible = false;

    // CONTROL Mode 3D 90-degree Orthogonal Holo-Cage.
    const ctrl = worldFx?.control;
    if (ctrl?.zone) {
      this.zoneMesh.visible = true;
      this.zoneMesh.position.set(ctrl.zone.x, ctrl.zone.y, ctrl.zone.z);
      const hex =
        ctrl.state === 'blue' ? 0x34e8ff : ctrl.state === 'red' ? 0xff3654 : ctrl.state === 'contested' ? 0xffb832 : 0xccf4ff;
      const { wallMat, pylonMat, floorMat } = this.zoneMesh.userData;
      wallMat.uniforms.uColor.value.setHex(hex);
      wallMat.uniforms.uTime.value = time;
      wallMat.uniforms.uAlert.value = ctrl.timer < 5 || ctrl.state === 'contested' ? 1 : 0;
      pylonMat.color.setHex(hex).multiplyScalar(1.9);
      floorMat.color.setHex(hex);
    } else this.zoneMesh.visible = false;

    // Expanding 3D Recon Sonar Fresnel Scan Dome.
    const sonar = worldFx?.sonar;
    if (sonar?.active) {
      this.sonarMesh.visible = true;
      this.sonarMesh.position.copy(sonar.origin);
      const u = clamp(sonar.age / 1.35, 0, 1);
      const rad = 0.5 + u * (sonar.maxRadius || 42);
      this.sonarMesh.scale.setScalar(rad);
      this.sonarMesh.userData.mat.uniforms.uAlpha.value = (1 - u) ** 1.3;
      this.sonarMesh.userData.mat.uniforms.uTime.value = time;
    } else this.sonarMesh.visible = false;

    // Advance optical shockwave ring (zero extra render passes, bypassed if reducedMotion!).
    if (this.shockwave.active && !worldFx?.reduced) {
      this.shockwave.radius += dt * this.shockwave.speed;
      this.shockwave.strength = Math.max(0, this.shockwave.strength - dt * 1.9);
      if (this.shockwave.strength <= 0.002 || this.shockwave.radius > 1.2) {
        this.shockwave.active = false;
        this.postfx?.setShockwave(0.5, 0.5, 0, 0);
      } else {
        this.postfx?.setShockwave(this.shockwave.cx, this.shockwave.cy, this.shockwave.radius, this.shockwave.strength);
      }
    } else {
      this.postfx?.setShockwave(0.5, 0.5, 0, 0);
    }

    this.poseEquipment(animation, hideHands);
    this.fillFlash.intensity = 0;
    this.fxLight.intensity = 0;
    let shotPulse = 0;
    if (!this.handsHidden && this.held) {
      const { flash, id } = this.held.userData;
      const shotAge = animation.shotAge ?? Infinity;
      const shotCount = animation.shotCount ?? 0;
      const chg = animation.charge || 0;
      const maxSmoke = id === 'shotgun' ? 1.35 : 1.1;
      const rgVenting =
        id === 'railgun' &&
        ((shotAge >= 0.08 && shotAge < 1.35) ||
          (animation.reload >= 0.12 && animation.reload <= 0.78));
      const hasFreshLocal = this.effects.live.some((f) => f.local && f.age <= 0);
      const needHeldMatrix =
        shotCount !== this.lastShotCount ||
        (chg > 0.04 && (id === 'railgun' || id === 'shotgun')) ||
        (id === 'shotgun' && shotAge >= 0.24 && shotAge < 0.45 && this.ejectedShotCount !== shotCount) ||
        rgVenting ||
        (shotAge < maxSmoke && !!this.held.userData.magazine) ||
        hasFreshLocal;
      if (needHeldMatrix) this.held.updateMatrixWorld(true);
      const heavyGun =
        id === 'sniper' || id === 'railgun'
          ? 1.48
          : id === 'shotgun'
            ? 1.38
            : id === 'marksman'
              ? 1.18
              : id === 'rifle'
                ? 0.92
                : 0.78;
      const flashColor =
        id === 'marksman' || id === 'shotgun'
          ? 0xffa430
          : id === 'sniper'
            ? 0xba84ff
            : id === 'railgun'
              ? 0x3ef8c6
              : 0x3ceeff;

      const scale =
        Math.tan((this.camera.fov * Math.PI) / 360) / Math.tan((this.handCam.fov * Math.PI) / 360);
      const worldMuzzle = (out) => {
        flash.getWorldPosition(out);
        out.x *= scale;
        out.y *= scale;
        return out.applyQuaternion(this.camera.quaternion).add(this.camera.position);
      };

      if (shotCount !== this.lastShotCount) {
        if (shotCount > this.lastShotCount && shotAge < 0.12 && this.held.userData.magazine) {
          worldMuzzle(_w0);
          _w1.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
          _w2.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
          _w3.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
          this.effects.muzzleBlast(_w0, _w1, _w2, _w3, id, true);
        }
        this.lastShotCount = shotCount;
      }

      // Live charge illumination + inward suction streaks while charging RG-7 or choking SG-9!
      if (chg > 0.04 && (id === 'railgun' || id === 'shotgun')) {
        flash.getWorldPosition(this.fillFlash.position);
        this.fillFlash.intensity = Math.max(this.fillFlash.intensity, (id === 'railgun' ? 2.6 : 1.05) * chg);
        this.fillFlash.color.setHex(id === 'railgun' ? (chg > 0.9 ? 0xd9ff2e : 0x3ef8c6) : 0xffa430);
        if (id === 'railgun') {
          this.chargeTick = (this.chargeTick || 0) + dt;
          if (this.chargeTick >= 0.045) {
            this.chargeTick = 0;
            worldMuzzle(_w0);
            _w1.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
            _w2.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
            _w3.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
            this.effects.railChargeTick(_w0, _w1, _w2, _w3, chg);
          }
        }
      } else this.chargeTick = 0;

      // Sync spinning crimson-and-brass 12ga shell ejection with SG-9 bolt open on pump rack!
      if (id === 'shotgun' && shotAge >= 0.24 && shotAge < 0.45 && this.ejectedShotCount !== shotCount) {
        this.ejectedShotCount = shotCount;
        worldMuzzle(_w0);
        _w1.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
        _w2.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
        _w3.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
        this.effects.ejectShotgunShell(_w0, _w1, _w2, _w3);
      }

      // Twin pressurized cryo-steam vent purge jets blasting out of RG-7 side cowls post-shot & on reload!
      if (rgVenting) {
        this.ventTimer = (this.ventTimer || 0) + dt;
        const interval = animation.reload >= 0.12 ? 0.085 : 0.055 + shotAge * 0.06;
        if (this.ventTimer >= interval) {
          this.ventTimer = 0;
          worldMuzzle(_w0);
          _w1.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
          _w2.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
          _w3.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
          const str = animation.reload >= 0.12 ? 0.85 : Math.max(0.18, 1 - shotAge / 1.35);
          this.effects.railVentPurge(_w0, _w1, _w2, _w3, str);
        }
      } else this.ventTimer = 0;

      if (shotAge < 0.125 && this.held.userData.magazine) {
        const decay = Math.pow(1 - shotAge / 0.125, 1.4);
        flash.getWorldPosition(this.fillFlash.position);
        this.fillFlash.intensity = Math.max(this.fillFlash.intensity, 2.05 * heavyGun * decay);
        this.fillFlash.color.setHex(flashColor);

        if (this.blastFlash <= 0.15) {
          worldMuzzle(this.fxLight.position);
          this.fxLight.intensity = 9.2 * heavyGun * decay;
          this.fxLight.distance = 15;
          this.fxLight.decay = 1.8;
          this.fxLight.color.setHex(flashColor);
        }
        shotPulse = Math.pow(1 - shotAge / 0.125, 1.8) * heavyGun;
      }

      if (shotAge > 0.055 && shotAge < maxSmoke && this.held.userData.magazine) {
        this.smokeTimer += dt;
        const interval = 0.11 + shotAge * 0.08;
        if (this.smokeTimer >= interval) {
          this.smokeTimer = 0;
          worldMuzzle(_w0);
          _w1.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
          _w2.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
          _w3.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
          this.effects.smokeWisp(_w0, _w3, _w2, id, 1 - shotAge / maxSmoke);
          // Second curling smoke wisp drifting out of SG-9's open right breech!
          if (id === 'shotgun' && shotAge > 0.25 && shotAge < 1.15) {
            _w0.addScaledVector(_w1, -0.48).addScaledVector(_w2, 0.04);
            this.effects.smokeWisp(_w0, _w3, _w2, id, 0.72 * (1 - shotAge / 1.15));
          }
        }
      } else if (shotAge >= maxSmoke) {
        this.smokeTimer = 0;
      }

      const melee = animation.melee || 0;
      const atk = animation.attack ?? -1;
      if (melee <= 0.05 || atk !== this.lastMeleeAttack) {
        this.lastMeleeSwung = false;
        this.lastMeleeAttack = atk;
      }
      if (!this.lastMeleeSwung && melee >= 0.28 && (id === 'knife' || id === 'hands')) {
        this.lastMeleeSwung = true;
        _w1.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
        _w2.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
        _w3.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
        _w0.copy(this.camera.position).addScaledVector(_w1, 0.72);
        this.effects.meleeBurst(_w0, _w1, _w2, _w3, id === 'knife', atk);
      }

      for (const f of this.effects.live) {
        if (!f.local || f.age > 0) continue;
        flash.getWorldPosition(f.pos);
        f.pos.x *= scale;
        f.pos.y *= scale;
        f.pos.applyQuaternion(this.camera.quaternion).add(this.camera.position);
      }
    }
    if (this.blastFlash > 0.15 || (this.blastFlash > 0 && this.fxLight.intensity <= 0)) {
      this.fxLight.position.copy(this.blastPos);
      this.fxLight.color.setHex(0x4cf0ff);
      this.fxLight.distance = 26;
      this.fxLight.decay = 1.6;
      this.fxLight.intensity = 28 * this.blastFlash * this.blastFlash;
    }
    this.postfx?.setShotPulse((animation?.scope ?? 0) > 0.5 ? 0 : shotPulse + this.blastFlash * 0.85);
    const hp = animation?.health ?? 100;
    const lowHealth = hp > 0 && hp < 38 ? clamp((38 - hp) / 30, 0, 1) : 0;
    const speedLines = (animation?.scope ?? 0) > 0.3 ? 0 : (animation?.speedFx ?? 0);
    this.postfx?.setCombatFX(time, lowHealth, speedLines);
    this.effects.draw(this.camera, dt);
    const u = this.map?.group.userData;
    if (u) {
      if (u.rotor) u.rotor.rotation.z = time * 0.17;
      if (u.rotor2) u.rotor2.rotation.z = -time * 0.29;
      if (u.orbitalRing) u.orbitalRing.rotation.y = time * 0.085;
      if (u.reactorCore) u.reactorCore.uniforms.uTime.value = time;
      if (u.atmosphere) {
        u.atmosphere.visible = preset.atmosphere;
        if (u.atmosphere.visible) u.atmosphere.material.uniforms.uTime.value = time;
      }
      this._ambientAccum = (this._ambientAccum || 0) + dt;
      if (this._ambientAccum >= 1 / 30) {
        this._ambientAccum = 0;
        if (u.pulseLights) {
          for (const p of u.pulseLights) {
            if (p.light.parent) p.light.intensity = p.base + Math.sin(time * p.freq) * p.amp;
          }
        }
        if (u.drones && preset.drones) {
          for (const d of u.drones) {
            const ang = d.phase + time * d.speed * d.dir;
            const x = Math.cos(ang) * d.radius;
            const z = Math.sin(ang) * d.radius * 1.15;
            const y = d.height + Math.sin(time * 0.6 + d.phase) * 1.6;
            d.mesh.position.set(x, y, z);
            d.mesh.rotation.y = Math.atan2(-Math.sin(ang) * d.dir, Math.cos(ang) * 1.15 * d.dir) + Math.PI;
            d.mesh.rotation.z = 0.14 * d.dir;
          }
        }
      }
      if (u.hoist) {
        u.hoist.position.x = Math.sin(time * 0.2) * 8.5;
      }
    }

    const gl = this.gl;
    const usePost = this.postfx?.begin();
    if (!usePost) gl.clear();
    gl.render(this.world, this.camera);
    let calls = gl.info.render.calls;
    let tris = gl.info.render.triangles;
    if (!this.handsHidden) {
      gl.clearDepth();
      gl.render(this.overlay, this.handCam);
      calls += gl.info.render.calls;
      tris += gl.info.render.triangles;
    }
    this.lastRenderCalls = calls;
    this.lastRenderTriangles = tris;
    if (usePost) {
      this.postfx.end();
      this.lastPostPasses = this.postfx.lastPassCount;
    } else {
      this.lastPostPasses = 0;
    }
  }
}
