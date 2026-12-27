import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const MAPS = [
  {
    id: 'grid',
    name: 'GRID / 01',
    subtitle: 'Skybridge',
    description:
      'Four ramps lead to the skybridge. Cross above the court or take the open passage between its blue pillars.',
    color: '#78e0e5',
    size: '48 × 72 M',
    depth: 36,
    type: 'BALANCED',
  },
  {
    id: 'relay',
    name: 'RELAY / 02',
    subtitle: 'Reactor loop',
    description:
      'Climb the outer ramps to circle the reactor, or weave through the support columns on the floor below.',
    color: '#8ea6ff',
    size: '48 × 68 M',
    depth: 34,
    type: 'CLOSE QUARTERS',
  },
  {
    id: 'foundry',
    name: 'FOUNDRY / 03',
    subtitle: 'Crane hall',
    description:
      'Run the factory floor, climb the side terraces or cross between the raised machine banks under the cranes.',
    color: '#edaa74',
    size: '52 × 80 M',
    depth: 40,
    type: 'LONG RANGE',
  },
  {
    id: 'citadel',
    name: 'CITADEL / 04',
    subtitle: 'Cryo spire',
    description:
      'Ascend four cryo-obsidian ramps to the central telemetry spire, or flank beneath its underpass and across the frosted side balconies.',
    color: '#6ce8ff',
    size: '52 × 76 M',
    depth: 38,
    type: 'VERTICAL',
  },
];

// Opposite staging areas have six separated entry points, including a
// forward start. The first four double as the initial positions in Versus.
function staging(id, side) {
  const depth = MAPS.find((m) => m.id === id).depth;
  return [
    [0, depth - 4],
    [-18, depth - 3],
    [18, depth - 3],
    [-8, depth - 4],
    [8, depth - 4],
    [0, 20],
  ].map(([x, z]) => [x * side, 0, z * side]);
}
export function openingBots(id, mode) {
  const points = staging(id, -1);
  const order = [5, 1, 4, 2, 3, 0];
  return order.slice(0, mode === 'survival' ? 2 : mode === 'circuit' ? 3 : 4).map((i) => points[i]);
}

// Deterministic seamless value noise & procedural PBR texture synthesis for AAA arena surfaces.
// Guarded so server-side getMapPhysics() skips all pixel/texture work with zero DOM dependency.
function hash2(ix, iy, p, s) {
  const x = ((ix % p) + p) % p;
  const y = ((iy % p) + p) % p;
  let h = Math.imul(x * 374761393 + y * 668265263 + s * 1442695041, 1274126177);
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
    tileNoise(u, v, 8, seed) * 0.5 +
    tileNoise(u, v, 16, seed + 17) * 0.3 +
    tileNoise(u, v, 32, seed + 41) * 0.2
  );
}
function makeDataTex(rgba, N, srgb = false, anisotropy = 4) {
  const tex = new THREE.DataTexture(rgba, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
function heightToNormalTex(h, N, strength, anisotropy = 4) {
  const out = new Uint8Array(N * N * 4);
  const at = (x, y) => h[(((y % N) + N) % N) * N + (((x % N) + N) % N)];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const k = (y * N + x) * 4;
      out[k] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      out[k + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      out[k + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      out[k + 3] = 255;
    }
  }
  return makeDataTex(out, N, false, anisotropy);
}
function parseHexRGB(hex) {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

// 1) Precast concrete / composite sci-fi arena floor (albedo + normal + roughness maps).
function floorSurfaceMaps(baseHex, seamHex, seed, N = 256, detailMaps = true, anisotropy = 4) {
  if (typeof document === 'undefined') return { map: null, normalMap: null, roughnessMap: null };
  const col = new Uint8Array(N * N * 4);
  const rgh = detailMaps ? new Uint8Array(N * N * 4) : null;
  const h = detailMaps ? new Float32Array(N * N) : null;
  const half = N * 0.5;
  const sc = N / 256;
  const base = parseHexRGB(baseHex);
  const seam = parseHexRGB(seamHex);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const n = fbmTile(u, v, seed);
      const fine = tileNoise(u, v, Math.min(64, Math.max(16, N >> 2)), seed + 99);
      const edgeDist = Math.min(x, N - 1 - x, y, N - 1 - y);
      const mainGroove = edgeDist < 3 * sc ? 1 - edgeDist / (3 * sc) : 0;
      const subGroove = Math.abs(x - half) < 1.2 * sc || Math.abs(y - half) < 1.2 * sc ? 0.42 : 0;
      const dxC = Math.min(Math.abs(x - 16 * sc), Math.abs(x - (N - 16 * sc)));
      const dyC = Math.min(Math.abs(y - 16 * sc), Math.abs(y - (N - 16 * sc)));
      const bolt = Math.hypot(dxC, dyC) < 4.2 * sc ? 0.65 : 0;
      const cross =
        (Math.abs(x - half) <= 4 * sc && Math.abs(y - half) <= Math.max(1, sc)) ||
        (Math.abs(y - half) <= 4 * sc && Math.abs(x - half) <= Math.max(1, sc))
          ? 0.25
          : 0;
      const qTone = ((x >= half ? 1 : 0) ^ (y >= half ? 1 : 0)) ? 0.022 : -0.014;
      const groove = Math.max(mainGroove, subGroove * 0.72, bolt * 0.65);
      if (h) h[y * N + x] = 0.78 + (n - 0.5) * 0.14 + (fine - 0.5) * 0.06 - mainGroove * 0.48 - subGroove * 0.18 - bolt * 0.3;

      const k = (y * N + x) * 4;
      const shade = 1 + qTone + (n - 0.5) * 0.095 + (fine - 0.5) * 0.045 - cross * 0.14;
      const mix = Math.min(1, groove * 0.88 + cross * 0.4);
      for (let c = 0; c < 3; c++) {
        const val = base[c] * shade * (1 - mix) + seam[c] * mix;
        col[k + c] = Math.max(0, Math.min(255, Math.round(val * 255)));
      }
      col[k + 3] = 255;
      if (rgh) {
        const roughVal = Math.max(0.32, Math.min(0.92, 0.42 + (n - 0.45) * 0.28 + groove * 0.44));
        const rv = Math.round(roughVal * 255);
        rgh[k] = rgh[k + 1] = rgh[k + 2] = rv;
        rgh[k + 3] = 255;
      }
    }
  }
  return {
    map: makeDataTex(col, N, true, anisotropy),
    normalMap: detailMaps ? heightToNormalTex(h, N, 2.2, anisotropy) : null,
    roughnessMap: detailMaps ? makeDataTex(rgh, N, false, anisotropy) : null,
  };
}

// 2) Modular sci-fi architectural composite wall cladding (albedo + normal + roughness maps).
function wallSurfaceMaps(baseHex, seamHex, seed, N = 256, detailMaps = true, anisotropy = 4) {
  if (typeof document === 'undefined') return { map: null, normalMap: null, roughnessMap: null };
  const col = new Uint8Array(N * N * 4);
  const rgh = detailMaps ? new Uint8Array(N * N * 4) : null;
  const h = detailMaps ? new Float32Array(N * N) : null;
  const half = N * 0.5;
  const q1 = N * 0.25;
  const q3 = N * 0.75;
  const sc = N / 256;
  const base = parseHexRGB(baseHex);
  const seam = parseHexRGB(seamHex);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const n = fbmTile(u, v, seed + 31);
      const fine = tileNoise(u, v, Math.min(64, Math.max(16, N >> 2)), seed + 73);
      const edgeY = Math.min(y, N - 1 - y);
      const edgeX = Math.min(x, N - 1 - x);
      const midY = Math.abs(y - half);
      const staggerX = y < half ? Math.abs(x - half) : Math.min(Math.abs(x - q1), Math.abs(x - q3));
      const hSeam = edgeY < 3 * sc ? 1 - edgeY / (3 * sc) : midY < 2 * sc ? 1 - midY / (2 * sc) : 0;
      const vSeam = edgeX < 2.5 * sc ? 1 - edgeX / (2.5 * sc) : staggerX < 1.8 * sc ? 0.72 * (1 - staggerX / (1.8 * sc)) : 0;
      const groove = Math.max(hSeam, vSeam);
      const panelShift = y < half ? (x < half ? 0.015 : -0.012) : x > q1 && x < q3 ? 0.018 : -0.015;
      if (h) h[y * N + x] = 0.8 + (n - 0.5) * 0.07 + (fine - 0.5) * 0.035 - groove * 0.46;

      const k = (y * N + x) * 4;
      const shade = 1 + panelShift + (n - 0.5) * 0.065 + (fine - 0.5) * 0.03;
      const mix = Math.min(1, groove * 0.82);
      for (let c = 0; c < 3; c++) {
        const val = base[c] * shade * (1 - mix) + seam[c] * mix;
        col[k + c] = Math.max(0, Math.min(255, Math.round(val * 255)));
      }
      col[k + 3] = 255;
      if (rgh) {
        const roughVal = Math.max(0.48, Math.min(0.92, 0.62 + (n - 0.5) * 0.16 + groove * 0.3));
        const rv = Math.round(roughVal * 255);
        rgh[k] = rgh[k + 1] = rgh[k + 2] = rv;
        rgh[k + 3] = 255;
      }
    }
  }
  return {
    map: makeDataTex(col, N, true, anisotropy),
    normalMap: detailMaps ? heightToNormalTex(h, N, 2.4, anisotropy) : null,
    roughnessMap: detailMaps ? makeDataTex(rgh, N, false, anisotropy) : null,
  };
}

// 3) Machined anti-slip industrial ramp tread plate (raised diagonal lozenges + wear roughness!).
function treadSurfaceMaps(baseHex, seamHex, seed, N = 256, detailMaps = true, anisotropy = 4) {
  if (typeof document === 'undefined') return { map: null, normalMap: null, roughnessMap: null };
  const col = new Uint8Array(N * N * 4);
  const rgh = detailMaps ? new Uint8Array(N * N * 4) : null;
  const h = detailMaps ? new Float32Array(N * N) : null;
  const sc = N / 256;
  const base = parseHexRGB(baseHex);
  const seam = parseHexRGB(seamHex);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const n = fbmTile(u, v, seed + 59);
      const gx = (u * 12) % 1;
      const gy = (v * 12) % 1;
      const cellAlt = (Math.floor(u * 12) + Math.floor(v * 12)) & 1;
      const cx = gx - 0.5,
        cy = gy - 0.5;
      const rx = cellAlt ? (cx + cy) * 0.707 : (cx - cy) * 0.707;
      const ry = cellAlt ? (cy - cx) * 0.707 : (cx + cy) * 0.707;
      const bump = Math.max(0, 1 - Math.hypot(rx / 0.11, ry / 0.34));
      const edgeDist = Math.min(x, N - 1 - x, y, N - 1 - y);
      const border = edgeDist < 3 * sc ? 1 - edgeDist / (3 * sc) : 0;
      if (h) h[y * N + x] = 0.5 + bump * 0.34 + (n - 0.5) * 0.08 - border * 0.36;

      const k = (y * N + x) * 4;
      const shade = 0.96 + bump * 0.1 + (n - 0.5) * 0.07;
      const mix = Math.min(1, border * 0.85);
      for (let c = 0; c < 3; c++) {
        const val = base[c] * shade * (1 - mix) + seam[c] * mix;
        col[k + c] = Math.max(0, Math.min(255, Math.round(val * 255)));
      }
      col[k + 3] = 255;
      if (rgh) {
        const roughVal = Math.max(0.3, Math.min(0.88, 0.66 - bump * 0.28 + (n - 0.5) * 0.14 + border * 0.22));
        const rv = Math.round(roughVal * 255);
        rgh[k] = rgh[k + 1] = rgh[k + 2] = rv;
        rgh[k + 3] = 255;
      }
    }
  }
  return {
    map: makeDataTex(col, N, true, anisotropy),
    normalMap: detailMaps ? heightToNormalTex(h, N, 2.8, anisotropy) : null,
    roughnessMap: detailMaps ? makeDataTex(rgh, N, false, anisotropy) : null,
  };
}

