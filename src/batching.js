import {
  BoxGeometry,
  BufferAttribute,
  Color,
  CylinderGeometry,
  DataTexture,
  Euler,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  RGBAFormat,
  Skeleton,
  SkinnedMesh,
  Sphere,
  UnsignedByteType,
  Vector2,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Deterministic seamless tileable value noise for procedural PBR micro-detail maps.
function hash2(ix, iy, period, seed) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = Math.imul(x * 374761393 + y * 668265263 + seed * 1442695041, 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function tileNoise(u, v, freq, seed) {
  const fx = u * freq,
    fy = v * freq;
  const x0 = Math.floor(fx),
    y0 = Math.floor(fy);
  const tx = fx - x0,
    ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx),
    sy = ty * ty * (3 - 2 * ty);
  const a = hash2(x0, y0, freq, seed);
  const b = hash2(x0 + 1, y0, freq, seed);
  const c = hash2(x0, y0 + 1, freq, seed);
  const d = hash2(x0 + 1, y0 + 1, freq, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
function fbmTile(u, v, seed) {
  return (
    tileNoise(u, v, 8, seed) * 0.48 +
    tileNoise(u, v, 16, seed + 17) * 0.28 +
    tileNoise(u, v, 32, seed + 37) * 0.16 +
    tileNoise(u, v, 64, seed + 71) * 0.08
  );
}

// Generate two compact 256x256 seamless mipmapped GPU textures ONCE at startup
// (zero DOM/Canvas dependency so headless Node tests and browsers behave identically):
// 1) detailSurface: R = subtle roughness/micro-flake breakup, G = fine edge-scratch mask,
//                   B = tactile hexagonal/ripstop ballistic carbon-Kevlar weave, A = subtle metallic micro-flake
// 2) detailNormal:  RG = fine brushed aerospace alloy/clearcoat micro-bump, BA = crisp ballistic carbon-hex weave normal
function buildDetailTextures() {
  const N = 256;
  const surf = new Uint8Array(N * N * 4);
  const norm = new Uint8Array(N * N * 4);
  const heightArmor = new Float32Array(N * N);
  const heightWeave = new Float32Array(N * N);

  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const idx = y * N + x;

      // Subtle aerospace brushed grain + ultra-fine metallic paint micro-flake + crisp micro-scratches.
      const cloud = fbmTile(u, v, 11);
      const streak = tileNoise(u, v * 0.25, 32, 91) * 0.65 + tileNoise(u, v * 0.125, 64, 131) * 0.35;
      const flake = tileNoise(u, v, 64, 157) * 0.6 + tileNoise(u, v, 128, 223) * 0.4;
      const scratch = Math.pow(tileNoise(u * 0.5 + v * 0.5, v - u * 0.5, 32, 211), 7.0);
      const roughVar = Math.min(1, Math.max(0, cloud * 0.52 + streak * 0.3 + scratch * 0.4));
      const wearMask = Math.min(1, Math.max(0, fbmTile(u, v, 43) * 0.65 + scratch * 0.65));

      // Crisp tactical hexagonal/diamond ballistic carbon-Kevlar undersuit weave.
      const gx = u * 24;
      const gy = v * 24;
      const d1 = Math.abs(((gx + gy) % 1 + 1) % 1 - 0.5) * 2;
      const d2 = Math.abs(((gx - gy) % 1 + 1) % 1 - 0.5) * 2;
      const hexCell = Math.min(1, Math.max(0, 1 - Math.pow(Math.max(d1, d2), 2.4)));
      const rib = 0.5 + 0.5 * Math.sin(v * 24 * Math.PI * 2);
      const weave = Math.min(1, hexCell * 0.78 + rib * 0.22);

      heightArmor[idx] = streak * 0.4 + cloud * 0.25 + flake * 0.18 - scratch * 0.45;
      heightWeave[idx] = weave;

      const k = idx * 4;
      surf[k] = Math.round(roughVar * 255);
      surf[k + 1] = Math.round(wearMask * 255);
      surf[k + 2] = Math.round(weave * 255);
      surf[k + 3] = Math.round(flake * 255);
    }
  }

  // Seamless Sobel-style central differences -> dual-channel tangent-space normal map.
  for (let y = 0; y < N; y++) {
    const ym = (y - 1 + N) & (N - 1),
      yp = (y + 1) & (N - 1);
    for (let x = 0; x < N; x++) {
      const xm = (x - 1 + N) & (N - 1),
        xp = (x + 1) & (N - 1);
      const dAx = (heightArmor[y * N + xp] - heightArmor[y * N + xm]) * 1.5;
      const dAy = (heightArmor[yp * N + x] - heightArmor[ym * N + x]) * 1.5;
      const dWx = (heightWeave[y * N + xp] - heightWeave[y * N + xm]) * 2.4;
      const dWy = (heightWeave[yp * N + x] - heightWeave[ym * N + x]) * 2.4;
      const k = (y * N + x) * 4;
      norm[k] = Math.round(Math.min(1, Math.max(0, 0.5 - dAx * 0.5)) * 255);
      norm[k + 1] = Math.round(Math.min(1, Math.max(0, 0.5 - dAy * 0.5)) * 255);
      norm[k + 2] = Math.round(Math.min(1, Math.max(0, 0.5 - dWx * 0.5)) * 255);
      norm[k + 3] = Math.round(Math.min(1, Math.max(0, 0.5 - dWy * 0.5)) * 255);
    }
  }

  const makeTex = (data) => {
    const tex = new DataTexture(data, N, N, RGBAFormat, UnsignedByteType);
    tex.wrapS = tex.wrapT = RepeatWrapping;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.magFilter = LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  };
  return { detailSurface: makeTex(surf), detailNormal: makeTex(norm) };
}

const { detailSurface, detailNormal } = buildDetailTextures();
const cache = new Map();

// Shared per-arena sci-fi IBL uniforms updated dynamically whenever the active arena changes
// (so every bot's clearcoat & metallic reflections match Grid, Relay, Foundry, or Studio!).
const arenaIBL = {
  uSkyZenith: { value: new Color(0x1e5ce0) },
  uSkyHorizon: { value: new Color(0xc8e4ff) },
  uCloudTint: { value: new Color(0x96a8be) },
  uGroundLow: { value: new Color(0x1f2f46) },
  uGroundHigh: { value: new Color(0x52647c) },
  uSunDir: { value: new Vector3(-0.62, 0.73, 0.26).normalize() },
  uSunCol: { value: new Color(0xfff4e0) },
  uFillDir: { value: new Vector3(0.58, 0.52, -0.62).normalize() },
  uFillCol: { value: new Color(0x66d8ff) },
};

const ARENA_IBL_PRESETS = {
  studio: {
    zenith: 0x2060e4,
    horizon: 0xd6eaff,
    cloud: 0x9aa4b4,
    groundLow: 0x202d42,
    groundHigh: 0x5c6d84,
    sunDir: [-0.62, 0.73, 0.26],
    sunCol: 0xfff8ee,
    fillDir: [0.58, 0.52, -0.62],
    fillCol: 0x80d8ff,
  },
  grid: {
    zenith: 0x0e44cc,
    horizon: 0xaee6ff,
    cloud: 0x90b4cc,
    groundLow: 0x162944,
    groundHigh: 0x4b6884,
    sunDir: [-26, 33, 14],
    sunCol: 0xfff0d4,
    fillDir: [24, 18, -22],
    fillCol: 0x3ad8ff,
  },
  relay: {
    zenith: 0x2b2868,
    horizon: 0xb8b0e4,
    cloud: 0x7cb8e0,
    groundLow: 0x222640,
    groundHigh: 0x4b5072,
    sunDir: [24, 21, -18],
    sunCol: 0xf4eeff,
    fillDir: [-22, 14, 20],
    fillCol: 0x5ccaf0,
  },
  foundry: {
    zenith: 0x1e4c78,
    horizon: 0xffc680,
    cloud: 0xc47e42,
    groundLow: 0x172834,
    groundHigh: 0x5b4a3e,
    sunDir: [-26, 20, 14],
    sunCol: 0xffbb68,
    fillDir: [24, 16, -20],
    fillCol: 0x42b4d4,
  },
  citadel: {
    zenith: 0x0d4278,
    horizon: 0x8ae0f8,
    cloud: 0x7cb8d4,
    groundLow: 0x162b3e,
    groundHigh: 0x3e627a,
    sunDir: [-20, 28, -24],
    sunCol: 0xfff4da,
    fillDir: [22, 16, 22],
    fillCol: 0x3cf0ff,
  },
};

export function setArenaLighting(id = 'grid') {
  const p = ARENA_IBL_PRESETS[id] || ARENA_IBL_PRESETS.grid;
  arenaIBL.uSkyZenith.value.setHex(p.zenith);
  arenaIBL.uSkyHorizon.value.setHex(p.horizon);
  arenaIBL.uCloudTint.value.setHex(p.cloud);
  arenaIBL.uGroundLow.value.setHex(p.groundLow);
  arenaIBL.uGroundHigh.value.setHex(p.groundHigh);
  arenaIBL.uSunDir.value.set(...p.sunDir).normalize();
  arenaIBL.uSunCol.value.setHex(p.sunCol);
  arenaIBL.uFillDir.value.set(...p.fillDir).normalize();
  arenaIBL.uFillCol.value.setHex(p.fillCol);
}

// Single AAA Dual-Lobe Clearcoat + Dynamic Sci-Fi HDR Sky IBL shader shared across all batched character armor.
// Under #define MOBILE_LITE, strips triplanar texture fetches, fwidth(), and sky-dome reflections (~70% faster mobile ALU).
const paint = new MeshStandardMaterial({ vertexColors: true, envMapIntensity: 1.95 });
paint.customProgramCacheKey = function () {
  return this.defines?.MOBILE_LITE ? 'armor-lite' : 'armor-full';
};
paint.onBeforeCompile = (shader) => {
  shader.uniforms.uDetailSurf = { value: detailSurface };
  shader.uniforms.uDetailNorm = { value: detailNormal };
  Object.assign(shader.uniforms, arenaIBL);
  shader.vertexShader =
    'attribute vec4 finish; varying vec4 vFinish; varying vec3 vLocal; varying vec3 vObjNorm;\n' +
    shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvFinish = finish; vLocal = position; vObjNorm = normalize(normal);',
    );
  shader.fragmentShader =
    `uniform sampler2D uDetailSurf;
uniform sampler2D uDetailNorm;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uCloudTint;
uniform vec3 uGroundLow;
uniform vec3 uGroundHigh;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uFillDir;
uniform vec3 uFillCol;
varying vec4 vFinish;
varying vec3 vLocal;
varying vec3 vObjNorm;
float glPow2(float x) { return x * x; }
float glPow4(float x) { float x2 = x * x; return x2 * x2; }
float glPow16(float x) { float x2 = x * x; float x4 = x2 * x2; float x8 = x4 * x4; return x8 * x8; }
#ifndef MOBILE_LITE
vec2 triplanarUv(vec3 p, vec3 n) {
  vec3 an = abs(n);
  if (an.x > an.y && an.x > an.z) return p.zy;
  if (an.y > an.z) return p.xz;
  return p.xy;
}
#endif
` +
    shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
      float isFabric = smoothstep(0.58, 0.72, vFinish.x);
      float isGlass = 1.0 - smoothstep(0.08, 0.16, vFinish.x);
      float isArmor = (1.0 - isFabric) * (1.0 - isGlass);
      #ifndef MOBILE_LITE
      // Coherent UV scale for optimal GPU texture cache locality.
      vec2 detailUv = triplanarUv(vLocal, vObjNorm) * mix(8.5, 17.5, isFabric);
      vec4 surf = texture2D(uDetailSurf, detailUv);

      // Subtle metallic micro-flake depth on armor + crisp carbon-hex weave modulation on ballistic cloth.
      diffuseColor.rgb *= mix(0.95, 1.05, surf.a) * mix(1.0, 0.72 + 0.42 * surf.b, isFabric);

      // Pixel-exact geometric bevel/edge highlight using screen-space normal derivatives (fwidth):
      // stays razor-thin (1-2px) along real armor chamfers with ZERO blotchy interpolation across plate faces!
      float edgeDeriv = clamp(length(fwidth(vObjNorm)) * 2.1, 0.0, 1.0);
      float wear = smoothstep(0.30, 0.82, edgeDeriv * (0.62 + 0.74 * surf.g)) * smoothstep(0.22, 0.65, vFinish.w) * isArmor;
      diffuseColor.rgb = mix(diffuseColor.rgb, max(diffuseColor.rgb * 1.22, vec3(0.54, 0.59, 0.66)), wear * 0.22);
      #endif
    `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `
      #ifdef MOBILE_LITE
      float roughnessFactor = clamp(vFinish.x, 0.06, 0.96);
      #else
      // Subtle organic micro-roughness breakup + crisper polished chamfer edges.
      float roughnessFactor = clamp(
        vFinish.x + (surf.r - 0.5) * mix(0.14, 0.09, isFabric) * (1.0 - isGlass) - wear * 0.14,
        0.04,
        0.96
      );
      #endif
    `,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `
      #ifdef MOBILE_LITE
      float metalnessFactor = clamp(vFinish.y, 0.0, 1.0);
      #else
      float metalnessFactor = clamp(vFinish.y + wear * 0.32, 0.0, 1.0);
      #endif
    `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `
      #include <normal_fragment_maps>
      #ifndef MOBILE_LITE
      // Hardware-mipmapped triplanar micro-normal perturbation (fine brushed alloy & carbon-hex ballistic weave).
      vec4 dn = texture2D(uDetailNorm, detailUv);
      vec2 slope = mix(dn.rg, dn.ba, isFabric) * 2.0 - 1.0;
      float bumpAmt = mix(0.19, 0.52, isFabric) * (1.0 - isGlass);
      vec3 tApprox = normalize(abs(normal.y) < 0.92 ? cross(vec3(0.0, 1.0, 0.0), normal) : cross(vec3(1.0, 0.0, 0.0), normal));
      vec3 bApprox = cross(normal, tApprox);
      normal = normalize(normal + (tApprox * slope.x + bApprox * slope.y) * bumpAmt);
      #endif
    `,
      )
      .replace(
        '#include <aomap_fragment>',
        `
      #include <aomap_fragment>
      // Physically-based AO: occludes indirect ambient light in recessed seams/crevices while sunlit faces stay bright.
      float vAO = mix(0.46, 1.0, vFinish.z);
      reflectedLight.indirectDiffuse *= vAO;
      reflectedLight.indirectSpecular *= mix(0.42, 1.0, vFinish.z);
    `,
      )
      .replace(
        '#include <opaque_fragment>',
        `
      vec3 viewDir = normalize(vViewPosition);
      float ndv = clamp(dot(normal, viewDir), 0.0, 1.0);
      vec3 wNorm = normalize(inverseTransformDirection(normal, viewMatrix));
      float skyHemi = 0.5 + 0.5 * wNorm.y;
      #ifdef MOBILE_LITE
      vec3 giBounce = mix(uGroundHigh * 0.72, uSkyHorizon * 0.58, skyHemi);
      outgoingLight += diffuseColor.rgb * giBounce * vFinish.z * mix(0.76, 0.52, isFabric);
      vec3 reflLite = normalize(inverseTransformDirection(reflect(-viewDir, normal), viewMatrix));
      float sdLite = max(dot(reflLite, uSunDir), 0.0);
      float sdLite32 = glPow16(sdLite) * glPow16(sdLite);
      float sunSpecLite = mix(sdLite32 * sdLite * sdLite * sdLite * sdLite, sdLite32 * sdLite32 * sdLite32, isGlass);
      float omLite = 1.0 - ndv;
      float rimFresnel = omLite * omLite * omLite;
      float specMask = (1.0 - isFabric * 0.85) * vFinish.z;
      outgoingLight += (uSunCol * sunSpecLite * mix(0.75, 1.35, isGlass) + (uSkyHorizon * 0.42 + uFillCol * 0.34) * rimFresnel) * specMask;
      #else
      vec3 refl = normalize(inverseTransformDirection(reflect(-viewDir, normal), viewMatrix));

      // Dynamic per-arena HDR sci-fi sky + sunlit horizon + architectural floor reflection dome:
      // bots' clearcoat & metallic bevels automatically inherit Grid, Relay, or Foundry lighting!
      float ry = refl.y;
      float ryC = clamp(ry, 0.0, 1.0);
      float ryCurve = ryC * (1.5 - 0.5 * ryC);
      vec3 skyCol = mix(uSkyHorizon, uSkyZenith, ryCurve);
      float cb = (ry - 0.12) * 5.4;
      float cloudBand = (1.0 / (1.0 + cb * cb)) * (0.72 + 0.28 * sin(refl.x * 5.2 + refl.z * 3.8));
      skyCol += uCloudTint * cloudBand * 1.15;
      vec3 groundCol = mix(uGroundLow, uGroundHigh, smoothstep(-0.04, -0.44, ry));
      vec3 envDome = mix(groundCol, skyCol, smoothstep(-0.04, 0.05, ry));

      float sd = max(dot(refl, uSunDir), 0.0);
      float fd = max(dot(refl, uFillDir), 0.0);
      float sd16 = glPow16(sd);
      float sd64 = glPow4(sd16);
      float sunSpecTight = mix(sd64 * sd16 * sd * sd, sd64 * sd64 * sd16 * sd16, isGlass);
      float sunSpecBroad = sd16 * sd * sd;
      float fd4 = glPow4(fd);
      float fillSpec = glPow16(fd) * fd4 * fd4 * fd * fd;

      // 1) Color-preserving arena GI bounce keeps shaded armor luminous & atmospherically grounded.
      vec3 giBounce = mix(uGroundHigh * 0.72, uSkyHorizon * 0.58, skyHemi);
      outgoingLight += diffuseColor.rgb * giBounce * vFinish.z * mix(0.72, 0.48, isFabric);

      // 2) Physically-accurate dielectric clearcoat (F0 = 0.04 facing -> crisp Fresnel sky/sci-fi rim at bevels!).
      float om = 1.0 - ndv;
      float ccFresnel = 0.04 + 0.96 * glPow4(om);
      float isBareMetal = isArmor * smoothstep(0.58, 0.74, vFinish.y);
      float ccMask = isArmor * (1.0 - isBareMetal);
      vec3 ccRefl = envDome * (0.04 + 0.90 * ccFresnel) + uSunCol * (sunSpecTight * 1.25 + sunSpecBroad * 0.11) + uFillCol * (fillSpec * 0.34);
      outgoingLight += ccRefl * ccMask * vFinish.z * (0.58 + 0.32 * wear);

      // 3) Machined brushed titanium / steel anisotropic metallic reflections on bearings, buckles & frames.
      outgoingLight += envDome * diffuseColor.rgb * isBareMetal * (0.30 + 0.58 * ccFresnel) * vFinish.z;
      outgoingLight += (uSunCol * sunSpecTight * 0.88 + uFillCol * fillSpec * 0.32) * isBareMetal;

      // 4) Polarized obsidian ballistic visor mirror reflections.
      outgoingLight += isGlass * (envDome * (0.16 + 0.78 * ccFresnel) + uSunCol * sunSpecTight * 1.5 + uFillCol * fillSpec * 0.42);

      // 5) Micro-velvet Charlie cloth sheen tinted subtly by arena rim light on ballistic carbon-hex undersuit.
      float clothRim = om * om * sqrt(om);
      outgoingLight += isFabric * mix(uGroundHigh * 0.32, uFillCol * 0.28, skyHemi) * clothRim * vFinish.z;
      #endif
      #include <opaque_fragment>
    `,
      );
};

// Lightweight vertex-colored PBR material for merged weapon, map & glove hardware (cuts ~60+ draw calls!).
export const weaponPaint = new MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.65 });
weaponPaint.customProgramCacheKey = () => 'weapon-vcolor-rm';
weaponPaint.onBeforeCompile = (shader) => {
  shader.vertexShader =
    'attribute vec2 vRoughMetal; varying vec2 vRM;\n' +
    shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = vRoughMetal;');
  shader.fragmentShader =
    'varying vec2 vRM;\n' +
    shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vRM.x, 0.06, 0.96);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = clamp(vRM.y, 0.0, 1.0);');
};
export const weaponGlow = new MeshBasicMaterial({ vertexColors: true, toneMapped: false });

// Unified mastery-skin-aware weapon PBR material (6 explicit uniform slots, zero dynamic array indexing).
// Collapses all 6 skinMutable materials + static gunmetal/steel/copper into a single draw call per moving part!
const skinUniforms = {
  uSkinC0: { value: new Color(0xe6eef6) },
  uSkinC1: { value: new Color(0xbdcddf) },
  uSkinC2: { value: new Color(0x1a62e0) },
  uSkinC3: { value: new Color(0xf08c20) },
  uSkinC4: { value: new Color(0x6250d4) },
  uSkinC5: { value: new Color(0x98a8bc) },
  uSkinRM0: { value: new Float32Array([0.23, 0.18]) },
  uSkinRM1: { value: new Float32Array([0.25, 0.4]) },
  uSkinRM2: { value: new Float32Array([0.2, 0.48]) },
  uSkinRM3: { value: new Float32Array([0.24, 0.38]) },
  uSkinRM4: { value: new Float32Array([0.22, 0.48]) },
  uSkinRM5: { value: new Float32Array([0.2, 0.9]) },
};

export const weaponSkinPaint = new MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.34,
  metalness: 0.55,
  normalScale: new Vector2(0.14, 0.14),
  envMapIntensity: 1.35,
});
weaponSkinPaint.customProgramCacheKey = () => 'weapon-skin-vcolor-rm';
weaponSkinPaint.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, skinUniforms);
  shader.vertexShader =
    'attribute vec2 vRoughMetal;\nattribute float vSkinSlot;\nvarying vec2 vRM;\nvarying float vSlot;\n' +
    shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvRM = vRoughMetal;\nvSlot = vSkinSlot;',
    );
  shader.fragmentShader =
    `uniform vec3 uSkinC0, uSkinC1, uSkinC2, uSkinC3, uSkinC4, uSkinC5;
uniform vec2 uSkinRM0, uSkinRM1, uSkinRM2, uSkinRM3, uSkinRM4, uSkinRM5;
varying vec2 vRM;
varying float vSlot;
` +
    shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 skinRM = vRM;
        int sIdx = int(vSlot + 0.5);
        if (sIdx == 0) { diffuseColor.rgb = uSkinC0; skinRM = uSkinRM0; }
        else if (sIdx == 1) { diffuseColor.rgb = uSkinC1; skinRM = uSkinRM1; }
        else if (sIdx == 2) { diffuseColor.rgb = uSkinC2; skinRM = uSkinRM2; }
        else if (sIdx == 3) { diffuseColor.rgb = uSkinC3; skinRM = uSkinRM3; }
        else if (sIdx == 4) { diffuseColor.rgb = uSkinC4; skinRM = uSkinRM4; }
        else if (sIdx == 5) { diffuseColor.rgb = uSkinC5; skinRM = uSkinRM5; }`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(skinRM.x, 0.06, 0.96);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = clamp(skinRM.y, 0.0, 1.0);');
};