// Persistent procedural texture caches prevent rebuilding 200k+ noise/Sobel pixels on map switches.
const alloyCache = new Map();
const surfaceCache = new Map();
let sharedContactTex = null;

function markSharedTex(tex) {
  if (!tex) return tex;
  tex.userData = { ...(tex.userData || {}), shared: true };
  return tex;
}

function setPbrAnisotropy(pbr, anisotropy) {
  if (!pbr) return;
  for (const t of [pbr.map, pbr.normalMap, pbr.roughnessMap]) {
    if (t && t.anisotropy !== anisotropy) {
      t.anisotropy = anisotropy;
      t.needsUpdate = true;
    }
  }
}

// 4) Brushed aerospace structural alloy normal & roughness maps shared by steel/dark/painted metalwork.
function brushedAlloyMaps(detailMaps = true, anisotropy = 4) {
  if (typeof document === 'undefined' || !detailMaps) return { normalMap: null, roughnessMap: null };
  const key = detailMaps ? '1' : '0';
  const cached = alloyCache.get(key);
  if (cached) {
    setPbrAnisotropy(cached, anisotropy);
    return cached;
  }
  const N = 128;
  const rgh = new Uint8Array(N * N * 4);
  const h = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const streak = tileNoise(u * 0.25, v * 2.0, 32, 307);
      const micro = tileNoise(u, v, 32, 419);
      const seam = Math.min(x, N - 1 - x) < 2 || Math.min(y, N - 1 - y) < 2 ? 0.35 : 0;
      h[y * N + x] = 0.55 + (streak - 0.5) * 0.16 + (micro - 0.5) * 0.08 - seam;
      const k = (y * N + x) * 4;
      const rv = Math.round(Math.max(0.24, Math.min(0.75, 0.36 + (streak - 0.5) * 0.18 + seam * 0.35)) * 255);
      rgh[k] = rgh[k + 1] = rgh[k + 2] = rv;
      rgh[k + 3] = 255;
    }
  }
  const res = {
    normalMap: markSharedTex(heightToNormalTex(h, N, 1.8, anisotropy)),
    roughnessMap: markSharedTex(makeDataTex(rgh, N, false, anisotropy)),
  };
  alloyCache.set(key, res);
  return res;
}

// 1-draw-call GPU-animated ambient atmospheric particle field per arena (zero CPU per-frame loop!).
function buildAtmosphere(id, bounds, depth) {
  const count = id === 'foundry' ? 168 : id === 'relay' ? 142 : 110;
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count * 3);
  let s = id === 'foundry' ? 9127 : id === 'relay' ? 5413 : 2837;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < count; i++) {
    if (id === 'relay' && i < 110) {
      // Cluster luminous plasma motes gently around the central reactor tower!
      const ang = rnd() * Math.PI * 2;
      const rad = 2.8 + rnd() * 11.5;
      pos[i * 3] = Math.cos(ang) * rad;
      pos[i * 3 + 1] = 0.6 + rnd() * 10.5;
      pos[i * 3 + 2] = Math.sin(ang) * rad;
    } else {
      pos[i * 3] = (rnd() * 2 - 1) * (bounds - 2);
      pos[i * 3 + 1] = 0.5 + rnd() * (id === 'foundry' ? 9.5 : 8.5);
      pos[i * 3 + 2] = (rnd() * 2 - 1) * (depth - 3);
    }
    seed[i * 3] = rnd() * 6.283; // phase
    seed[i * 3 + 1] = 0.55 + rnd() * 1.1; // speed & size factor
    seed[i * 3 + 2] = rnd(); // color blend
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));

  const cA =
    id === 'foundry'
      ? new THREE.Color(0xff7e1e).multiplyScalar(2.4)
      : id === 'relay'
        ? new THREE.Color(0x9a7aff).multiplyScalar(1.9)
        : id === 'citadel'
          ? new THREE.Color(0x52e8ff).multiplyScalar(1.9)
          : new THREE.Color(0xbceeff).multiplyScalar(1.25);
  const cB =
    id === 'foundry'
      ? new THREE.Color(0xffd27a).multiplyScalar(2.6)
      : id === 'relay'
        ? new THREE.Color(0x38e8ff).multiplyScalar(2.0)
        : id === 'citadel'
          ? new THREE.Color(0xffd888).multiplyScalar(1.6)
          : new THREE.Color(0x52e0ff).multiplyScalar(1.35);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uColA: { value: cA },
      uColB: { value: cB },
      uRise: { value: id === 'foundry' ? 0.85 : id === 'relay' ? 0.34 : id === 'citadel' ? -0.22 : 0.14 },
      uBaseSize: { value: id === 'foundry' ? 38.0 : id === 'relay' ? 30.0 : id === 'citadel' ? 26.0 : 20.0 },
      uOpacity: { value: id === 'foundry' ? 0.95 : id === 'relay' ? 0.78 : id === 'citadel' ? 0.72 : 0.42 },
      uHeight: { value: id === 'foundry' ? 10.5 : 9.2 },
    },
    vertexShader: `
      attribute vec3 aSeed;
      uniform float uTime, uRise, uBaseSize, uHeight;
      varying float vAlpha;
      varying float vMix;
      void main() {
        vec3 p = position;
        float t = uTime * aSeed.y + aSeed.x;
        p.y = mod(p.y + uTime * uRise * aSeed.y, uHeight) + 0.35;
        p.x += sin(t * 0.72) * 0.58 + cos(t * 0.33 + aSeed.z * 6.28) * 0.32;
        p.z += cos(t * 0.64 + aSeed.x) * 0.58;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = max(1.5, -mv.z);
        gl_PointSize = clamp((uBaseSize * (0.65 + 0.55 * aSeed.y)) / dist, 1.5, 11.0);
        float edgeY = smoothstep(0.35, 1.4, p.y) * (1.0 - smoothstep(uHeight - 1.5, uHeight + 0.35, p.y));
        float twinkle = 0.55 + 0.45 * sin(t * 2.4 + aSeed.z * 12.0);
        float distFade = 1.0 - smoothstep(26.0, 56.0, dist);
        vAlpha = edgeY * twinkle * distFade;
        vMix = aSeed.z;
      }`,
    fragmentShader: `
      uniform vec3 uColA, uColB;
      uniform float uOpacity;
      varying float vAlpha;
      varying float vMix;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(q, q);
        if (r2 > 1.0) discard;
        float t = 1.0 - r2;
        float soft = t * t;
        vec3 col = mix(uColA, uColB, vMix);
        gl_FragColor = vec4(col * soft, soft * vAlpha * uOpacity);
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 3;
  pts.userData.moving = true;
  return pts;
}

// Shared 2x4 power-of-two signage atlas packs up to 8 unique signs into 1 texture + 1 draw call!
function createSignAtlas(cols, rows, cellW, cellH, anisotropy = 4) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = cols * cellW;
  canvas.height = rows * cellH;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  const slots = new Map();
  let next = 0;
  function slotFor(key, drawCell) {
    if (slots.has(key)) return slots.get(key);
    const idx = Math.min(cols * rows - 1, next++);
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = col * cellW;
    const oy = row * cellH;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, cellW, cellH);
    ctx.clip();
    drawCell(ctx, ox, oy, cellW, cellH);
    ctx.restore();
    tex.needsUpdate = true;
    const padX = 2 / canvas.width;
    const padY = 2 / canvas.height;
    const uvRect = {
      u0: col / cols + padX,
      u1: (col + 1) / cols - padX,
      v0: 1 - (row + 1) / rows + padY,
      v1: 1 - row / rows - padY,
    };
    slots.set(key, uvRect);
    return uvRect;
  }
  function remapPlane(geo, r) {
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, r.u0 + uv.getX(i) * (r.u1 - r.u0), r.v0 + uv.getY(i) * (r.v1 - r.v0));
    }
    uv.needsUpdate = true;
    return geo;
  }
  return { tex, slotFor, remapPlane };
}

function drawTextCell(ctx, ox, oy, cw, ch, text, caption = '', color = '#334549') {
  const s = cw / 1024;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${Math.round(280 * s)}px Arial, sans-serif`;
  ctx.fillText(text, ox + cw * 0.5, oy + (caption ? 225 : 270) * s, 960 * s);
  if (caption) {
    ctx.font = `500 ${Math.round(38 * s)}px monospace`;
    ctx.fillText(caption, ox + cw * 0.5, oy + 420 * s, 920 * s);
  }
}