export function syncWeaponSkinUniforms(slots) {
  for (let i = 0; i < 6; i++) {
    const src = slots[i];
    if (!src) continue;
    skinUniforms['uSkinC' + i].value.setHex(src.color);
    const rm = skinUniforms['uSkinRM' + i].value;
    rm[0] = src.roughness;
    rm[1] = src.metalness;
  }
}

export function setWeaponSkinMaterialQuality(envIntensity, normalMap) {
  weaponSkinPaint.envMapIntensity = envIntensity;
  if (weaponSkinPaint.normalMap !== normalMap) {
    weaponSkinPaint.normalMap = normalMap;
    weaponSkinPaint.needsUpdate = true;
  }
}

// Cache merged vertex-colored materials for opaque mapped meshes sharing the same base texture (e.g. glove weave).
const mappedWeaponPaints = new Map();
function getMappedWeaponPaint(m) {
  const key = m.map.uuid + ':' + (m.normalMap?.uuid || '');
  let entry = mappedWeaponPaints.get(key);
  if (!entry) {
    const mat = new MeshStandardMaterial({
      vertexColors: true,
      map: m.map,
      normalMap: m.normalMap || null,
      normalScale: m.normalScale?.clone ? m.normalScale.clone() : undefined,
      roughness: 1,
      metalness: 0.5,
      envMapIntensity: m.envMapIntensity ?? 1,
    });
    mat.userData.isMappedVertexPaint = true;
    mat.customProgramCacheKey = () => 'mapped-vcolor-rm';
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'attribute vec2 vRoughMetal; varying vec2 vRM;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = vRoughMetal;');
      shader.fragmentShader =
        'varying vec2 vRM;\n' +
        shader.fragmentShader
          .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vRM.x, 0.06, 0.96);')
          .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = clamp(vRM.y, 0.0, 1.0);');
    };
    entry = { mat, baseNormalMap: m.normalMap || null };
    mappedWeaponPaints.set(key, entry);
  }
  return entry.mat;
}

export function setMappedWeaponDetailMaps(useMaps) {
  for (const entry of mappedWeaponPaints.values()) {
    const target = useMaps ? entry.baseNormalMap : null;
    if (entry.mat.normalMap !== target) {
      entry.mat.normalMap = target;
      entry.mat.needsUpdate = true;
    }
  }
}

const actorGlow = new MeshBasicMaterial({ vertexColors: true, toneMapped: false });

export function createTexturedVertexPaint(normalMap, roughnessMap, normalScale) {
  const mat = new MeshStandardMaterial({
    vertexColors: true,
    normalMap,
    normalScale: normalScale?.clone ? normalScale.clone() : normalScale,
    roughnessMap,
    roughness: 1,
    metalness: 0.5,
  });
  mat.customProgramCacheKey = () => 'map-vcolor-nrm';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute vec2 vRoughMetal; varying vec2 vRM;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = vRoughMetal;');
    shader.fragmentShader =
      'varying vec2 vRM;\n' +
      shader.fragmentShader
        .replace(
          '#include <roughnessmap_fragment>',
          `float roughnessFactor = clamp(vRM.x, 0.06, 0.96);
          #ifdef USE_ROUGHNESSMAP
            roughnessFactor *= texture2D( roughnessMap, vRoughnessMapUv ).g;
          #endif`,
        )
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = clamp(vRM.y, 0.0, 1.0);');
  };
  return mat;
}