function drawGraphicCell(ctx, ox, oy, cw, ch, label, caption, background, foreground) {
  const s = cw / 1024;
  ctx.fillStyle = background;
  ctx.fillRect(ox, oy, cw, ch);
  ctx.fillStyle = foreground;
  ctx.fillRect(ox + 34 * s, oy + 32 * s, 956 * s, 8 * s);
  ctx.textAlign = 'left';
  ctx.font = `800 ${Math.round(280 * s)}px Arial, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillText(label, ox + 54 * s, oy + 235 * s, 700 * s);
  ctx.font = `600 ${Math.round(27 * s)}px monospace`;
  ctx.fillText(caption, ox + 60 * s, oy + 416 * s, 850 * s);
  ctx.font = `500 ${Math.round(19 * s)}px monospace`;
  ctx.fillText('GRIDLASH / COMBAT SYSTEMS', ox + 60 * s, oy + 466 * s, 700 * s);
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox + 828 * s, oy + 74 * s, 130 * s, 288 * s);
  ctx.clip();
  for (let i = -2; i < 8; i += 1) {
    ctx.beginPath();
    ctx.moveTo(ox + 790 * s, oy + i * 65 * s);
    ctx.lineTo(ox + 990 * s, oy + (i * 65 + 180) * s);
    ctx.lineTo(ox + 990 * s, oy + (i * 65 + 200) * s);
    ctx.lineTo(ox + 790 * s, oy + (i * 65 + 20) * s);
    ctx.fill();
  }
  ctx.restore();
}

function contactShadowTexture() {
  if (typeof document === 'undefined') return null;
  if (sharedContactTex) return sharedContactTex;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.shadowColor = '#000000';
  ctx.shadowBlur = 15;
  ctx.fillStyle = '#000000';
  ctx.fillRect(22, 22, 84, 84);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  sharedContactTex = markSharedTex(texture);
  return sharedContactTex;
}

function getCachedSurfaceSet(id, seed, texSize, detailMaps, anisotropy) {
  const key = `${id}:${texSize}:${detailMaps ? 1 : 0}`;
  let entry = surfaceCache.get(key);
  if (entry) {
    // Refresh LRU order & update anisotropy in place without recomputing pixels.
    surfaceCache.delete(key);
    surfaceCache.set(key, entry);
    setPbrAnisotropy(entry.wallPBR, anisotropy);
    setPbrAnisotropy(entry.floorPBR, anisotropy);
    setPbrAnisotropy(entry.treadPBR, anisotropy);
    return entry;
  }
  const wallPBR = wallSurfaceMaps(
    id === 'foundry' ? '#dedbd2' : id === 'relay' ? '#dcdde6' : id === 'citadel' ? '#cfdfe8' : '#d9dfdc',
    id === 'relay' ? '#a2a7bc' : id === 'citadel' ? '#7c9cb0' : '#9caab0',
    seed,
    texSize,
    detailMaps,
    anisotropy,
  );
  const floorPBR = floorSurfaceMaps(
    id === 'foundry' ? '#bab7ab' : id === 'relay' ? '#b9bed0' : id === 'citadel' ? '#9cb6c8' : '#aebbbd',
    id === 'relay' ? '#848ca6' : id === 'citadel' ? '#5f7e94' : '#7b8e93',
    seed + 19,
    texSize,
    detailMaps,
    anisotropy,
  );
  const treadPBR = treadSurfaceMaps(
    id === 'relay' ? '#c8c8ee' : id === 'grid' ? '#bfd2e4' : id === 'citadel' ? '#a6d2e6' : '#c4bdb1',
    id === 'relay' ? '#8c90b6' : id === 'citadel' ? '#5c8aa4' : '#7f93a4',
    seed + 37,
    texSize,
    detailMaps,
    anisotropy,
  );
  for (const pbr of [wallPBR, floorPBR, treadPBR]) {
    markSharedTex(pbr.map);
    markSharedTex(pbr.normalMap);
    markSharedTex(pbr.roughnessMap);
  }
  entry = { wallPBR, floorPBR, treadPBR };
  if (typeof document !== 'undefined') {
    if (surfaceCache.size >= 4) {
      const oldestKey = surfaceCache.keys().next().value;
      const oldest = surfaceCache.get(oldestKey);
      surfaceCache.delete(oldestKey);
      if (oldest) {
        for (const pbr of [oldest.wallPBR, oldest.floorPBR, oldest.treadPBR]) {
          pbr.map?.dispose();
          pbr.normalMap?.dispose();
          pbr.roughnessMap?.dispose();
        }
      }
    }
    surfaceCache.set(key, entry);
  }
  return entry;
}

/** Map meshes and collision solids share a world coordinate system. */
export function buildMap(scene, id = 'grid', opts = {}) {
  const texSize = opts.texSize ?? 256;
  const detailMaps = opts.useDetailMaps ?? true;
  const anisotropy = opts.anisotropy ?? 4;
  const selected = MAPS.find((map) => map.id === id) || MAPS[0];
  id = selected.id;
  const group = new THREE.Group();
  group.name = `map-${id}`;
  const colliders = [];
  const bounds = id === 'foundry' || id === 'citadel' ? 26 : 24;
  const depth = selected.depth;
  const seed = id === 'foundry' ? 307 : id === 'relay' ? 211 : id === 'citadel' ? 419 : 103;
  const { wallPBR, floorPBR, treadPBR } = getCachedSurfaceSet(id, seed, texSize, detailMaps, anisotropy);
  const alloyPBR = brushedAlloyMaps(detailMaps, anisotropy);
  const white = new THREE.MeshStandardMaterial({
    map: wallPBR.map,
    normalMap: wallPBR.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: wallPBR.roughnessMap,
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.08,
  });
  const light = new THREE.MeshStandardMaterial({
    color: 0xd5dfdf,
    normalMap: alloyPBR.normalMap,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: alloyPBR.roughnessMap,
    roughness: 0.78,
    metalness: 0.22,
  });
  const floor = new THREE.MeshStandardMaterial({
    map: floorPBR.map,
    normalMap: floorPBR.normalMap,
    normalScale: new THREE.Vector2(0.62, 0.62),
    roughnessMap: floorPBR.roughnessMap,
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.18,
  });
  const dark = new THREE.MeshStandardMaterial({
    color: id === 'relay' ? 0x2c2b4a : id === 'grid' ? 0x1d334c : id === 'citadel' ? 0x16293a : 0x293338,
    normalMap: alloyPBR.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: alloyPBR.roughnessMap,
    roughness: 0.85,
    metalness: 0.56,
  });
  const black = new THREE.MeshStandardMaterial({
    color: 0x122229,
    normalMap: alloyPBR.normalMap,
    normalScale: new THREE.Vector2(0.4, 0.4),
    roughnessMap: alloyPBR.roughnessMap,
    roughness: 0.78,
    metalness: 0.62,
  });
  const steel = new THREE.MeshStandardMaterial({
    color: 0x68808a,
    normalMap: alloyPBR.normalMap,
    normalScale: new THREE.Vector2(0.52, 0.52),
    roughnessMap: alloyPBR.roughnessMap,
    roughness: 0.72,
    metalness: 0.8,
  });
  const cyan = new THREE.MeshStandardMaterial({
    color: id === 'relay' ? 0xe4daf8 : 0x9cf8ff,
    emissive: id === 'relay' ? 0x9a78f0 : 0x18dcff,
    emissiveIntensity: id === 'relay' ? 1.72 : 2.35,
    roughness: 0.28,
  });
  const orange = new THREE.MeshStandardMaterial({
    color: 0xff8c18,
    normalMap: alloyPBR.normalMap,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: alloyPBR.roughnessMap,
    roughness: 0.82,
    metalness: 0.22,
  });
  const amber = new THREE.MeshStandardMaterial({
    color: 0xffd292,
    emissive: 0xff8a26,
    emissiveIntensity: 2.25,
    roughness: 0.32,
  });
  const blue = new THREE.MeshStandardMaterial({
    color: 0x4c94ff,
    emissive: 0x2072f0,
    emissiveIntensity: 1.35,
    roughness: 0.48,
  });
  const red = new THREE.MeshStandardMaterial({
    color: 0xf46470,
    emissive: 0xe0223a,
    emissiveIntensity: 1.25,
    roughness: 0.48,
  });
  const navy = new THREE.MeshStandardMaterial({
    color: 0x174494,
    normalMap: alloyPBR.normalMap,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: alloyPBR.roughnessMap,
    roughness: 0.85,
    metalness: 0.28,
  });
  const purple = new THREE.MeshStandardMaterial({
    color: 0x664ab4,
    normalMap: alloyPBR.normalMap,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: alloyPBR.roughnessMap,
    roughness: 0.85,
    metalness: 0.26,
  });
  const backdrop = new THREE.MeshStandardMaterial({
    color: id === 'relay' ? 0x8c94ae : id === 'foundry' ? 0x9b9d98 : 0x8eaaaf,
    roughness: 0.9,
    metalness: 0.05,
  });
  const backdropDark = new THREE.MeshStandardMaterial({
    color: id === 'relay' ? 0x727c99 : 0x6d888e,
    roughness: 0.85,
    metalness: 0.1,
  });
  const accent = id === 'foundry' ? amber : cyan;
  const allMaterials = [
    white,
    light,
    floor,
    dark,
    black,
    steel,
    cyan,
    orange,
    amber,
    blue,
    red,
    navy,
    purple,
    backdrop,
    backdropDark,
  ];
  group.userData.materials = allMaterials;
  group.userData.textures = [
    wallPBR.map,
    wallPBR.normalMap,
    wallPBR.roughnessMap,
    floorPBR.map,
    floorPBR.normalMap,
    floorPBR.roughnessMap,
    treadPBR.map,
    treadPBR.normalMap,
    treadPBR.roughnessMap,
    alloyPBR.normalMap,
    alloyPBR.roughnessMap,
  ].filter(Boolean);
  const contactShadows = [];
  const cellW = texSize >= 256 ? 512 : 256;
  const cellH = cellW >> 1;
  const textAtlas = createSignAtlas(2, 4, cellW, cellH, anisotropy);
  const graphicAtlas = createSignAtlas(2, 4, cellW, cellH, anisotropy);
  const textAtlasMat = textAtlas
    ? new THREE.MeshBasicMaterial({
        map: textAtlas.tex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      })
    : new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
  const graphicAtlasMat = graphicAtlas
    ? new THREE.MeshStandardMaterial({
        map: graphicAtlas.tex,
        color: 0xffffff,
        roughness: 0.78,
        metalness: 0.03,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      })
    : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0.03 });
  if (textAtlas) group.userData.textures.push(textAtlas.tex);
  if (graphicAtlas) group.userData.textures.push(graphicAtlas.tex);
  allMaterials.push(textAtlasMat, graphicAtlasMat);

  function box(x, y, z, w, h, d, material = white, solid = true) {
    const geometry = new THREE.BoxGeometry(w, h, d);
    // A two-meter tile on every face, regardless of the size of the block.
    const position = geometry.attributes.position;
    const normal = geometry.attributes.normal;
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i += 1) {
      const nx = normal.getX(i),
        ny = normal.getY(i);
      const px = position.getX(i),
        py = position.getY(i),
        pz = position.getZ(i);
      if (Math.abs(nx) > 0.5) uv.setXY(i, pz / 2, py / 2);
      else if (Math.abs(ny) > 0.5) uv.setXY(i, px / 2, pz / 2);
      else uv.setXY(i, px / 2, py / 2);
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = h > 0.15;
    mesh.receiveShadow = true;
    group.add(mesh);
    if (solid)
      colliders.push(
        new THREE.Box3(
          new THREE.Vector3(x - w / 2, y - h / 2, z - d / 2),
          new THREE.Vector3(x + w / 2, y + h / 2, z + d / 2),
        ),
      );
    return mesh;
  }
  function cylinder(x, y, z, radius, height, material = steel, segments = 12) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, segments), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    colliders.push(
      new THREE.Box3(
        new THREE.Vector3(x - radius, y - height / 2, z - radius),
        new THREE.Vector3(x + radius, y + height / 2, z + radius),
      ),
    );
    return mesh;
  }
  function sign(text, caption, x, y, z, width, height, rotation = 0, color = '#31464b') {
    const geo = new THREE.PlaneGeometry(width, height);
    if (textAtlas) {
      const rect = textAtlas.slotFor(`${text}|${caption}|${color}`, (ctx, ox, oy, cw, ch) =>
        drawTextCell(ctx, ox, oy, cw, ch, text, caption, color),
      );
      textAtlas.remapPlane(geo, rect);
    }
    const mesh = new THREE.Mesh(geo, textAtlasMat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotation;
    group.add(mesh);
    return mesh;
  }
  function graphicPanel(label, caption, x, y, z, width, height, rotation = 0, style = 'orange') {
    const palette =
      style === 'purple'
        ? ['#8376b5', '#edf0f6']
        : style === 'navy'
          ? ['#294d72', '#dce8e8']
          : ['#eda03b', '#283b49'];
    const geo = new THREE.PlaneGeometry(width, height);
    if (graphicAtlas) {
      const rect = graphicAtlas.slotFor(`${label}|${caption}|${style}`, (ctx, ox, oy, cw, ch) =>
        drawGraphicCell(ctx, ox, oy, cw, ch, label, caption, ...palette),
      );
      graphicAtlas.remapPlane(geo, rect);
    }
    const mesh = new THREE.Mesh(geo, graphicAtlasMat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotation;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }
  function floorSign(text, caption, x, z, width = 5, height = 2.5, rotation = 0, color = '#667f84') {
    const mesh = sign(text, caption, x, 0.012, z, width, height, 0, color);
    mesh.rotation.set(-Math.PI / 2, 0, rotation);
    return mesh;
  }
  // Pool the soft spill from strips on each surface into one draw call per color.
  const spills = new Map();
  function strip(x, y, z, w, h, d, material = accent) {
    const mesh = box(x, y, z, w, h, d, material, false);
    if (
      typeof document === 'undefined' ||
      (material !== cyan && material !== amber) ||
      Math.max(w, h, d) < 1.4
    )
      return mesh;
    const plane = new THREE.Object3D();
    plane.position.set(x, y, z);
    if (y < 0.05 || d > 0.25) {
      plane.rotation.x = -Math.PI / 2;
      plane.position.y += y < 0.05 ? 0.021 : -0.04;
      if (d > w) {
        plane.rotateZ(Math.PI / 2);
        plane.scale.set(d, 0.75, 1);
      } else plane.scale.set(w, Math.max(0.8, d * 1.7), 1);
    } else if (Math.abs(x) > bounds - 0.12) {
      plane.rotation.y = Math.PI / 2;
      plane.scale.set(d, 0.65, 1);
    } else if (h > w) {
      plane.rotation.z = Math.PI / 2;
      plane.scale.set(h, 0.84, 1);
    } else plane.scale.set(w, 0.65, 1);
    plane.updateMatrix();
    if (!spills.has(material)) spills.set(material, []);
    spills.get(material).push(plane.matrix);
    return mesh;
  }
  function cover(x, z, w, h, d, paint = white, lit = true) {
    contactShadows.push({ x, z, w: w + 1.7, d: d + 1.7 });
    box(x, h / 2, z, w, h, d, paint);
    box(x, 0.09, z, w + 0.1, 0.18, d + 0.1, dark, false);
    box(x, h + 0.035, z, w + 0.06, 0.07, d + 0.06, light, false);
    if (lit) {
      strip(x, h - 0.17, z + d / 2 + 0.015, w - 0.28, 0.035, 0.025);
      strip(x, h - 0.17, z - d / 2 - 0.015, w - 0.28, 0.035, 0.025);
    }
  }
  function vent(x, y, z, rotation = 0, width = 3.5, height = 2) {
    const parent = new THREE.Group();
    parent.position.set(x, y, z);
    parent.rotation.y = rotation;
    const backing = new THREE.Mesh(new THREE.BoxGeometry(width, height, 0.14), dark);
    parent.add(backing);
    for (let i = 0; i < 8; i += 1) {
      const louver = new THREE.Mesh(new THREE.BoxGeometry(width - 0.14, 0.035, 0.17), steel);
      louver.position.set(0, -height / 2 + ((i + 1) * height) / 9, 0.08);
      parent.add(louver);
    }
    group.add(parent);
  }
  function gateway(z, label, teamMaterial, rotation) {
    const facing = z < 0 ? 1 : -1;
    box(0, 2.15, z - facing * 0.02, 5.5, 4.3, 0.12, dark, false);
    strip(-2.52, 2.1, z + facing * 0.08, 0.05, 3.9, 0.04, teamMaterial);
    strip(2.52, 2.1, z + facing * 0.08, 0.05, 3.9, 0.04, teamMaterial);
    strip(0, 4.04, z + facing * 0.08, 5.08, 0.05, 0.04, teamMaterial);
    sign(label, 'DEPLOYMENT / SECTOR', 0, 2.45, z + facing * 0.1, 3.7, 1.8, rotation, '#b8cccf');
    for (let i = -2; i <= 2; i += 1) {
      box(i * 0.8, 0.014, z + facing * 1.5, 0.38, 0.02, 0.7, teamMaterial, false);
    }
  }
  function boundary() {
    box(0, -0.12, 0, bounds * 2 + 2, 0.24, depth * 2 + 2, floor, false);
    const height = 7.5;
    box(0, height / 2, -depth - 0.45, bounds * 2 + 1.8, height, 0.9);
    box(0, height / 2, depth + 0.45, bounds * 2 + 1.8, height, 0.9);
    box(-bounds - 0.45, height / 2, 0, 0.9, height, depth * 2);
    box(bounds + 0.45, height / 2, 0, 0.9, height, depth * 2);
    // Dark upper bands and fine light joints frame the arena, without visual noise.
    for (const side of [-1, 1]) {
      box(0, 7.4, side * (depth + 0.02), bounds * 2, 0.55, 0.12, dark, false);
      box(side * (bounds + 0.02), 7.4, 0, 0.12, 0.55, depth * 2, dark, false);
      strip(0, 7.08, side * (depth - 0.03), bounds * 2, 0.035, 0.025);
      strip(side * (bounds - 0.03), 7.08, 0, 0.025, 0.035, depth * 2);
      box(0, 0.18, side * (depth - 0.02), bounds * 2, 0.36, 0.08, dark, false);
      box(side * (bounds - 0.02), 0.18, 0, 0.08, 0.36, depth * 2, dark, false);
      // A pair of vertical buttresses makes long walls read architecturally.
      for (const offset of [-15, 15]) {
        box(offset, 3.75, side * (depth - 0.07), 0.5, 7.5, 0.22, light, false);
        box(side * (bounds - 0.07), 3.75, offset, 0.22, 7.5, 0.5, light, false);
      }
      const rotation = side < 0 ? Math.PI / 2 : -Math.PI / 2;
      vent(side * (bounds - 0.15), 4.4, 10, rotation, 4.2, 2.1);
      // Continuous low service lines along the perimeter.
      strip(side * (bounds - 1.2), 0.014, 0, 0.045, 0.02, depth * 2 - 3, steel);
      strip(0, 0.014, side * (depth - 1.2), bounds * 2 - 3, 0.02, 0.045, steel);
    }
    gateway(-depth + 0.03, 'RED', red, 0);
    gateway(depth - 0.03, 'BLUE', blue, Math.PI);
    floorSign('GRIDLASH', 'LIVE COMBAT SIMULATION', -13, depth - 4, 7, 3);
    floorSign(selected.name.split(' / ')[0], 'CALIBRATION ENVIRONMENT', 12, -depth + 4, 7, 3, Math.PI);
    // Sparse architectural silhouettes frame the open sky; all lie outside the arena.
    const skyline =
      id === 'relay'
        ? [
            [-17, -45, 8, 32, 7],
            [5, -55, 6, 43, 8],
            [23, -40, 10, 24, 8],
            [-42, -10, 7, 31, 11],
            [42, 9, 9, 28, 9],
            [-38, 23, 9, 20, 7],
            [14, 43, 11, 24, 8],
            [-8, 50, 7, 34, 8],
          ]
        : id === 'foundry'
          ? [
              [-19, -43, 13, 20, 9],
              [3, -49, 8, 31, 10],
              [22, -43, 12, 23, 8],
              [-43, -5, 11, 26, 13],
              [45, 12, 12, 24, 10],
              [-40, 25, 10, 18, 9],
              [12, 47, 15, 22, 10],
              [-8, 55, 8, 29, 8],
            ]
          : [
              [-18, -43, 9, 27, 8],
              [4, -53, 7, 36, 8],
              [24, -41, 10, 22, 9],
              [-42, -10, 8, 25, 11],
              [42, 12, 9, 31, 8],
              [-38, 22, 10, 20, 8],
              [14, 45, 11, 23, 8],
              [-8, 51, 7, 31, 9],
            ];
    skyline.forEach(([x, z, w, h, d], index) => {
      if (Math.abs(z) > 35) z += Math.sign(z) * (depth - bounds);
      box(x, h / 2, z, w, h, d, backdrop, false);
      box(x + w * 0.19, h + 1.05, z, w * 0.62, 2.1, d * 0.65, backdropDark, false);
      box(x - w * 0.22, h + 3, z + d * 0.12, 0.16, 5.7, 0.16, backdropDark, false);
      box(x, h * 0.66, z + d / 2 + 0.015, w + 0.12, 0.38, 0.05, backdropDark, false);
      box(x, h * 0.4, z + d / 2 + 0.015, w + 0.12, 0.24, 0.05, backdropDark, false);
      // Vertical service ribs provide scale without a busy window grid.
      box(x - w * 0.3, h * 0.62, z + d / 2 + 0.04, 0.2, h * 0.67, 0.1, backdropDark, false);
      if (index % 2 === 0) strip(x + w * 0.28, h * 0.73, z + d / 2 + 0.1, 0.07, h * 0.28, 0.04, accent);
    });
    // Two nearby service buildings anchor the distant skyline to the facility.
    for (const side of [-1, 1]) {
      box(side * (bounds + 6), 5.8, -depth - 5, 8, 11.6, 8, light, false);
      box(side * (bounds + 6), 11.65, -depth - 5, 8.3, 0.2, 8.3, dark, false);
      strip(side * (bounds + 6), 10.4, -depth - 0.95, 5.8, 0.04, 0.025);
    }
  }
  // Routes are authored once. Each walkable mesh adds its own collision surface.
  const sides = [-1, 1];
  const tread = new THREE.MeshStandardMaterial({
    map: treadPBR.map,
    normalMap: treadPBR.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: treadPBR.roughnessMap,
    roughness: 0.88,
    metalness: 0.28,
    color: 0xffffff,
  });
  allMaterials.push(tread);
  const paint = id === 'grid' ? navy : id === 'relay' ? purple : orange;
  const detail = (x, y, z, w, h, d, mat) => box(x, y, z, w, h, d, mat, false);
  function platform(x, z, w, d, h, solid = false) {
    const t = solid ? h : 0.48;
    box(x, h - t / 2, z, w, t, d, white);
    colliders.at(-1).deck = true;
    for (const s of sides) {
      const lip = h - 0.29;
      detail(x, lip, z + (s * d) / 2, w, 0.29, 0.038, dark);
      detail(x + (s * w) / 2, lip, z, 0.038, 0.29, d, dark);
      strip(x, lip, z + s * (d / 2 + 0.022), w - 0.35, 0.056, 0.016);
      detail(x + s * (w / 2 + 0.022), lip, z, 0.016, 0.056, d - 0.35, accent);
      detail(x, h + 0.006, z + s * (d / 2 - 0.14), w - 0.15, 0.012, 0.12, paint);
      detail(x + s * (w / 2 - 0.14), h + 0.006, z, 0.12, 0.012, d - 0.15, paint);
    }
    if (!solid) {
      contactShadows.push({ x, z, w: w * 1.36, d: d * 1.36 });
      detail(x, h - t - 0.01, z, w - 0.24, 0.025, d - 0.24, dark);
      for (const s of sides) strip(x, h - t - 0.036, z + s * (d / 2 - 0.45), w - 0.85, 0.018, 0.36);
    } else contactShadows.push({ x, z, w: w + 1.4, d: d + 1.4 });
  }
  // Start and end are the low and high ends along the named axis.
  function ramp(axis, across, start, end, width, h) {
    const alongX = axis === 'x',
      length = Math.abs(end - start),
      dir = Math.sign(end - start);
    const incline = h / length;
    const section = (offset, at, y, w, t, d, mat, solid = false) => {
      const along = start + (end - start) * at,
        cross = across + offset;
      return box(
        alongX ? along : cross,
        y,
        alongX ? cross : along,
        alongX ? d : w,
        t,
        alongX ? w : d,
        mat,
        solid,
      );
    };
    const body = section(0, 0.5, h / 2, width, h, length, tread, true);
    contactShadows.push({
      x: body.position.x,
      z: body.position.z,
      w: (alongX ? length : width) + 1.8,
      d: (alongX ? width : length) + 1.8,
    });
    const shape = colliders.at(-1);
    shape.slope = { axis, grade: dir * incline, start };
    const geo = body.geometry,
      p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const along = alongX ? p.getX(i) : p.getZ(i);
      if (p.getY(i) > 0) p.setY(i, dir * incline * along);
    }
    geo.computeVertexNormals();
    const line = (offset, at, w, d, mat, lift = 0.013) => {
      const part = section(offset, at, h * at + lift, w, 0.022, d * Math.hypot(1, incline), mat);
      part.rotation[alongX ? 'z' : 'x'] = (alongX ? dir : -dir) * Math.atan(incline);
    };
    for (const side of sides) {
      // Recessed side trim and inset service panels follow the same pitch.
      const offset = side * (width / 2 + 0.009);
      section(offset, 0.5, 0.078, 0.028, 0.15, length - 0.1, dark);
      const trim = section(
        offset,
        0.56,
        h * 0.56 - 0.21,
        0.03,
        0.24,
        length * 0.86 * Math.hypot(1, incline),
        paint,
      );
      trim.rotation[alongX ? 'z' : 'x'] = (alongX ? dir : -dir) * Math.atan(incline);
      section(offset, 0.86, h * 0.36, 0.04, h * 0.48, length * 0.21, dark);
      for (let tick = 0; tick < 7; tick++)
        section(offset + side * 0.025, 0.79 + tick * 0.022, h * 0.36, 0.025, h * 0.33, 0.072, steel);
      section(offset + side * 0.026, 0.86, h * 0.56, 0.025, 0.038, length * 0.18, accent);
      line(side * (width / 2 - 0.19), 0.5, 0.36, length, dark);
      line(side * (width / 2 - 0.19), 0.5, 0.065, length - 0.1, accent, 0.031);
      line(side * (width / 2 - 0.51), 0.5, 0.075, length, paint);
      for (let i = 0; i < 5; i++) line(side * (width / 2 - 0.77), 0.12 + i * 0.19, 0.32, 0.105, paint);
    }
    // Two broad inset chevrons at the foot of each incline.
    for (const at of [0.16, 0.27])
      for (const side of sides) {
        const marking = section(side * 0.35, at, h * at + 0.027, 0.81, 0.022, 0.14, paint);
        marking.rotation[alongX ? 'z' : 'x'] = (alongX ? dir : -dir) * Math.atan(incline);
        if (alongX) marking.rotateY(Math.PI / 2);
        marking.rotateY(side * dir * 0.48 * (alongX ? -1 : 1));
      }
  }
  function parapet(x, z, w, d, y, mat = paint, height = 1.05) {
    box(x, y + height / 2, z, w, height, d, mat);
    detail(x, y + height - 0.03, z, w + 0.045, 0.065, d + 0.045, light);
    for (const side of sides) detail(x, y + 0.22, z + (side * d) / 2, w - 0.16, 0.05, 0.04, accent);
  }
  function ring(radius, y, tube, mat, arc = 2 * Math.PI, rotation = 0) {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 6, 32, arc), mat);
    mesh.rotation.set(Math.PI / 2, 0, rotation);
    mesh.position.y = y;
    group.add(mesh);
    return mesh;
  }
  function gridRoutes() {
    // One continuous east-west crossing with four approaches and a clear underpass.
    const h = 3.6;
    platform(0, 0, 18, 4.6, h);
    for (const side of sides) {
      const x = side * 12;
      platform(x, 0, 6, 10, h);
      cover(side * 4.8, 0, 1.65, h - 0.48, 2.2, navy, false);
      cover(side * 17, 0, 2.8, 4.6, 6, navy, false);
      parapet(side * 14.55, 0, 0.68, 5.4, h, navy, 1.36);
      for (const s of sides) {
        ramp('z', x, s * 15, s * 5, 4.6, h);
        cover(side * 17.6, s * 11.5, 3, 2.55, 3.1);
        graphicPanel(
          side < 0 ? 'A' : 'B',
          'UPPER DECK / 01',
          side * 17.6,
          1.32,
          s * 13.065,
          2.82,
          1.9,
          s > 0 ? 0 : Math.PI,
          'navy',
        );
        cover(side * 5.5, s * 16, 4, 1.15, 1.6, dark);
        const pier = side * 13.85;
        box(pier, 1.53, s * 3.85, 1.15, 3.06, 1.1, navy);
        strip(pier, 1.52, s * 4.416, 0.065, 2.42, 0.025);
        strip(side * 4.8, 1.55, s * 1.115, 0.09, 2.76, 0.025);
        parapet(side * 6.5, s * 1.98, 3, 0.52, h);
        // Open rectangular calibration frames on the upper crossing.
        box(side * 5.15, h + 2.24, s * 1.79, 0.45, 4.48, 0.55, navy);
        detail(side * 5.15, h + 2.12, s * 2.08, 0.085, 3.65, 0.03, cyan);
        detail(side * 8.1, 0.012, s * 10.2, 0.085, 0.018, 12.4, navy);
        for (let i = 0; i < 7; i++)
          detail(side * 7.81, 0.012, s * (5 + i * 1.7), i % 3 === 0 ? 0.54 : 0.23, 0.018, 0.084, navy);
      }
      box(0, h + 4.45, side * 1.79, 10.76, 0.55, 0.56, navy);
      strip(0, h + 4.15, side * 1.79, 9.75, 0.04, 0.29);
      graphicPanel('01', 'SKYBRIDGE', 0, h + 4.42, side * 2.086, 3.25, 1.13, side > 0 ? 0 : Math.PI, 'navy');
      // Painted axis lines and a service hatch frame each entrance.
      for (const s of sides) {
        detail(side * 3.7, 0.012, s * 11.4, 0.08, 0.021, 8.3, navy);
        detail(side * 2.66, 0.012, s * 15.5, 2, 0.021, 0.08, navy);
        for (let i = 0; i < 5; i++)
          detail(side * (2.2 + i * 0.31), 0.012, s * 7.25, 0.14, 0.018, 0.62, navy).rotation.y = -0.48;
        detail(side * 4.8, 2.5, s * 1.13, 1.16, 0.36, 0.055, dark);
        for (let i = -2; i <= 2; i++) detail(side * 4.8 + i * 0.16, 2.5, s * 1.17, 0.065, 0.24, 0.025, steel);
      }
      // Tiered observation galleries beyond the perimeter.
      for (const s of sides) {
        const cx = s * 13,
          cz = side * (depth + 1.65);
        detail(cx, 8, cz, 13, 3.7, 3.2, white);
        detail(cx, 8.38, cz - side * 1.65, 12.4, 1.45, 0.22, navy);
        detail(cx, 9.43, cz - side * 1.78, 13, 0.32, 0.95, light);
        strip(cx, 9.21, cz - side * 1.98, 12.3, 0.07, 0.12);
        for (let i = -3; i <= 3; i++) detail(cx + i * 1.62, 8.38, cz - side * 1.82, 0.11, 1.55, 0.14, steel);
      }
    }
  }
  function relayRoutes() {
    // A suspended annulus. Ramps enter tangentially in a pinwheel pattern.
    const h = 3.55;
    for (const side of sides) {
      platform(0, side * 5.25, 14, 3.5, h);
      platform(side * 5.25, 0, 3.5, 7, h);
      ramp('x', -side * 3, side * 17, side * 7, 3.8, h);
      ramp('z', -side * 4.4, side * 16, side * 7, 3.6, h);
      parapet(side * 3.8, side * 6.72, 4.25, 0.46, h, purple);
      parapet(side * 6.7, side * 2.2, 0.46, 3.4, h, dark);
      for (const s of sides) {
        const px = side * 5.84,
          pz = s * 5.85;
        box(px, 1.53, pz, 0.82, 3.06, 0.82, dark);
        strip(px, 1.54, pz + s * 0.43, 0.055, 2.46, 0.04);
        detail(px, 2.83, pz, 1.45, 0.42, 1.4, steel);
        // Height markers on the reactor corners.
        detail(side * 2.56, 4.2, s * 2.56, 0.46, 8.3, 0.46, dark);
        strip(side * 2.56, 4.23, s * 2.81, 0.1, 7.85, 0.035);
      }
      // Hang each outside quadrant from the perimeter buttresses.
      for (const s of sides) {
        const beam = detail(side * 12.6, 10.51, s * 12.6, 18.1, 0.38, 0.5, dark);
        beam.rotation.y = (-side * s * Math.PI) / 4;
        detail(side * 19.85, 9.14, s * 19.85, 0.14, 2.82, 0.14, steel);
        detail(side * 21.95, 9.68, s * 21.95, 4.5, 2.05, 4.5, purple);
        detail(side * 21.95, 8.56, s * 21.95, 4.43, 0.16, 4.43, cyan);
        detail(side * 23.48, 4.34, s * 23.48, 1, 8.65, 1, dark);
      }
      const z = side * (depth + 0.75);
      detail(0, 8.76, z, 19, 3, 1.5, purple);
      for (let i = -5; i <= 5; i++) {
        const rise = 2.5 + Math.cos(i * 0.64);
        detail(i * 1.6, 8 + rise / 2, z - 0.84 * side, 0.92, rise, 0.5, dark);
        detail(i * 1.6, 8 + rise / 2, z - 1.11 * side, 0.13, rise - 0.38, 0.05, cyan);
      }
    }
    // A luminous coil, ceramic housing and staggered alignment rings.
    for (let i = 0; i < 22; i++) {
      const a = (i * Math.PI) / 11;
      const fin = detail(
        Math.cos(a) * 2.38,
        8.12,
        Math.sin(a) * 2.38,
        0.4,
        3.12,
        0.54,
        i % 2 ? purple : dark,
      );
      fin.rotation.y = -a;
    }
    for (const y of [6.94, 7.32, 8.94, 9.34]) ring(2.67, y, 0.08, cyan);
    ring(2.63, 9.76, 0.24, dark);
    ring(3.12, 10.07, 0.055, cyan);
    const rotor = ring(3.7, 10.28, 0.115, cyan, Math.PI * 1.36);
    rotor.userData.moving = true;
    group.userData.rotor = rotor;
    // Counter-rotating inner containment halo + translucent pulsing plasma core column!
    const rotor2 = ring(2.96, 8.15, 0.075, cyan, Math.PI * 1.12, 0.7);
    rotor2.userData.moving = true;
    group.userData.rotor2 = rotor2;
    const coreMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: { uTime: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `
        uniform float uTime;
        varying vec2 vUv;
        void main(){
          float band = 0.6 + 0.4 * sin(vUv.y * 42.0 - uTime * 5.2);
          float pulse = 0.75 + 0.25 * sin(uTime * 2.8);
          float edge = smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.82, 1.0, vUv.y));
          vec3 col = mix(vec3(0.55, 0.36, 1.65), vec3(0.32, 1.45, 1.95), band * 0.55);
          gl_FragColor = vec4(col * band * pulse * edge, 0.42 * edge * band);
        }`,
    });
    const coreBeam = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 3.6, 20, 1, true), coreMat);
    coreBeam.position.set(0, 8.15, 0);
    coreBeam.userData.moving = true;
    group.add(coreBeam);
    group.userData.reactorCore = coreMat;
    allMaterials.push(coreMat);
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI) / 2 + 0.09;
      ring(8.95, 10.5, 0.21, purple, 1.36, angle);
      ring(8.95, 10.27, 0.057, cyan, 1.36, angle);
      ring(9.56, 0.016, 0.027, purple, 1.34, angle);
      ring(9.76, 0.016, 0.021, dark, 0.59, angle);
    }
  }
  function foundryRoutes() {
    const h = 3.25;
    platform(0, 0, 8.8, 3.4, h);
    for (const side of sides) {
      const x = side * 6.4;
      platform(x, 0, 4, 16, h, true);
      platform(side * 16, 0, 5.2, 19, 1.9, true);
      parapet(x, -side * 3.85, 3.4, 0.76, h, dark);
      parapet(side * 17.94, 0, 0.92, 7, 1.9, orange, 1.25);
      for (const s of sides) {
        ramp('z', x, s * 17, s * 8, 4, h);
        ramp('z', side * 16, s * 16, s * 9.5, 4.1, 1.9);
        cover(side * 21, s * 11, 3.8, 2.65, 3.4, dark);
        graphicPanel('03', 'CASTING / 03', side * 21, 1.45, s * 12.72, 3.49, 2.1, s > 0 ? 0 : Math.PI);
        cover(side * 11.5, s * 20, 2.5, 1.3, 1.4, dark);
        // Warm illuminated service ducts along the central underpass.
        for (let i = 0; i < 3; i++) {
          const pipe = detail(
            side * 4.36,
            1.74 + i * 0.21,
            s * 4.4,
            0.14,
            0.12,
            6.8,
            i === 1 ? orange : steel,
          );
          pipe.castShadow = false;
        }
        detail(side * 4.32, 1.43, s * 4.4, 0.16, 0.04, 6.8, amber);
        for (const dz of [2.65, 6.15]) detail(side * 4.31, 1.84, s * dz, 0.17, 1.05, 0.14, dark);
        graphicPanel(
          'F' + (side > 0 ? '2' : '1'),
          'TRANSFER LINE',
          side * 8.42,
          1.69,
          s * 4,
          4.8,
          2,
          side > 0 ? Math.PI / 2 : -Math.PI / 2,
        );
        // Crane rail supports and diagonal gussets.
        box(side * 19.5, 4.2, s * 7.5, 0.82, 8.4, 0.82, steel);
        detail(side * 19.5, 1, s * 7.5, 0.9, 2, 0.9, orange);
        detail(side * 18.32, 6.56, s * 7.5, 0.33, 3.8, 0.49, dark).rotation.z = -side * 0.74;
      }
      const z = side * 7.5;
      for (const y of [7.48, 9.39]) detail(0, y, z, 40, 0.42, 1.12, dark);
      for (let i = -8; i <= 8; i++)
        detail(i * 2.28, 8.44, z, 0.23, 2.94, 0.46, orange).rotation.z = (i % 2 ? 1 : -1) * 0.91;
      strip(0, 7.24, z, 36, 0.05, 0.45, amber);
      const trolley = side * 11;
      detail(trolley, 8.55, z, 5.1, 2.64, 2.14, orange);
      graphicPanel('03', 'HOIST / 03', trolley, 8.55, z + side * 1.09, 4.88, 2.33, side > 0 ? 0 : Math.PI);
      for (const s of sides) {
        detail(trolley + s * 1.48, 6.04, z, 0.11, 2.6, 0.11, black);
        detail(side * 14, 11, s * (depth + 5), 5.8, 22, 6.4, steel);
        for (let i = 0; i < 4; i++)
          detail(side * 14, 12 + i * 2.7, s * (depth + 5), 6, 0.58, 6.6, i % 2 ? dark : orange);
        detail(side * 14, 22, s * (depth + 5), 6.1, 0.4, 6.7, amber);
      }
      detail(trolley, 4.8, z, 4.1, 0.5, 1.16, orange);
      for (let i = -4; i <= 4; i++)
        detail(trolley + i * 0.42, 4.8, z + side * 0.585, 0.18, 0.57, 0.025, black).rotation.z = -0.53;
      detail(trolley, 4.49, z, 3.85, 0.12, 1.06, amber);
      strip(side * 3.63, 0.017, 0, 0.085, 0.025, 40, orange);
      for (let i = -12; i <= 12; i++)
        detail(side * 3.32, 0.014, i * 1.55, 0.48, 0.018, 0.12, steel).rotation.y = 0.55;
      cylinder(side * 10, 4, -2, 0.24, 8, steel);
      cylinder(side * 10, 4, 2, 0.24, 8, steel);
      // Long roof lanterns mark the openings over the machine banks.
      detail(x, 9.75, 0, 1.2, 0.28, 21, dark);
      detail(x, 9.57, 0, 0.32, 0.09, 20.8, amber);
    }
  }

  function citadelRoutes() {
    const h = 3.4;
    // Central cryo-obsidian telemetry spire deck with walkable underpass (solid = false -> open deck!).
    platform(0, 0, 12, 12, h, false);
    // Four symmetrical wide ramps climbing straight onto the central deck from N/S/E/W!
    for (const s of sides) {
      ramp('z', 0, s * 14.5, s * 6, 4.2, h);
      ramp('x', 0, s * 14.5, s * 6, 4.2, h);
      // Four outer glowing sky-arch corner buttresses framing the telemetry spire.
      for (const sx of sides) {
        box(sx * 5.4, h + 1.9, s * 5.4, 0.85, 3.8, 0.85, dark);
        strip(sx * 5.4, h + 1.9, s * 5.86, 0.14, 3.4, 0.05, cyan);
        parapet(sx * 4.2, s * 5.75, 2.2, 0.42, h, dark, 0.85);
      }
      // Elevated frosted observation side balconies (y = 2.2) with crisp north/south access ramps!
      const bx = s * 19;
      platform(bx, 0, 5.2, 14, 2.2, false);
      parapet(s * 16.65, 0, 0.45, 6.2, 2.2, navy, 0.92);
      for (const sz of sides) {
        ramp('z', bx, sz * 14.5, sz * 7, 4.1, 2.2);
        // Sculpted cryo cover pillars + tall perimeter beacon monoliths.
        cover(s * 11.2, sz * 11.2, 2.6, 2.4, 2.6, navy);
        strip(s * 11.2, 1.35, sz * 12.53, 0.12, 2.1, 0.05, cyan);
        cover(s * 11.8, sz * 18.8, 3.4, 1.15, 1.6, dark);
        graphicPanel('04', 'CRYO / SPIRE', s * 22.8, 1.75, sz * 17, 3.6, 2.2, sz > 0 ? 0 : Math.PI, 'navy');
        // Towering distant glacial spire monoliths outside arena walls.
        detail(s * 22, 13, sz * (depth + 7), 4.6, 26, 4.6, backdropDark);
        detail(s * 22, 19, sz * (depth + 7), 4.8, 0.45, 4.8, cyan);
        detail(s * 10, 9.5, sz * (depth + 6.5), 3.4, 19, 3.4, backdrop);
      }
      strip(s * 19, 2.24, 0, 0.08, 0.03, 12.5, cyan);
    }
    // Floating overhead rotating orbital telemetry halo ring (zero collision, animated in render()!).
    const orbital = new THREE.Group();
    orbital.position.set(0, 12.2, 0);
    orbital.userData.moving = true;
    const outerHalo = new THREE.Mesh(new THREE.TorusGeometry(9.2, 0.24, 6, 36), steel);
    outerHalo.rotation.x = Math.PI / 2;
    outerHalo.userData.moving = true;
    const innerGlow = new THREE.Mesh(new THREE.TorusGeometry(8.8, 0.09, 6, 36), cyan);
    innerGlow.rotation.x = Math.PI / 2;
    innerGlow.userData.moving = true;
    const arcAccent = new THREE.Mesh(new THREE.TorusGeometry(6.4, 0.075, 6, 28, Math.PI * 1.25), amber);
    arcAccent.rotation.x = Math.PI / 2;
    arcAccent.position.y = -0.8;
    arcAccent.userData.moving = true;
    orbital.add(outerHalo, innerGlow, arcAccent);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.4, 2.2), dark);
      fin.position.set(Math.cos(a) * 9.2, 0.2, Math.sin(a) * 9.2);
      fin.rotation.y = -a + Math.PI / 2;
      fin.userData.moving = true;
      orbital.add(fin);
    }
    group.add(orbital);
    group.userData.orbitalRing = orbital;
    // Upper glowing crown pylon centered high above the deck (pure landmark, clears jump headroom).
    const crown = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.06, 6, 28), cyan);
    crown.rotation.x = Math.PI / 2;
    crown.position.set(0, 7.6, 0);
    group.add(crown);
  }

  boundary();

  const spawns = staging(id, 1).slice(0, 4);
  const botSpawns = staging(id, -1);
  const stations = [];
  for (const side of sides) {
    const z = side * (depth - 10);
    const facing = side > 0 ? 0 : Math.PI;
    const lane = id === 'grid' ? 12 : id === 'relay' ? 13 : 15;
    const color = id === 'grid' || id === 'citadel' ? navy : id === 'relay' ? purple : orange;
    const panel = id === 'grid' || id === 'citadel' ? 'navy' : id === 'relay' ? 'purple' : 'orange';
    // A covered side route and an open sprint lane at each end.
    const flank = side * lane;
    const h = id === 'foundry' || id === 'citadel' ? 3.4 : 3;
    platform(flank, z, 6, 5, h);
    ramp('x', z, side * (lane - 11), side * (lane - 3), 4, h);
    parapet(flank, z - side * 2.24, 3, 0.45, h, color, 0.92);
    for (const edge of [-1, 1]) {
      cover(flank + edge * 2.44, z, 0.85, h - 0.48, 1.12, color, false);
      strip(flank + edge * 2.44, 1.26, z + side * 0.58, 0.07, 2, 0.04);
    }
    const block = -side * (id === 'foundry' || id === 'citadel' ? 12 : 10);
    cover(block, z, 5.4, id === 'relay' ? 4.7 : 3.3, 2.6, color);
    graphicPanel(
      side > 0 ? 'A' : 'B',
      'TRANSIT / ' + id.toUpperCase(),
      block,
      1.63,
      z + side * 1.315,
      4.55,
      2.3,
      facing,
      panel,
    );
    cover(-side * 4.5, z - side * 2, 3.1, 1.15, 1.5, dark);
    cover(-side * (bounds - 5), z + side * 1.6, 3.2, 1.85, 3.5, white);
    for (const edge of sides) {
      detail(edge * (bounds - 0.21), 3.72, z, 0.42, 7.45, 1.34, dark);
      strip(edge * (bounds - 0.44), 3.76, z, 0.05, 6.1, 0.16);
      strip(edge * 1.4, 0.018, z + side * 3, 0.045, 0.012, 6);
    }
    if (id === 'foundry') {
      detail(0, 7.3, z, bounds * 2, 0.5, 0.92, dark);
      strip(0, 7.025, z, 2 * bounds - 0.7, 0.03, 0.3);
      for (let i = -6; i <= 6; i++) detail(i * 3, 6.95, z, 0.55, 0.5, 1.2, orange);
    }
    // Repeat the pickup language on both approaches.
    const station = (kind, x, along, y = 0) => stations.push({ kind, x: x * side, y, z: along * side });
    station('health', -6, depth - 10);
    station('speed', -1.85, depth - 8.8);
    station('pad', id === 'foundry' || id === 'citadel' ? -16.6 : -15, depth - 11);
    station(
      'pad',
      id === 'grid' ? 7 : id === 'relay' ? 1 : id === 'citadel' ? 8.6 : 2.3,
      id === 'grid' ? 4 : id === 'relay' ? 9 : id === 'citadel' ? 8.6 : 7,
    );
    station(
      'health',
      id === 'grid' ? 10.4 : id === 'relay' ? 4.75 : id === 'citadel' ? 3.5 : 6.4,
      id === 'grid' ? 2.9 : id === 'relay' ? -4.85 : id === 'citadel' ? 3.5 : 3.5,
      id === 'grid' ? 3.6 : id === 'relay' ? 3.55 : id === 'citadel' ? 3.4 : 3.25,
    );
    station('speed', -19, id === 'foundry' ? 6 : id === 'citadel' ? 0 : 9, id === 'citadel' ? 2.2 : 0);
  }
  let patrolPoints;
  if (id === 'grid') {
    gridRoutes();
    cover(0, 0, 5.3, 1.1, 1.8, orange);
    graphicPanel('01', 'THE PROVING GROUND', -bounds + 0.14, 4.0, -6, 6.4, 3.2, Math.PI / 2, 'navy');
    graphicPanel('01', 'THE PROVING GROUND', bounds - 0.14, 4.0, -6, 6.4, 3.2, -Math.PI / 2, 'navy');
    floorSign('+', '', 0, 6, 3, 1.5, 0, '#729598');
    floorSign('+', '', 0, -6, 3, 1.5, 0, '#729598');
    patrolPoints = [
      [10.4, 3.6, 2.9],
      [-10.4, 3.6, -2.9],
      [0, 0, 9],
      [0, 0, -9],
      [-7, 0, 0],
      [7, 0, 0],
      [-20, 0, 0],
      [20, 0, 0],
      [-10, 0, 16],
      [10, 0, -16],
      [-10, 0, -16],
      [10, 0, 16],
    ];
  } else if (id === 'relay') {
    relayRoutes();
    // A square reactor keeps collision predictable; the illuminated ring supplies the silhouette.
    cover(0, 0, 5.4, 6.4, 5.4, purple, false);
    box(0, 6.5, 0, 6.1, 0.25, 6.1, light, false);
    for (const side of [-1, 1]) {
      strip(side * 2.715, 3.25, 0, 0.035, 4.9, 0.12, cyan);
      strip(0, 3.25, side * 2.715, 0.12, 4.9, 0.035, cyan);
      sign('02', 'RELAY / CORE', 0, 3.6, side * 2.725, 3.6, 1.8, side > 0 ? 0 : Math.PI, '#bdcfd3');
      // These staggered wings create two L-shaped approaches with a center crossover.
      cover(side * 10.5, side * 7.5, 8, 3.4, 2.3);
      cover(side * 13.4, side * 3.3, 2.2, 3.4, 6.1);
      cover(side * 12, -side * 12.2, 3.2, 2.0, 5.4);
      cover(side * 4.5, side * 17.5, 3.5, 1.15, 1.6, dark);
      cover(side * 20.4, -side * 2, 1.6, 4.8, 2.7, purple);
      graphicPanel(
        'R',
        'RELAY ACCESS / 02',
        side * 10.5,
        1.8,
        side * 8.665,
        6.9,
        2.5,
        side > 0 ? 0 : Math.PI,
        'purple',
      );
      strip(side * 20.4, 2.5, -side * 2 + 1.37, 0.04, 4, 0.025, cyan);
      floorSign(side > 0 ? 'A' : 'B', 'RELAY ACCESS', side * 11, -side * 4.6, 4, 2, side > 0 ? 0 : Math.PI);
      strip(side * 8, 0.016, -side * 12.5, 0.055, 0.025, 7, cyan);
      strip(side * 4.8, 0.016, -side * 9, 4.4, 0.025, 0.055, cyan);
    }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(4.45, 0.095, 6, 32), steel);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 7.55;
    ring.castShadow = true;
    group.add(ring);
    const innerRing = new THREE.Mesh(new THREE.TorusGeometry(4.45, 0.065, 6, 32), cyan);
    innerRing.rotation.x = Math.PI / 2;
    innerRing.position.y = 7.44;
    group.add(innerRing);
    const crown = new THREE.Mesh(new THREE.TorusGeometry(3.65, 0.035, 6, 28, Math.PI * 1.5), cyan);
    crown.rotation.set(Math.PI / 2, 0, Math.PI / 4);
    crown.position.y = 8.15;
    group.add(crown);
    graphicPanel('02', 'RELAY / DISTRIBUTION', -bounds + 0.14, 4.0, -6, 6.4, 3.2, Math.PI / 2, 'purple');
    graphicPanel('02', 'RELAY / DISTRIBUTION', bounds - 0.14, 4.0, -6, 6.4, 3.2, -Math.PI / 2, 'purple');
    floorSign('R', 'DISTRIBUTION NODE', 0, 10, 5, 2.5);
    patrolPoints = [
      [4.75, 3.55, -4.85],
      [-4.75, 3.55, 4.85],
      [0, 0, 12],
      [0, 0, -12],
      [7, 0, 0],
      [-7, 0, 0],
      [18, 0, 13],
      [-18, 0, -13],
      [19, 0, -11],
      [-19, 0, 11],
      [2, 0, -10],
      [-2, 0, 10],
    ];
  } else if (id === 'citadel') {
    citadelRoutes();
    floorSign('04', 'TELEMETRY / SPIRE', 0, 17.5, 4, 2, 0, '#5a8ea8');
    floorSign('04', 'TELEMETRY / SPIRE', 0, -17.5, 4, 2, Math.PI, '#5a8ea8');
    graphicPanel('04', 'CITADEL / HIGH ALTITUDE', -bounds + 0.14, 4.0, -6, 6.4, 3.2, Math.PI / 2, 'navy');
    graphicPanel('04', 'CITADEL / HIGH ALTITUDE', bounds - 0.14, 4.0, -6, 6.4, 3.2, -Math.PI / 2, 'navy');
    patrolPoints = [
      [0, 3.4, 0],
      [-19, 2.2, 0],
      [19, 2.2, 0],
      [0, 0, 17],
      [0, 0, -17],
      [-12, 0, 16],
      [12, 0, -16],
      [12, 0, 16],
      [-12, 0, -16],
      [-23, 0, 0],
      [23, 0, 0],
      [0, 0, 0],
    ];
  } else {
    foundryRoutes();
    cover(-1.7, 11.2, 2.4, 1.08, 1.7, dark);
    cover(1.7, -11.2, 2.4, 1.08, 1.7, dark);
    floorSign('03', 'CLEARANCE / 7.4 M', 0, 1, 5, 2.5, 0, '#73898c');
    graphicPanel('03', 'FOUNDRY / HIGH VOLTAGE', -bounds + 0.14, 4.0, -6, 6.4, 3.2, Math.PI / 2);
    graphicPanel('03', 'FOUNDRY / HIGH VOLTAGE', bounds - 0.14, 4.0, -6, 6.4, 3.2, -Math.PI / 2);
    patrolPoints = [
      [-6.4, 3.25, -3.5],
      [6.4, 3.25, 3.5],
      [16, 1.9, 6],
      [-16, 1.9, -6],
      [0, 0, 5],
      [0, 0, -5],
      [0, 0, 16],
      [0, 0, -16],
      [13, 0, 0],
      [-13, 0, 0],
      [22, 0, 14],
      [-22, 0, -14],
      [13, 0, 18],
      [-13, 0, -18],
    ];
  }

  // One instanced transparent draw for soft contact occlusion under every cover block.
  for (const [mat, transforms] of spills) {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 64;
    const ctx = c.getContext('2d'),
      g = ctx.createLinearGradient(0, 0, 0, 64);
    for (const [t, v] of [
      [0, 0],
      [0.28, 0.09],
      [0.44, 0.45],
      [0.5, 1],
      [0.56, 0.45],
      [0.72, 0.09],
      [1, 0],
    ])
      g.addColorStop(t, 'rgba(255,255,255,' + v + ')');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 16, 64);
    const texture = new THREE.CanvasTexture(c);
    const spill = new THREE.MeshBasicMaterial({
      map: texture,
      color: mat === cyan ? (id === 'relay' ? 0xaa75ff : 0x13eaff) : 0xff8a24,
      opacity: 0.56,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    spill.forceSinglePass = true;
    const glows = new THREE.InstancedMesh(new THREE.PlaneGeometry(), spill, transforms.length);
    transforms.forEach((m, i) => glows.setMatrixAt(i, m));
    group.add(glows);
    allMaterials.push(spill);
  }
  const shadowTexture = contactShadowTexture();
  const shadowMaterial = new THREE.MeshBasicMaterial({
    map: shadowTexture,
    color: id === 'relay' ? 0x0e0a26 : id === 'foundry' ? 0x0e1922 : 0x0e1e36,
    transparent: true,
    opacity: 0.39,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    toneMapped: false,
  });
  const shadows = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1),
    shadowMaterial,
    contactShadows.length,
  );
  const shadowTransform = new THREE.Object3D();
  contactShadows.forEach(({ x, z, w, d }, index) => {
    shadowTransform.position.set(x, 0.006, z);
    shadowTransform.rotation.set(-Math.PI / 2, 0, 0);
    shadowTransform.scale.set(w, d, 1);
    shadowTransform.updateMatrix();
    shadows.setMatrixAt(index, shadowTransform.matrix);
  });
  shadows.instanceMatrix.needsUpdate = true;
  shadows.userData.contactShadows = true;
  shadows.renderOrder = 1;
  group.add(shadows);
  allMaterials.push(shadowMaterial);
  group.userData.textures.push(shadowTexture);

  // Strategic non-shadowed local sci-fi accent lights bathe nearby architecture, weapons & bots in colored glow,
  // plus living animated arena elements (drifting atmosphere particles, skyline shuttles, forge hoist & core pulses).
  if (typeof document !== 'undefined') {
    const atmosphere = buildAtmosphere(id, bounds, depth);
    group.add(atmosphere);
    group.userData.atmosphere = atmosphere;
    allMaterials.push(atmosphere.material);
  }
  const accentLights = [];
  const addAccentLight = (light) => {
    accentLights.push(light);
    group.add(light);
    return light;
  };
  group.userData.accentLights = accentLights;
  if (id === 'relay') {
    const core = addAccentLight(new THREE.PointLight(0x8e72e8, 15, 22, 1.7));
    core.position.set(0, 5.4, 0);
    group.userData.pulseLights = [{ light: core, base: 15, amp: 3.2, freq: 2.6 }];
    for (const sz of [-6.8, 6.8]) {
      const cyanFill = addAccentLight(new THREE.PointLight(0x4ccce8, 8, 16, 1.8));
      cyanFill.position.set(0, 2.8, sz);
    }
  } else if (id === 'foundry') {
    const pulseLights = [];
    for (const [lx, ly, lz, inten, freq] of [
      [0, 6.2, 0, 22, 3.4],
      [-11, 5.4, 7.5, 18, 2.7],
      [11, 5.4, -7.5, 18, 2.9],
    ]) {
      const lamp = addAccentLight(new THREE.PointLight(0xff9636, inten, 24, 1.7));
      lamp.position.set(lx, ly, lz);
      pulseLights.push({ light: lamp, base: inten, amp: 2.8, freq });
    }
    group.userData.pulseLights = pulseLights;
    // Animated overhead molten-crucible gantry trolley mounted directly on the -Z overhead crane truss (zero collision!).
    const hoist = new THREE.Group();
    hoist.position.set(0, 7.38, -7.5);
    hoist.userData.moving = true;
    const carriage = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.72, 1.55), dark);
    carriage.userData.moving = true;
    const beacon = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.16, 1.65), amber);
    beacon.position.y = -0.28;
    beacon.userData.moving = true;
    for (const sx of [-0.62, 0.62]) {
      const cable = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.05, 0.08), black);
      cable.position.set(sx, -0.78, 0);
      cable.userData.moving = true;
      hoist.add(cable);
    }
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.5, 0.98, 12), steel);
    pot.position.y = -1.45;
    pot.userData.moving = true;
    const magma = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.14, 12), amber);
    magma.position.y = -0.96;
    magma.userData.moving = true;
    hoist.add(carriage, beacon, pot, magma);
    group.add(hoist);
    group.userData.hoist = hoist;
  } else if (id === 'citadel') {
    const core = addAccentLight(new THREE.PointLight(0x4be4ff, 16, 24, 1.6));
    core.position.set(0, 6.8, 0);
    group.userData.pulseLights = [{ light: core, base: 16, amp: 3.0, freq: 2.2 }];
    for (const sx of [-19, 19]) {
      const sideGlow = addAccentLight(new THREE.PointLight(0xffcb78, 10, 16, 1.8));
      sideGlow.position.set(sx, 4.6, 0);
    }
  } else {
    for (const lx of [-6, 6]) {
      const bridgeGlow = addAccentLight(new THREE.PointLight(0x28dcff, 14, 18, 1.8));
      bridgeGlow.position.set(lx, 3.0, 0);
    }
    const center = addAccentLight(new THREE.PointLight(0x66e6ff, 10, 15, 2));
    center.position.set(0, 5.7, 1.8);
    group.userData.pulseLights = [{ light: center, base: 10, amp: 1.8, freq: 2.1 }];
    // Distant patrolling futuristic aerospace shuttles gliding smoothly outside the Grid skyline!
    const droneMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.08 });
    allMaterials.push(droneMat);
    const hullGeo = new THREE.BoxGeometry(1.1, 0.36, 3.4);
    const wingGeo = new THREE.BoxGeometry(3.8, 0.14, 1.15);
    wingGeo.translate(0, 0, 0.2);
    const paintGeoColor = (geo, mat) => {
      const c = geo.attributes.position.count;
      const arr = new Float32Array(c * 3);
      for (let i = 0; i < c; i++) {
        arr[i * 3] = mat.color.r;
        arr[i * 3 + 1] = mat.color.g;
        arr[i * 3 + 2] = mat.color.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      return geo;
    };
    const droneBodyGeo = mergeGeometries([paintGeoColor(hullGeo, backdropDark), paintGeoColor(wingGeo, backdrop)], false);
    hullGeo.dispose();
    wingGeo.dispose();
    const thrusterGeo = new THREE.BoxGeometry(0.82, 0.18, 0.24);
    const drones = [];
    for (const cfg of [
      { radius: 52, height: 26, speed: 0.14, phase: 0.6, dir: 1 },
      { radius: 64, height: 34, speed: 0.105, phase: 2.9, dir: -1 },
      { radius: 58, height: 22, speed: 0.17, phase: 4.8, dir: 1 },
    ]) {
      const craft = new THREE.Group();
      craft.userData.moving = true;
      const bodyMesh = new THREE.Mesh(droneBodyGeo, droneMat);
      bodyMesh.userData.moving = true;
      const thruster = new THREE.Mesh(thrusterGeo, cyan);
      thruster.position.z = 1.75;
      thruster.userData.moving = true;
      craft.add(bodyMesh, thruster);
      group.add(craft);
      drones.push({ mesh: craft, ...cfg });
    }
    group.userData.drones = drones;
  }
  let opaqueMeshes = 0,
    transparentMeshes = 0;
  group.traverse((child) => {
    if (child.isMesh) {
      if (child.material?.transparent) transparentMeshes += 1;
      else opaqueMeshes += 1;
    }
  });
  group.userData.renderBudget = {
    opaqueMeshes,
    transparentMeshes,
    contactShadowInstances: contactShadows.length,
    opaqueMaterials: new Set(allMaterials.filter((material) => !material.transparent)).size,
  };
  const powerCore = {
    grid: { x: 0, y: 3.6, z: 0 },
    relay: { x: 0, y: 3.55, z: 5 },
    foundry: { x: 0, y: 3.25, z: 0 },
    citadel: { x: 0, y: 3.4, z: 0 },
  }[id];
  const controlZones = {
    grid: [
      { x: 0, y: 0, z: 16, label: 'SECTOR A' },
      { x: 0, y: 3.6, z: 0, label: 'SKYBRIDGE' },
      { x: -19, y: 0, z: 0, label: 'WEST COURT' },
      { x: 19, y: 0, z: 0, label: 'EAST COURT' },
      { x: 0, y: 0, z: -16, label: 'SECTOR B' },
    ],
    relay: [
      { x: 0, y: 0, z: 12, label: 'SOUTH NODE' },
      { x: 0, y: 3.55, z: 5, label: 'CORE SOUTH' },
      { x: 18, y: 0, z: 12, label: 'EAST WING' },
      { x: 0, y: 3.55, z: -5, label: 'CORE NORTH' },
      { x: -18, y: 0, z: -12, label: 'WEST WING' },
    ],
    foundry: [
      { x: 0, y: 0, z: 16, label: 'SOUTH FLOOR' },
      { x: -16, y: 1.9, z: 0, label: 'WEST TERRACE' },
      { x: 0, y: 3.25, z: 0, label: 'CRANE DECK' },
      { x: 16, y: 1.9, z: 0, label: 'EAST TERRACE' },
      { x: 0, y: 0, z: -16, label: 'NORTH FLOOR' },
    ],
    citadel: [
      { x: 0, y: 3.4, z: 0, label: 'TELEMETRY SPIRE' },
      { x: -19, y: 2.2, z: 0, label: 'WEST BALCONY' },
      { x: 0, y: 0, z: 17, label: 'SOUTH COURT' },
      { x: 19, y: 2.2, z: 0, label: 'EAST BALCONY' },
      { x: 0, y: 0, z: -17, label: 'NORTH COURT' },
    ],
  }[id];
  scene.add(group);
  return { id, group, colliders, bounds, depth, stations, spawns, botSpawns, patrolPoints, powerCore, controlZones };
}

/** Identical level collision for the authoritative room server, without DOM dependencies. */
export function getMapPhysics(id = 'grid') {
  const scene = new THREE.Scene();
  const map = buildMap(scene, id);
  const physics = {
    bounds: map.bounds,
    depth: map.depth,
    stations: map.stations,
    spawns: map.spawns,
    botSpawns: map.botSpawns,
    patrolPoints: map.patrolPoints,
    powerCore: map.powerCore,
    controlZones: map.controlZones,
    colliders: map.colliders.map((box) => ({
      min: box.min.toArray(),
      max: box.max.toArray(),
      slope: box.slope,
      deck: box.deck,
    })),
    maxHeight: Math.max(...map.colliders.filter((box) => box.deck).map((box) => box.max.y)) + 3.1,
  };
  const materials = new Set();
  map.group.traverse((child) => {
    child.geometry?.dispose();
    if (child.material) {
      for (const material of Array.isArray(child.material) ? child.material : [child.material])
        materials.add(material);
    }
  });
  materials.forEach((material) => material.dispose());
  map.group.userData.textures.forEach((texture) => texture?.dispose());
  scene.remove(map.group);
  return physics;
}