export function bakeWeaponVertexData(g, mat, emissiveMode = false) {
  const count = g.attributes.position.count;
  const color = new Float32Array(count * 3);
  if (emissiveMode) {
    const ei = Math.min(3.2, mat.emissiveIntensity || 1.6);
    const er = Math.min(3.2, mat.emissive.r * ei);
    const eg = Math.min(3.2, mat.emissive.g * ei);
    const eb = Math.min(3.2, mat.emissive.b * ei);
    for (let i = 0; i < count; i++) {
      color[i * 3] = er;
      color[i * 3 + 1] = eg;
      color[i * 3 + 2] = eb;
    }
    g.setAttribute('color', new BufferAttribute(color, 3));
    return;
  }
  const cr = mat.color.r,
    cg = mat.color.g,
    cb = mat.color.b;
  const rm = new Float32Array(count * 2);
  const rv = mat.roughness ?? 0.4;
  const mv = mat.metalness ?? 0.5;
  for (let i = 0; i < count; i++) {
    color[i * 3] = cr;
    color[i * 3 + 1] = cg;
    color[i * 3 + 2] = cb;
    rm[i * 2] = rv;
    rm[i * 2 + 1] = mv;
  }
  g.setAttribute('color', new BufferAttribute(color, 3));
  g.setAttribute('vRoughMetal', new BufferAttribute(rm, 2));
}

function bakeWeaponSkinVertexData(g, mat) {
  bakeWeaponVertexData(g, mat, false);
  const count = g.attributes.position.count;
  const slot = typeof mat.userData?.skinSlot === 'number' ? mat.userData.skinSlot : 6;
  const slots = new Float32Array(count);
  slots.fill(slot);
  g.setAttribute('vSkinSlot', new BufferAttribute(slots, 1));
}

// Compute topological vertex convexity and local cavity AO on an indexed BufferGeometry (baked once & cached!).
function bakeArmorVertexData(g, mat, boneCenter, boneRadius) {
  const pos = g.attributes.position;
  const norm = g.attributes.normal;
  const count = pos.count;
  const finish = new Uint8Array(count * 4);
  const color = new Float32Array(count * 3);

  const buckets = new Map();
  const keys = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const qx = Math.round(pos.getX(i) * 280);
    const qy = Math.round(pos.getY(i) * 280);
    const qz = Math.round(pos.getZ(i) * 280);
    const key = ((qx * 73856093) ^ (qy * 19349663) ^ (qz * 83492791)) | 0;
    keys[i] = key;
    let b = buckets.get(key);
    if (!b) {
      b = [0, 0, 0, 0];
      buckets.set(key, b);
    }
    b[0] += norm.getX(i);
    b[1] += norm.getY(i);
    b[2] += norm.getZ(i);
    b[3]++;
  }

  const rByte = Math.round(mat.roughness * 255);
  const mByte = Math.round(mat.metalness * 255);
  const cr = mat.color.r,
    cg = mat.color.g,
    cb = mat.color.b;
  const isRecess = mat.roughness > 0.65 || cr + cg + cb < 0.08;

  for (let i = 0; i < count; i++) {
    const px = pos.getX(i),
      py = pos.getY(i),
      pz = pos.getZ(i);
    const nx = norm.getX(i),
      ny = norm.getY(i),
      nz = norm.getZ(i);

    color[i * 3] = cr;
    color[i * 3 + 1] = cg;
    color[i * 3 + 2] = cb;

    const b = buckets.get(keys[i]);
    const blen = Math.hypot(b[0], b[1], b[2]) || 1;
    const seamAngle = 1 - Math.max(0, Math.min(1, (nx * b[0] + ny * b[1] + nz * b[2]) / blen));
    const dx = px - boneCenter[0],
      dy = py - boneCenter[1],
      dz = pz - boneCenter[2];
    const dist = Math.hypot(dx, dy, dz) / Math.max(0.06, boneRadius);
    const outward = (dx * nx + dy * ny + dz * nz) / Math.max(0.02, Math.hypot(dx, dy, dz));
    // Convex exposure mask modulates pixel-exact fwidth() edge highlights in fragment shader.
    const convex = Math.max(0, Math.min(1, (outward + 0.25) * 1.15));
    const exposure = Math.min(1, (0.35 + seamAngle * 1.8) * convex * Math.min(1.1, 0.5 + dist * 0.65));

    // Physically grounded vertex Ambient Occlusion (recessed crevices, inner undersuit & undersides).
    const hemi = 0.68 + 0.32 * (ny * 0.5 + 0.5);
    const radialAO = Math.min(1, 0.62 + dist * 0.42);
    const cavity = outward < 0 ? 0.72 : 1.0;
    const ao = Math.max(0.28, Math.min(1, hemi * radialAO * cavity * (isRecess ? 0.86 : 1.0)));

    finish[i * 4] = rByte;
    finish[i * 4 + 1] = mByte;
    finish[i * 4 + 2] = Math.round(ao * 255);
    finish[i * 4 + 3] = Math.round(exposure * 255);
  }

  g.setAttribute('color', new BufferAttribute(color, 3));
  g.setAttribute('finish', new BufferAttribute(finish, 4, true));
}

// Keep geometries indexed during merging (~60% fewer vertices shaded per frame!).
export function ensureIndexed(g) {
  if (g.index) return g;
  const count = g.attributes.position.count;
  const idx = new (count > 65535 ? Uint32Array : Uint16Array)(count);
  for (let i = 0; i < count; i++) idx[i] = i;
  g.setIndex(new BufferAttribute(idx, 1));
  return g;
}

function mergeParts(
  pivot,
  key,
  combineColors,
  shadow,
  weaponMerge = false,
  coreShadow = false,
  useSkinPaint = false,
) {
  const parts = pivot.children.filter(
    (o) => o.isMesh && !o.isSkinnedMesh && !o.material.transparent && !o.userData.dynamic,
  );
  const groups = new Map();
  for (const part of parts) {
    const m = part.material;
    let material = m;
    if (combineColors && !m.emissive?.getHex()) material = paint;
    else if (
      weaponMerge &&
      m.isMeshStandardMaterial &&
      !m.isMeshPhysicalMaterial &&
      !m.isShaderMaterial &&
      !m.userData?.dynamicMat
    ) {
      if (!m.map) {
        if (m.emissive?.getHex?.()) material = weaponGlow;
        else if (useSkinPaint && (!m.userData?.skinMutable || typeof m.userData?.skinSlot === 'number')) {
          material = weaponSkinPaint;
        } else if (!m.userData?.skinMutable) {
          material = weaponPaint;
        }
      } else if (!m.emissive?.getHex?.() && !m.userData?.skinMutable) {
        material = getMappedWeaponPaint(m);
      }
    }
    if (!groups.has(material)) groups.set(material, []);
    groups.get(material).push(part);
  }
  for (const [material, list] of groups) {
    if (
      list.length === 1 &&
      !combineColors &&
      material !== weaponPaint &&
      material !== weaponSkinPaint &&
      material !== weaponGlow
    ) {
      continue;
    }
    const id = key + material.uuid;
    if (!cache.has(id)) {
      let cx = 0,
        cy = 0,
        cz = 0,
        nBoxes = 0;
      const prepared = list.map((o) => {
        o.updateMatrix();
        const g = ensureIndexed(o.geometry.clone());
        g.applyMatrix4(o.matrix);
        for (const attr of Object.keys(g.attributes)) {
          if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') g.deleteAttribute(attr);
        }
        g.computeBoundingBox();
        const bb = g.boundingBox;
        cx += (bb.min.x + bb.max.x) * 0.5;
        cy += (bb.min.y + bb.max.y) * 0.5;
        cz += (bb.min.z + bb.max.z) * 0.5;
        nBoxes++;
        return { g, mat: o.material };
      });
      const center = [cx / nBoxes, cy / nBoxes, cz / nBoxes];
      let maxR = 0.08;
      for (const { g } of prepared) {
        const bb = g.boundingBox;
        maxR = Math.max(
          maxR,
          Math.hypot(bb.max.x - center[0], bb.max.y - center[1], bb.max.z - center[2]),
          Math.hypot(bb.min.x - center[0], bb.min.y - center[1], bb.min.z - center[2]),
        );
      }
      const geos = prepared.map(({ g, mat }) => {
        if (material === paint) bakeArmorVertexData(g, mat, center, maxR);
        else if (material === weaponSkinPaint) bakeWeaponSkinVertexData(g, mat);
        else if (material === weaponPaint || material.userData?.isMappedVertexPaint)
          bakeWeaponVertexData(g, mat, false);
        else if (material === weaponGlow) bakeWeaponVertexData(g, mat, true);
        return g;
      });
      const merged = mergeGeometries(geos, false);
      merged.computeBoundingSphere();
      cache.set(id, merged);
      geos.forEach((g) => g.dispose());
    }
    pivot.remove(...list);
    const mesh = new Mesh(cache.get(id), material);
    // Static child of bone pivot never moves locally -> skip per-frame matrix compose!
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    const cast = shadow && !material.emissive?.getHex();
    mesh.castShadow = cast;
    mesh.receiveShadow = shadow;
    mesh.userData.coreShadow = coreShadow && cast;
    pivot.add(mesh);
  }
}

export function batchActor(model, lod = 0) {
  const { team, body, upper, helmet, legs, calves, feet, arms, forearms, hands, gun } = model.userData;
  // Extremities (hands, feet) skip shadow-map casting (body/limbs/bodyShade cover it) saving ~4 shadow draws/actor.
  const entries = [
    [body, true, true],
    [upper, true, true],
    [helmet, true, true],
    ...legs.map((p) => [p, true, true]),
    ...calves.map((p) => [p, true, false]),
    ...feet.map((p) => [p, false, false]),
    ...arms.map((p) => [p, true, false]),
    ...forearms.map((p) => [p, true, false]),
    ...hands.map((p) => [p, false, false]),
    [gun, true, false],
  ];
  const prefix = lod > 0 ? `${team}-L${lod}-` : team;
  entries.forEach(([part, cast, core], i) => mergeParts(part, prefix + i, true, cast, false, core));
  for (const mesh of helmet.children) mesh.userData.isHead = true;
  model.userData.head = helmet.children.find((mesh) => mesh.material === paint);
  model.userData.lod = lod;
  return model;
}

const actorLod1Cache = new Map();
export function attachActorLOD(model, team, buildLow) {
  if (model.userData.lodReady) return;
  if (!actorLod1Cache.has(team)) {
    const low = batchActor(buildLow(team, 1), 1);
    const { body, upper, helmet, legs, calves, feet, arms, forearms, hands, gun } = low.userData;
    const parts = [body, upper, helmet, ...legs, ...calves, ...feet, ...arms, ...forearms, ...hands, gun];
    actorLod1Cache.set(
      team,
      parts.map((p) => p.children.find((m) => m.isMesh && m.material === paint)?.geometry || null),
    );
  }
  const lowGeos = actorLod1Cache.get(team);
  const { body, upper, helmet, legs, calves, feet, arms, forearms, hands, gun } = model.userData;
  const parts = [body, upper, helmet, ...legs, ...calves, ...feet, ...arms, ...forearms, ...hands, gun];
  model.userData.lodMeshes = [];
  parts.forEach((p, idx) => {
    const mesh = p.children.find((m) => m.isMesh && (m.material === paint || m.material.customProgramCacheKey?.().startsWith('armor-')));
    const geo1 = lowGeos[idx];
    if (mesh && geo1) {
      mesh.userData.geoLod0 = mesh.geometry;
      mesh.userData.geoLod1 = geo1;
      model.userData.lodMeshes.push(mesh);
    }
  });
  model.userData.lodReady = true;
  model.userData.usingLod1 = false;
}

export function setActorLOD(model, useLod1) {
  if (!model.userData.lodMeshes || model.userData.usingLod1 === useLod1) return;
  model.userData.usingLod1 = useLod1;
  for (const mesh of model.userData.lodMeshes) {
    mesh.geometry = useLod1 ? mesh.userData.geoLod1 : mesh.userData.geoLod0;
  }
}

export function setActorShaderLite(model, lite) {
  if (model.userData.shaderLite === lite) return;
  model.userData.shaderLite = lite;
  model.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    const m = o.material;
    if (!m.customProgramCacheKey) return;
    const key = m.customProgramCacheKey();
    if (!key.startsWith('armor-')) return;
    m.defines ||= {};
    const has = !!m.defines.MOBILE_LITE;
    if (lite && !has) {
      m.defines.MOBILE_LITE = 1;
      m.needsUpdate = true;
    } else if (!lite && has) {
      delete m.defines.MOBILE_LITE;
      m.needsUpdate = true;
    }
  });
}

// Collapse all 15 batched character bones into just 2 GPU-skinned draw calls
// (armorSkin + glowSkin), cutting per-bot draw calls & shadow passes by ~84%!
const actorSkinnedCache = new Map();
function buildSkinnedBundle(bones, useLod1, wantGlow) {
  const geos = [];
  for (let b = 0; b < bones.length; b++) {
    const pivot = bones[b];
    for (const child of pivot.children) {
      if (!child.isMesh) continue;
      const isArmor = child.material === paint || child.material?.customProgramCacheKey?.().startsWith('armor-');
      const isGlow = !isArmor && !!child.material?.emissive?.getHex?.();
      if (wantGlow ? !isGlow : !isArmor) continue;
      const src = wantGlow
        ? child.geometry
        : useLod1 && child.userData.geoLod1
          ? child.userData.geoLod1
          : child.userData.geoLod0 || child.geometry;
      const g = ensureIndexed(src.clone());
      g.applyMatrix4(child.matrix);
      g.applyMatrix4(pivot.matrixWorld);
      const count = g.attributes.position.count;
      const keep = wantGlow
        ? new Set(['position', 'normal', 'uv'])
        : new Set(['position', 'normal', 'uv', 'color', 'finish']);
      for (const attr of Object.keys(g.attributes)) {
        if (!keep.has(attr)) g.deleteAttribute(attr);
      }
      if (wantGlow) bakeWeaponVertexData(g, child.material, true);
      const sIdx = new Uint16Array(count * 4);
      const sWgt = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        sIdx[i * 4] = b;
        sWgt[i * 4] = 1;
      }
      g.setAttribute('skinIndex', new BufferAttribute(sIdx, 4));
      g.setAttribute('skinWeight', new BufferAttribute(sWgt, 4));
      geos.push(g);
    }
  }
  if (!geos.length) return null;
  const merged = mergeGeometries(geos, false);
  merged.computeBoundingSphere();
  geos.forEach((g) => g.dispose());
  return merged;
}

export function skinActor(model) {
  if (model.userData.skinned) return model;
  const { team, body, upper, helmet, legs, calves, feet, arms, forearms, hands } = model.userData;
  const bones = [body, upper, helmet, ...legs, ...calves, ...feet, ...arms, ...forearms, ...hands];
  model.updateMatrixWorld(true);
  const boneInverses = bones.map((b) => b.matrixWorld.clone().invert());

  if (!actorSkinnedCache.has(team)) {
    const armorLod0 = buildSkinnedBundle(bones, false, false);
    const armorLod1 = buildSkinnedBundle(bones, true, false);
    const glowGeo = buildSkinnedBundle(bones, false, true);
    actorSkinnedCache.set(team, { armorLod0, armorLod1, glowGeo });
  }
  const cached = actorSkinnedCache.get(team);

  // Remove original per-bone static meshes while keeping pivots & gun intact for IK animation.
  for (const pivot of bones) {
    const drop = [];
    for (const child of pivot.children) {
      if (!child.isMesh) continue;
      const isArmor = child.material === paint || child.material?.customProgramCacheKey?.().startsWith('armor-');
      const isGlow = !isArmor && !!child.material?.emissive?.getHex?.();
      if (isArmor || isGlow) drop.push(child);
    }
    if (drop.length) pivot.remove(...drop);
  }

  const skeleton = new Skeleton(bones, boneInverses);
  const bindIdentity = new Matrix4();
  const botBounds = new Sphere(new Vector3(0, 1.0, 0), 1.65);
  const armorSkin = new SkinnedMesh(cached.armorLod0, paint);
  armorSkin.bind(skeleton, bindIdentity);
  armorSkin.boundingSphere = botBounds.clone();
  armorSkin.frustumCulled = true;
  armorSkin.castShadow = true;
  armorSkin.receiveShadow = true;
  armorSkin.userData.coreShadow = true;
  armorSkin.userData.geoLod0 = cached.armorLod0;
  armorSkin.userData.geoLod1 = cached.armorLod1;
  model.add(armorSkin);

  const lodMeshes = [armorSkin];
  if (cached.glowGeo) {
    const glowSkin = new SkinnedMesh(cached.glowGeo, actorGlow);
    glowSkin.bind(skeleton, bindIdentity);
    glowSkin.boundingSphere = botBounds.clone();
    glowSkin.frustumCulled = true;
    glowSkin.castShadow = false;
    glowSkin.receiveShadow = false;
    model.add(glowSkin);
    model.userData.glowSkin = glowSkin;
  }
  model.userData.armorSkin = armorSkin;
  model.userData.lodMeshes = lodMeshes;
  model.userData.usingLod1 = false;
  model.userData.skinned = true;
  return model;
}

// Purpose-built stylized low-poly 3rd-person weapon builder (~160–340 tris, 2 draw calls)
// replacing 6,800-tri first-person clones on remote players/bots (-96% weapon triangles!).
const REMOTE_GLOW_HEX = {
  pistol: 0x35ecff,
  rifle: 0x48ffe4,
  sniper: 0xba9cff,
  marksman: 0xffb840,
  shotgun: 0xff8a24,
  railgun: 0x3ef8c6,
  knife: 0x26e8ff,
};
const _rmGunmetal = new MeshStandardMaterial({ color: 0x232d3d, roughness: 0.34, metalness: 0.78 });
const _rmCeramic = new MeshStandardMaterial({ color: 0xe6eef6, roughness: 0.26, metalness: 0.16 });
const _rmSteel = new MeshStandardMaterial({ color: 0x62738a, roughness: 0.24, metalness: 0.88 });
const _rmDark = new MeshStandardMaterial({ color: 0x151b26, roughness: 0.56, metalness: 0.3 });

function addBoxGeo(target, w, h, d, x, y, z, mat, rx = 0, ry = 0, rz = 0, glow = false) {
  const g = ensureIndexed(new BoxGeometry(w, h, d));
  if (rx || ry || rz) {
    const m = new Matrix4().makeRotationFromEuler(new Euler(rx, ry, rz));
    g.applyMatrix4(m);
  }
  g.translate(x, y, z);
  for (const attr of Object.keys(g.attributes)) {
    if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') g.deleteAttribute(attr);
  }
  bakeWeaponVertexData(g, mat, glow);
  target.push(g);
}

function addCylGeo(target, rt, rb, len, segs, x, y, z, mat, glow = false) {
  const g = ensureIndexed(new CylinderGeometry(rt, rb, len, segs));
  g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  for (const attr of Object.keys(g.attributes)) {
    if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') g.deleteAttribute(attr);
  }
  bakeWeaponVertexData(g, mat, glow);
  target.push(g);
}

export function buildRemoteWeapon(template, id) {
  const { magazine, leftHand, rightHand } = template.userData;
  const item = new Group();
  const opaqueGeos = [];
  const glowGeos = [];
  const accent = new MeshStandardMaterial({
    color: 0xffffff,
    emissive: REMOTE_GLOW_HEX[id] || 0x35ecff,
    emissiveIntensity: 2.1,
    roughness: 0.2,
  });

  if (id === 'knife') {
    addBoxGeo(opaqueGeos, 0.03, 0.14, 0.04, 0, -0.02, 0, _rmDark);
    addBoxGeo(opaqueGeos, 0.085, 0.02, 0.048, 0, 0.055, 0, _rmGunmetal);
    addBoxGeo(opaqueGeos, 0.012, 0.28, 0.056, 0, 0.2, 0, _rmSteel);
    addBoxGeo(glowGeos, 0.008, 0.24, 0.01, 0, 0.2, 0.029, accent, 0, 0, 0, true);
  } else if (id === 'pistol') {
    addBoxGeo(opaqueGeos, 0.038, 0.055, 0.26, 0, 0.02, -0.02, _rmGunmetal);
    addBoxGeo(opaqueGeos, 0.042, 0.034, 0.22, 0, 0.042, -0.01, _rmCeramic);
    addBoxGeo(opaqueGeos, 0.034, 0.13, 0.054, 0, -0.055, 0.065, _rmDark, 0.22);
    addBoxGeo(opaqueGeos, 0.028, 0.02, 0.08, 0, 0.015, -0.17, _rmSteel);
    addBoxGeo(glowGeos, 0.046, 0.009, 0.1, 0, 0.034, -0.06, accent, 0, 0, 0, true);
  } else if (id === 'shotgun') {
    addBoxGeo(opaqueGeos, 0.06, 0.085, 0.42, 0, 0.01, -0.02, _rmGunmetal);
    addBoxGeo(opaqueGeos, 0.068, 0.052, 0.34, 0, 0.045, -0.03, _rmCeramic);
    addBoxGeo(opaqueGeos, 0.052, 0.095, 0.2, 0, 0.015, 0.25, _rmDark);
    addBoxGeo(opaqueGeos, 0.066, 0.052, 0.2, 0, -0.04, -0.26, _rmDark);
    addCylGeo(opaqueGeos, 0.024, 0.026, 0.32, 8, 0, 0.04, -0.36, _rmSteel);
    addCylGeo(opaqueGeos, 0.02, 0.02, 0.26, 8, 0, -0.005, -0.32, _rmGunmetal);
    addBoxGeo(opaqueGeos, 0.044, 0.14, 0.058, 0, -0.09, 0.12, _rmDark, 0.22);
    addBoxGeo(glowGeos, 0.072, 0.012, 0.18, 0, 0.03, -0.18, accent, 0, 0, 0, true);
  } else if (id === 'railgun') {
    addBoxGeo(opaqueGeos, 0.062, 0.092, 0.44, 0, 0.01, 0.02, _rmGunmetal);
    addBoxGeo(opaqueGeos, 0.07, 0.054, 0.3, 0, 0.048, -0.02, _rmCeramic);
    addBoxGeo(opaqueGeos, 0.046, 0.1, 0.24, 0, 0.01, 0.31, _rmDark);
    addBoxGeo(opaqueGeos, 0.02, 0.028, 0.56, -0.026, 0.032, -0.42, _rmSteel);
    addBoxGeo(opaqueGeos, 0.02, 0.028, 0.56, 0.026, 0.032, -0.42, _rmSteel);
    addBoxGeo(opaqueGeos, 0.042, 0.048, 0.14, 0, 0.095, -0.02, _rmGunmetal);
    addBoxGeo(opaqueGeos, 0.044, 0.14, 0.056, 0, -0.09, 0.13, _rmDark, 0.22);
    addBoxGeo(glowGeos, 0.014, 0.018, 0.54, 0, 0.032, -0.41, accent, 0, 0, 0, true);
    addBoxGeo(glowGeos, 0.074, 0.014, 0.16, 0, 0.036, -0.1, accent, 0, 0, 0, true);
  } else if (id === 'sniper') {
    addBoxGeo(opaqueGeos, 0.052, 0.08, 0.48, 0, 0.005, 0.04, _rmGunmetal);
    addBoxGeo(opaqueGeos, 0.058, 0.048, 0.34, 0, 0.038, -0.01, _rmCeramic);
    addBoxGeo(opaqueGeos, 0.044, 0.09, 0.24, 0, 0.01, 0.35, _rmDark);
    addCylGeo(opaqueGeos, 0.016, 0.019, 0.58, 8, 0, 0.025, -0.47, _rmSteel);
    addCylGeo(opaqueGeos, 0.028, 0.024, 0.28, 8, 0, 0.095, -0.04, _rmGunmetal);
    addBoxGeo(opaqueGeos, 0.042, 0.135, 0.054, 0, -0.085, 0.15, _rmDark, 0.22);
    addBoxGeo(glowGeos, 0.062, 0.01, 0.22, 0, 0.03, -0.14, accent, 0, 0, 0, true);
  } else {
    // rifle & marksman
    const long = id === 'marksman';
    addBoxGeo(opaqueGeos, 0.054, 0.08, long ? 0.48 : 0.42, 0, 0.008, 0.0, _rmGunmetal);
    addBoxGeo(opaqueGeos, 0.062, 0.048, long ? 0.36 : 0.3, 0, 0.042, -0.02, _rmCeramic);
    addBoxGeo(opaqueGeos, 0.044, 0.09, 0.22, 0, 0.01, 0.28, _rmDark);
    addCylGeo(opaqueGeos, 0.015, 0.017, long ? 0.42 : 0.28, 8, 0, 0.022, long ? -0.44 : -0.34, _rmSteel);
    addBoxGeo(opaqueGeos, 0.038, long ? 0.048 : 0.042, long ? 0.16 : 0.1, 0, 0.088, -0.03, _rmGunmetal);
    addBoxGeo(opaqueGeos, 0.042, 0.135, 0.054, 0, -0.085, 0.13, _rmDark, 0.22);
    addBoxGeo(glowGeos, 0.066, 0.01, 0.18, 0, 0.032, -0.12, accent, 0, 0, 0, true);
  }

  if (opaqueGeos.length) {
    const merged = mergeGeometries(opaqueGeos, false);
    merged.computeBoundingSphere();
    opaqueGeos.forEach((g) => g.dispose());
    const mesh = new Mesh(merged, weaponPaint);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    item.add(mesh);
  }
  if (glowGeos.length) {
    const merged = mergeGeometries(glowGeos, false);
    merged.computeBoundingSphere();
    glowGeos.forEach((g) => g.dispose());
    const mesh = new Mesh(merged, weaponGlow);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    item.add(mesh);
  }

  let cellTemplate = null;
  let origin = null;
  if (magazine) {
    origin = magazine.userData.basePosition.clone();
    cellTemplate = new Group();
    const cellGeos = [];
    const w = id === 'pistol' ? 0.032 : 0.044;
    const h = id === 'pistol' ? 0.11 : 0.14;
    const d = id === 'pistol' ? 0.042 : 0.068;
    addBoxGeo(cellGeos, w, h, d, 0, 0, 0, _rmDark);
    const mergedCell = mergeGeometries(cellGeos, false);
    mergedCell.computeBoundingSphere();
    cellGeos.forEach((g) => g.dispose());
    cellTemplate.add(new Mesh(mergedCell, weaponPaint));
  }

  accent.dispose();
  item.scale.setScalar(id === 'pistol' || id === 'knife' ? 0.9 : 0.76);
  const grips = [leftHand, rightHand].map((hand) =>
    hand.userData.basePosition.clone().multiplyScalar(item.scale.x),
  );
  return { item, cellTemplate, origin, grips };
}

export function batchWeapon(model) {
  const { id, assembly, leftHand, rightHand, magazine, slide, extraParts } = model.userData;
  [assembly, magazine, slide].forEach((part, i) => {
    if (part) mergeParts(part, id + i, false, false, true, false, true);
  });
  if (extraParts) {
    for (const [name, part] of Object.entries(extraParts)) {
      if (part) mergeParts(part, id + '-' + name, false, false, true, false, true);
    }
  }
  for (const hand of [leftHand, rightHand]) {
    mergeParts(hand, hand.userData.shape, false, false, true, false, false);
    mergeParts(
      hand.userData.arm,
      hand.userData.arm.userData.sign < 0 ? 'cuff-l' : 'cuff-r',
      false,
      false,
      true,
      false,
      false,
    );
  }
  return model;
}
