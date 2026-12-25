import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { box, plate, pivot } from './geometry.js';
import { WEAPON_SKINS } from './progression.js';
import { setWeaponSkinMaterialQuality, syncWeaponSkinUniforms } from './batching.js';

// Procedural mipmapped micro-detail textures baked ONCE at startup (zero DOM dependency):
// 1) brushedBump: fine anisotropic CNC-milled gunmetal / aerospace alloy grain.
// 2) gripMap + gripBump: crisp diamond tactical knurling / polymer grip stippling.
function buildWeaponTextures() {
  const N = 128;
  const metalNorm = new Uint8Array(N * N * 4);
  const gripCol = new Uint8Array(N * N * 4);
  const gripNorm = new Uint8Array(N * N * 4);
  const hMetal = new Float32Array(N * N);
  const hGrip = new Float32Array(N * N);

  const hash = (ix, iy, p, s) => {
    const x = ((ix % p) + p) % p;
    const y = ((iy % p) + p) % p;
    let h = Math.imul(x * 374761393 + y * 668265263 + s * 1442695041, 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
  const noise = (u, v, f, s) => {
    const fx = u * f,
      fy = v * f;
    const x0 = Math.floor(fx),
      y0 = Math.floor(fy);
    const tx = fx - x0,
      ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx),
      sy = ty * ty * (3 - 2 * ty);
    const a = hash(x0, y0, f, s);
    const b = hash(x0 + 1, y0, f, s);
    const c = hash(x0, y0 + 1, f, s);
    const d = hash(x0 + 1, y0 + 1, f, s);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };

  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const idx = y * N + x;

      // Brushed longitudinal CNC machining lines + micro bead-blast grit.
      const streak = noise(u, v * 0.25, 32, 31) * 0.68 + noise(u, v * 0.125, 64, 73) * 0.32;
      const grit = noise(u, v, 48, 113) * 0.32;
      hMetal[idx] = streak * 0.72 + grit * 0.28;

      // Sharp diamond tactical knurling / polymer stippling.
      const gx = u * 20,
        gy = v * 20;
      const d1 = Math.abs((((gx + gy) % 1) + 1) % 1 - 0.5) * 2;
      const d2 = Math.abs((((gx - gy) % 1) + 1) % 1 - 0.5) * 2;
      const diamond = Math.min(1, Math.max(0, 1 - Math.max(d1, d2) * 1.15));
      hGrip[idx] = diamond;

      const s = Math.round((0.72 + 0.32 * diamond) * 255);
      const k = idx * 4;
      gripCol[k] = Math.round(s * 0.9);
      gripCol[k + 1] = Math.round(s * 0.94);
      gripCol[k + 2] = Math.min(255, Math.round(s * 1.02));
      gripCol[k + 3] = 255;
    }
  }

  for (let y = 0; y < N; y++) {
    const ym = (y - 1 + N) & (N - 1),
      yp = (y + 1) & (N - 1);
    for (let x = 0; x < N; x++) {
      const xm = (x - 1 + N) & (N - 1),
        xp = (x + 1) & (N - 1);
      const dmx = (hMetal[y * N + xp] - hMetal[y * N + xm]) * 1.5;
      const dmy = (hMetal[yp * N + x] - hMetal[ym * N + x]) * 1.5;
      const dgx = (hGrip[y * N + xp] - hGrip[y * N + xm]) * 2.4;
      const dgy = (hGrip[yp * N + x] - hGrip[ym * N + x]) * 2.4;
      const k = (y * N + x) * 4;
      metalNorm[k] = Math.round(Math.min(1, Math.max(0, 0.5 - dmx * 0.5)) * 255);
      metalNorm[k + 1] = Math.round(Math.min(1, Math.max(0, 0.5 - dmy * 0.5)) * 255);
      metalNorm[k + 2] = 240;
      metalNorm[k + 3] = 255;

      gripNorm[k] = Math.round(Math.min(1, Math.max(0, 0.5 - dgx * 0.5)) * 255);
      gripNorm[k + 1] = Math.round(Math.min(1, Math.max(0, 0.5 - dgy * 0.5)) * 255);
      gripNorm[k + 2] = 232;
      gripNorm[k + 3] = 255;
    }
  }

  const makeTex = (data, rx, ry) => {
    const t = new T.DataTexture(data, N, N, T.RGBAFormat, T.UnsignedByteType);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.minFilter = T.LinearMipmapLinearFilter;
    t.magFilter = T.LinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  };
  return {
    brushedBump: makeTex(metalNorm, 3.5, 3.5),
    gripMap: makeTex(gripCol, 4, 4),
    gripBump: makeTex(gripNorm, 4, 4),
  };
}

const { brushedBump, gripMap, gripBump } = buildWeaponTextures();

// Calibrated AAA sci-fi weapon PBR materials:
// Clearcoat satin aerospace ceramic + CNC forged gunmetal + cold steel + brushed titanium + brass + stippled rubber/polymer.
const metal = (color, roughness = 0.34, metalness = 0.72, bump = 0.16) =>
  new T.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    normalMap: brushedBump,
    normalScale: new T.Vector2(bump, bump),
  });

const ceramic = new T.MeshStandardMaterial({
  color: 0xe6eef6,
  roughness: 0.23,
  metalness: 0.18,
  envMapIntensity: 1.3,
  normalMap: brushedBump,
  normalScale: new T.Vector2(0.08, 0.08),
});
const frost = new T.MeshStandardMaterial({
  color: 0xbdcddf,
  roughness: 0.25,
  metalness: 0.4,
  envMapIntensity: 1.28,
  normalMap: brushedBump,
  normalScale: new T.Vector2(0.11, 0.11),
});
const graphite = metal(0x283242, 0.34, 0.78, 0.18);
const carbon = metal(0x161d29, 0.44, 0.56, 0.14);
const dark = metal(0x1e283b, 0.36, 0.68, 0.16);
const slate = metal(0x46566e, 0.3, 0.74, 0.16);
const steel = metal(0x364254, 0.22, 0.88, 0.18);
const titanium = metal(0x98a8bc, 0.2, 0.9, 0.14);
const copper = metal(0xc87436, 0.26, 0.86, 0.14);
const brass = metal(0xd8a652, 0.24, 0.9, 0.13);
const polymer = new T.MeshStandardMaterial({
  color: 0x1e2532,
  map: gripMap,
  normalMap: gripBump,
  normalScale: new T.Vector2(0.58, 0.58),
  roughness: 0.76,
  metalness: 0.1,
});
const rubber = new T.MeshStandardMaterial({
  color: 0x11151d,
  normalMap: gripBump,
  normalScale: new T.Vector2(0.45, 0.45),
  roughness: 0.88,
  metalness: 0.06,
});
const blue = new T.MeshStandardMaterial({
  color: 0x1a62e0,
  roughness: 0.2,
  metalness: 0.48,
  envMapIntensity: 1.35,
  normalMap: brushedBump,
  normalScale: new T.Vector2(0.1, 0.1),
});
const honey = new T.MeshStandardMaterial({
  color: 0xf08c20,
  roughness: 0.24,
  metalness: 0.38,
  envMapIntensity: 1.3,
  normalMap: brushedBump,
  normalScale: new T.Vector2(0.1, 0.1),
});
const violetTrim = new T.MeshStandardMaterial({
  color: 0x6250d4,
  roughness: 0.22,
  metalness: 0.48,
  envMapIntensity: 1.32,
  normalMap: brushedBump,
  normalScale: new T.Vector2(0.1, 0.1),
});
const boreDark = new T.MeshStandardMaterial({ color: 0x06080d, roughness: 0.92, metalness: 0.1 });
const amberLed = new T.MeshStandardMaterial({
  color: 0xfff0c8,
  emissive: 0xffa824,
  emissiveIntensity: 1.9,
  roughness: 0.2,
});
const crimsonLed = new T.MeshStandardMaterial({
  color: 0xffd0d6,
  emissive: 0xff2846,
  emissiveIntensity: 1.9,
  roughness: 0.2,
});
const knifeGlow = new T.MeshStandardMaterial({
  color: 0xdcfbff,
  emissive: 0x26e8ff,
  emissiveIntensity: 2.2,
  roughness: 0.18,
});

const lights = Object.fromEntries(
  Object.entries({
    pistol: 0x35ecff,
    rifle: 0x48ffe4,
    sniper: 0xba9cff,
    marksman: 0xffb840,
    shotgun: 0xff8a24,
    railgun: 0x3ef8c6,
  }).map(([key, color]) => [
    key,
    new T.MeshStandardMaterial({
      color: 0xffffff,
      emissive: color,
      emissiveIntensity: 2.15,
      roughness: 0.18,
    }),
  ]),
);

// Live Weapon Mastery finish switcher (zero allocations, zero extra draw calls!).
let weaponPhysicalEnabled = true;
let activeSkinCeramicCoat = 0.68;
const skinMaterials = [ceramic, frost, blue, honey, violetTrim, titanium];
skinMaterials.forEach((m, idx) => {
  m.userData.skinMutable = true;
  m.userData.skinSlot = idx;
});

function pushSkinUniforms() {
  syncWeaponSkinUniforms(
    skinMaterials.map((m) => ({
      color: m.color.getHex(),
      roughness: m.roughness,
      metalness: m.metalness,
    })),
  );
}
pushSkinUniforms();

export function setWeaponMaterialQuality(usePhysical = true, useMaps = true) {
  weaponPhysicalEnabled = usePhysical;
  ceramic.envMapIntensity = 1.0 + (usePhysical ? activeSkinCeramicCoat * 0.65 : 0.2);
  frost.envMapIntensity = usePhysical ? 1.35 : 1.15;
  blue.envMapIntensity = usePhysical ? 1.45 : 1.2;
  honey.envMapIntensity = usePhysical ? 1.4 : 1.2;
  violetTrim.envMapIntensity = usePhysical ? 1.42 : 1.2;
  for (const h of Object.values(holoGlass)) h.envMapIntensity = usePhysical ? 1.75 : 1.35;
  const bMap = useMaps ? brushedBump : null;
  setWeaponSkinMaterialQuality(usePhysical ? 1.4 : 1.2, bMap);
  for (const m of [ceramic, frost, blue, honey, violetTrim, graphite, carbon, dark, slate, steel, titanium, copper, brass]) {
    if (m.normalMap !== bMap) {
      m.normalMap = bMap;
      m.needsUpdate = true;
    }
  }
  const gMap = useMaps ? gripBump : null;
  for (const m of [polymer, rubber]) {
    if (m.normalMap !== gMap) {
      m.normalMap = gMap;
      m.needsUpdate = true;
    }
  }
}

export function applyWeaponSkin(skinId) {
  const skin = WEAPON_SKINS.find((s) => s.id === skinId) || WEAPON_SKINS[0];
  const p = skin.palette;
  ceramic.color.setHex(p.ceramic);
  ceramic.roughness = p.ceramicRough;
  ceramic.metalness = p.ceramicMetal;
  activeSkinCeramicCoat = p.ceramicCoat;
  ceramic.envMapIntensity = 1.0 + (weaponPhysicalEnabled ? p.ceramicCoat * 0.65 : 0.2);
  frost.color.setHex(p.frost);
  blue.color.setHex(p.accent);
  honey.color.setHex(p.accent2);
  violetTrim.color.setHex(p.accent3);
  titanium.color.setHex(p.metal);
  pushSkinUniforms();
  for (const m of Object.values(lights)) m.emissiveIntensity = 2.15 * p.glowBoost;
}

const holoGlass = {
  rifle: new T.MeshStandardMaterial({
    color: 0x26b8d8,
    emissive: 0x0d4e66,
    emissiveIntensity: 0.35,
    transparent: true,
    opacity: 0.22,
    roughness: 0.06,
    metalness: 0.85,
    envMapIntensity: 1.5,
    depthWrite: false,
    side: T.DoubleSide,
  }),
  marksman: new T.MeshStandardMaterial({
    color: 0xe8a038,
    emissive: 0x5c3408,
    emissiveIntensity: 0.35,
    transparent: true,
    opacity: 0.22,
    roughness: 0.06,
    metalness: 0.85,
    envMapIntensity: 1.5,
    depthWrite: false,
    side: T.DoubleSide,
  }),
  shotgun: new T.MeshStandardMaterial({
    color: 0xf08c28,
    emissive: 0x5e2c08,
    emissiveIntensity: 0.35,
    transparent: true,
    opacity: 0.22,
    roughness: 0.06,
    metalness: 0.85,
    envMapIntensity: 1.5,
    depthWrite: false,
    side: T.DoubleSide,
  }),
  railgun: new T.MeshStandardMaterial({
    color: 0x3ef8c6,
    emissive: 0x0c5e4c,
    emissiveIntensity: 0.38,
    transparent: true,
    opacity: 0.22,
    roughness: 0.06,
    metalness: 0.85,
    envMapIntensity: 1.5,
    depthWrite: false,
    side: T.DoubleSide,
  }),
};

const sides = [-1, 1],
  tau = Math.PI * 2;
const shell = (parent, w, h, d, x, y, z, m) => box(parent, [w, h, d], [x, y, z], m, true);
const crisp = (parent, w, h, d, x, y, z, m) => box(parent, [w, h, d], [x, y, z], m, false);

function profile(parent, width, points, mat, x = 0, bevel = 0.0028) {
  const mesh = plate(parent, points, width, [x, 0, 0], mat, bevel, 1);
  mesh.rotation.y = -Math.PI / 2;
  return mesh;
}

function hull(parent, w, h, front, rear, y, mat, cut = 0.22) {
  const a = w / 2,
    b = h / 2,
    c = Math.min(w, h) * cut;
  return plate(
    parent,
    [
      [-a + c, -b],
      [a - c, -b],
      [a, -b + c],
      [a, b - c],
      [a - c, b],
      [-a + c, b],
      [-a, b - c],
      [-a, -b + c],
    ],
    rear - front,
    [0, y, (rear + front) * 0.5],
    mat,
    Math.min(0.002, (rear - front) * 0.1),
    1,
  );
}

// Offset hull centered at explicit X (merge-safe!).
function hullAt(parent, x, w, h, front, rear, y, mat, cut = 0.22) {
  const m = hull(parent, w, h, front, rear, y, mat, cut);
  m.position.x = x;
  return m;
}

const cylinders = new Map();
function ring(parent, r, d, x, y, z, mat, side = false, n = 20) {
  if (!cylinders.has(n)) cylinders.set(n, new T.CylinderGeometry(1, 1, 1, n));
  const mesh = new T.Mesh(cylinders.get(n), mat);
  mesh.scale.set(r, d, r);
  if (side) mesh.rotation.z = Math.PI / 2;
  else mesh.rotation.x = Math.PI / 2;
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

// Merge-safe curved TubeGeometry (always includes position, normal, uv).
function tube(parent, points, radius, mat, tubularSegs = 14, radialSegs = 8) {
  const curve = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(p[0], p[1], p[2])));
  const geom = new T.TubeGeometry(curve, tubularSegs, radius, radialSegs, false);
  const mesh = new T.Mesh(geom, mat);
  parent.add(mesh);
  return mesh;
}

// Merge-safe LatheGeometry oriented along Z by default (always includes position, normal, uv).
function lathe(parent, pts, mat, pos = [0, 0, 0], rotX = Math.PI / 2, segs = 20) {
  const v2 = pts.map(([r, y]) => new T.Vector2(Math.max(0.0005, r), y));
  const geom = new T.LatheGeometry(v2, segs);
  const mesh = new T.Mesh(geom, mat);
  mesh.rotation.x = rotX;
  mesh.position.set(pos[0], pos[1], pos[2]);
  parent.add(mesh);
  return mesh;
}

// Precision knurled calibration dial ring (merge-safe!).
function knurledRing(parent, r, d, x, y, z, mat, teeth = 16, axis = 'z') {
  ring(parent, r, d, x, y, z, mat, axis === 'x', Math.max(12, teeth));
  for (let i = 0; i < teeth; i++) {
    const a = (tau * i) / teeth;
    if (axis === 'x') {
      const m = crisp(parent, d * 0.9, 0.0032, 0.0032, x, y + Math.cos(a) * r, z + Math.sin(a) * r, carbon);
      m.rotation.x = a;
    } else if (axis === 'y') {
      const m = crisp(parent, 0.0032, d * 0.9, 0.0032, x + Math.cos(a) * r, y, z + Math.sin(a) * r, carbon);
      m.rotation.y = -a;
    } else {
      const m = crisp(parent, 0.0032, 0.0032, d * 0.9, x + Math.sin(a) * r, y + Math.cos(a) * r, z, carbon);
      m.rotation.z = -a;
    }
  }
}

function fastener(parent, x, y, z, r = 0.0068) {
  ring(parent, r, 0.0032, x, y, z, carbon, true, 8);
  ring(parent, r * 0.55, 0.0044, x, y, z, titanium, true, 6);
}

function vents(parent, x, y, z, count, dy, step, angle = 0.34, mat = carbon) {
  for (let j = 0; j < count; j++) {
    crisp(parent, 0.0045, dy, 0.01, x, y, z + j * step, mat).rotation.x = angle;
  }
}

function picatinny(parent, y, startZ, endZ, width = 0.048, step = 0.025) {
  const len = Math.abs(endZ - startZ);
  const mid = (startZ + endZ) * 0.5;
  crisp(parent, width * 0.72, 0.006, len, 0, y - 0.002, mid, carbon);
  crisp(parent, width, 0.0045, len, 0, y + 0.0025, mid, graphite);
  const n = Math.floor(len / step);
  for (let i = 0; i < n; i++) {
    const z = Math.min(startZ, endZ) + step * 0.5 + i * step;
    crisp(parent, width + 0.002, 0.0055, step * 0.52, 0, y + 0.0065, z, slate);
  }
}

function emblem(parent, x, y, z, size, color) {
  for (const s of sides) {
    const bar = crisp(parent, size * 0.24, size, 0.003, x + s * size * 0.275, y, z, color);
    bar.rotation.z = -s * 0.56;
  }
}

// Crisp technical stencil markings baked into DataTextures (identical in Node & Browser).
const alphabet = {
  A: [14, 17, 17, 31, 17, 17, 17],
  D: [30, 17, 17, 17, 17, 17, 30],
  G: [14, 17, 16, 23, 17, 17, 15],
  M: [17, 27, 21, 17, 17, 17, 17],
  P: [30, 17, 17, 30, 16, 16, 16],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  '-': [0, 0, 0, 14, 0, 0, 0],
  0: [14, 17, 19, 21, 25, 17, 14],
  1: [4, 12, 4, 4, 4, 4, 14],
  2: [30, 1, 1, 14, 16, 16, 31],
  3: [30, 1, 1, 14, 1, 1, 30],
  4: [2, 6, 10, 18, 31, 2, 2],
  7: [31, 1, 2, 4, 8, 8, 8],
  9: [14, 17, 17, 15, 1, 1, 14],
};
const labels = new Map();
function label(parent, text, x, y, z, w) {
  if (!labels.has(text)) {
    const width = text.length * 6 + 5,
      pixels = new Uint8Array(width * 11 * 4);
    for (let j = 0; j < 11; j++)
      for (let i = 0; i < width; i++) {
        const k = (i + j * width) * 4,
          index = i - 3;
        const lit = (alphabet[text[Math.floor(index / 6)]]?.[8 - j] || 0) & (1 << (4 - (index % 6)));
        pixels.set(lit ? [220, 238, 255, 255] : [18, 28, 44, 255], k);
      }
    const texture = new T.DataTexture(pixels, width, 11);
    texture.colorSpace = T.SRGBColorSpace;
    texture.needsUpdate = true;
    labels.set(text, new T.MeshStandardMaterial({ map: texture, roughness: 0.45, metalness: 0.25 }));
  }
  const badge = new T.Mesh(new T.PlaneGeometry(w, (w * 11) / (text.length * 6 + 5)), labels.get(text));
  badge.position.set(x, y, z);
  badge.rotation.y = -Math.PI / 2;
  parent.add(badge);
}

// Coated multi-layer iridescent sniper scope optical glass lens.
function lens(parent, y, z, r) {
  const n = 96,
    pixels = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const u = (2 * i) / n - 1,
        v = (2 * j) / n - 1,
        d = Math.hypot(u, v);
      const band = Math.exp(-(((u - v * 0.62 + 0.62) / 0.22) ** 2)) * Math.max(0, 1 - d);
      const edge = Math.max(0, 1 - d ** 3);
      const glow = Math.exp(-((u - 0.21) ** 2 + (v + 0.58) ** 2) * 3.7) * edge;
      const glint = Math.exp(-((u + 0.37) ** 2 + (v - 0.58) ** 2) * 75);
      pixels.set(
        [
          9 + edge * 26 + band * 165 + glint * 85,
          15 + glow * 124 + band * 182 + glint * 100,
          31 + edge * 78 + glow * 118 + band * 92,
          255,
        ],
        (j * n + i) * 4,
      );
    }
  const map = new T.DataTexture(pixels, n, n);
  map.colorSpace = T.SRGBColorSpace;
  map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  const glass = new T.Mesh(new T.CircleGeometry(r, 40), new T.MeshBasicMaterial({ map }));
  glass.position.set(0, y, z);
  parent.add(glass);
}

// Sculpted stippled ergonomic tactical pistol grip, undercut trigger guard, flared magwell & curved match trigger.
function body(assembly, compact = false) {
  const shift = compact ? -0.043 : 0;
  const outline = [
    [0.092, -0.038],
    [0.172, -0.036],
    [0.215, -0.179],
    [0.196, -0.202],
    [0.128, -0.194],
  ];
  profile(
    assembly,
    0.056,
    outline.map(([z, y]) => [z + shift, y]),
    carbon,
    0,
    0.0025,
  );
  profile(
    assembly,
    0.064,
    [
      [0.104 + shift, -0.064],
      [0.166 + shift, -0.06],
      [0.202 + shift, -0.176],
      [0.138 + shift, -0.184],
    ],
    polymer,
    0,
    0.003,
  );
  // Skeletonized beaver-tail tang & backstrap ribbing.
  crisp(assembly, 0.042, 0.012, 0.046, 0, -0.04, 0.19 + shift, slate);
  shell(assembly, 0.072, 0.015, 0.088, 0, -0.192, 0.162 + shift, slate);
  for (const s of sides) {
    for (let j = 0; j < 5; j++)
      crisp(
        assembly,
        0.003,
        0.006,
        0.052,
        0.0335 * s,
        -0.082 - j * 0.018,
        0.145 + shift + j * 0.006,
        graphite,
      ).rotation.x = 0.1;
    // Ambidextrous selector safety switch & magazine release catch.
    crisp(assembly, 0.007, 0.012, 0.022, s * 0.035, -0.048, 0.138 + shift, titanium).rotation.x = -0.35;
    crisp(assembly, 0.007, 0.013, 0.014, s * 0.034, -0.066, 0.098 + shift, slate);
  }
  // Undercut tactical trigger guard with front finger serrations.
  profile(
    assembly,
    0.034,
    [
      [-0.004, -0.034],
      [0.014, -0.034],
      [0.03, -0.102],
      [0.135, -0.099],
      [0.14, -0.115],
      [0.016, -0.116],
    ],
    graphite,
    0,
    0.002,
  );
  // Match skeletonized brushed-titanium flat-face trigger.
  profile(
    assembly,
    0.015,
    [
      [0.072, -0.04],
      [0.086, -0.038],
      [0.076, -0.078],
      [0.054, -0.088],
      [0.065, -0.07],
    ],
    titanium,
    0,
    0.0014,
  );
}

// Detailed sci-fi energy power-cell magazine (exact pivots preserved for reload tests!).
function powerBlock(assembly, id) {
  const light = lights[id];
  const small = id === 'pistol';
  const cell = pivot(assembly, small ? [0, -0.17, 0.126] : [0, -0.115, -0.065]);
  const z = small ? 0.034 : 0.05,
    low = small ? -0.046 : -0.133,
    high = small ? 0.069 : 0.081;
  profile(
    cell,
    small ? 0.057 : 0.071,
    [
      [-z, high],
      [z, high],
      [z, low + 0.026],
      [z - 0.006, low],
      [-z - 0.018, low],
      [-z, low + 0.07],
    ],
    dark,
    0,
    0.0025,
  );
  for (const side of sides) {
    const x = side * (small ? 0.03 : 0.037);
    crisp(cell, 0.0035, 0.074, z * 1.35, x, high - 0.051, 0, slate);
    for (let i = 0; i < 4; i++) crisp(cell, 0.0055, 0.0085, z * 1.04, x, high - 0.025 - i * 0.015, 0, light);
    if (!small) {
      crisp(cell, 0.005, 0.079, 0.076, x, -0.071, -0.003, graphite).rotation.x = 0.105;
      for (let i = 0; i < 3; i++)
        crisp(cell, 0.007, 0.063, 0.008, x, -0.072, -0.027 + 0.023 * i, polymer).rotation.x = 0.105;
    }
  }
  shell(cell, small ? 0.076 : 0.086, 0.023, 2 * z + 0.02, 0, low, -0.008, small ? slate : blue);
  crisp(cell, small ? 0.068 : 0.078, 0.009, 2 * z + 0.01, 0, low - 0.014, -0.008, rubber);
  crisp(cell, 0.042, 0.005, 0.005, 0, low, z + 0.004, light);
  hull(cell, small ? 0.052 : 0.065, 0.019, -z + 0.004, z - 0.004, high, light);
  return cell;
}

// Live Diegetic Segmented Sci-Fi OLED Ammo Bar (updates in real time per shot & reload!).
function ammoDisplay(parent, w, h, pos, rotY, tintHex, segs = 10) {
  const mat = new T.ShaderMaterial({
    toneMapped: false,
    uniforms: {
      uAmmo: { value: 1.0 },
      uTime: { value: 0.0 },
      uReload: { value: -1.0 },
      uTint: { value: new T.Color(tintHex) },
      uSegs: { value: segs },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uAmmo, uTime, uReload, uSegs;
      uniform vec3 uTint;
      varying vec2 vUv;
      void main() {
        float bx = smoothstep(0.03, 0.06, vUv.x) * (1.0 - smoothstep(0.94, 0.97, vUv.x));
        float by = smoothstep(0.14, 0.22, vUv.y) * (1.0 - smoothstep(0.78, 0.86, vUv.y));
        float inner = bx * by;
        float u = (vUv.x - 0.06) / 0.88;
        float idx = floor(clamp(u, 0.0, 0.999) * uSegs);
        float cellU = fract(clamp(u, 0.0, 0.999) * uSegs);
        float gap = smoothstep(0.08, 0.16, cellU) * (1.0 - smoothstep(0.84, 0.92, cellU));
        float frac = (idx + 0.5) / uSegs;
        bool reloading = uReload >= 0.0;
        float level = reloading ? clamp((uReload - 0.12) / 0.78, 0.0, 1.0) : uAmmo;
        float lit = step(frac, level + 0.001) * gap * inner;
        vec3 col = uTint;
        if (reloading) {
          col = vec3(0.28, 0.94, 1.0);
        } else if (uAmmo <= 0.19) {
          float pulse = 0.55 + 0.45 * sin(uTime * 14.0);
          col = vec3(1.0, 0.14, 0.22) * (0.85 + 0.55 * pulse);
        } else if (uAmmo <= 0.45) {
          col = vec3(1.0, 0.68, 0.14);
        }
        float scan = 0.88 + 0.12 * sin(vUv.y * 44.0);
        vec3 bg = vec3(0.025, 0.04, 0.065) + col * 0.06 * inner * gap;
        vec3 glow = col * 2.15 * lit * scan;
        if (!reloading && uAmmo <= 0.001) {
          float alert = 0.45 + 0.55 * sin(uTime * 16.0);
          glow += vec3(1.0, 0.12, 0.18) * 1.15 * alert * inner * gap;
        }
        gl_FragColor = vec4(bg + glow, 1.0);
      }`,
  });
  const mesh = new T.Mesh(new T.PlaneGeometry(w, h), mat);
  mesh.position.set(pos[0], pos[1], pos[2]);
  mesh.rotation.y = rotY;
  mesh.userData.dynamic = true;
  parent.add(mesh);
  return mat;
}

// Projected Glowing Holographic Reflex Sight Shader.
function holoReticleMaterial(id) {
  const mode = id === 'marksman' ? 1.0 : id === 'shotgun' ? 2.0 : id === 'railgun' ? 3.0 : 0.0;
  const tintHex =
    id === 'marksman' ? 0xffae28 : id === 'shotgun' ? 0xff8a24 : id === 'railgun' ? 0x3ef8c6 : 0x2cf2ff;
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    toneMapped: false,
    uniforms: {
      uAim: { value: 0.0 },
      uAmmo: { value: 1.0 },
      uCharge: { value: 0.0 },
      uTime: { value: 0.0 },
      uMode: { value: mode },
      uTint: { value: new T.Color(tintHex) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uAim, uAmmo, uCharge, uTime, uMode;
      uniform vec3 uTint;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv * 2.0 - 1.0) * vec2(1.42, 1.0);
        float r = length(p);
        float a = atan(p.y, p.x);
        float dotCore = 0.0;
        float brackets = 0.0;
        vec3 chargeTint = uTint;
        if (uMode < 0.5) {
          dotCore = 1.0 - smoothstep(0.022, 0.056, r);
          float chevY = p.y + 0.13 + abs(p.x) * 0.72;
          float chev = (1.0 - smoothstep(0.012, 0.032, abs(chevY))) * step(abs(p.x), 0.14);
          float ringDist = abs(r - 0.44);
          float sideArc = smoothstep(0.58, 0.72, abs(cos(a)));
          float ring = (1.0 - smoothstep(0.011, 0.03, ringDist)) * sideArc;
          float hTick = (1.0 - smoothstep(0.01, 0.026, abs(p.y))) * smoothstep(0.24, 0.27, abs(p.x)) * (1.0 - smoothstep(0.56, 0.59, abs(p.x)));
          float bTick = (1.0 - smoothstep(0.01, 0.026, abs(p.x))) * smoothstep(0.24, 0.27, -p.y) * (1.0 - smoothstep(0.46, 0.49, -p.y));
          brackets = clamp(chev * 0.85 + ring * 0.8 + hTick * 0.75 + bTick * 0.65, 0.0, 1.0);
        } else if (uMode < 1.5) {
          float diam = abs(p.x) + abs(p.y);
          dotCore = 1.0 - smoothstep(0.034, 0.068, diam);
          float hLine = (1.0 - smoothstep(0.008, 0.022, abs(p.y))) * smoothstep(0.14, 0.17, abs(p.x)) * (1.0 - smoothstep(0.76, 0.8, abs(p.x)));
          float vLine = (1.0 - smoothstep(0.008, 0.022, abs(p.x))) * smoothstep(0.14, 0.17, -p.y) * (1.0 - smoothstep(0.68, 0.72, -p.y));
          float stadia = (1.0 - smoothstep(0.01, 0.024, abs(abs(p.x) - 0.36))) * step(abs(p.y), 0.065);
          float drop1 = (1.0 - smoothstep(0.009, 0.022, abs(p.y + 0.34))) * step(abs(p.x), 0.11);
          float drop2 = (1.0 - smoothstep(0.009, 0.022, abs(p.y + 0.52))) * step(abs(p.x), 0.065);
          float outerArc = (1.0 - smoothstep(0.01, 0.028, abs(r - 0.62))) * smoothstep(0.68, 0.82, abs(cos(a)));
          brackets = clamp(hLine * 0.85 + vLine * 0.8 + stadia * 0.75 + drop1 * 0.8 + drop2 * 0.7 + outerArc * 0.65, 0.0, 1.0);
        } else if (uMode < 2.5) {
          // SG-9 Plasma Choke reticle: spread ring contracts smoothly from 0.54 -> 0.30 as ADS choke charges!
          float ringR = mix(0.54, 0.30, clamp(uCharge, 0.0, 1.0));
          dotCore = 1.0 - smoothstep(0.026, 0.06, r);
          float spreadRing = (1.0 - smoothstep(0.014, 0.036, abs(r - ringR))) * (0.48 + 0.52 * step(0.26, abs(sin(a * 2.0))));
          float chevIn = (1.0 - smoothstep(0.013, 0.03, abs(abs(p.x) - abs(p.y)))) * smoothstep(ringR - 0.06, ringR - 0.02, r) * (1.0 - smoothstep(ringR + 0.14, ringR + 0.18, r));
          float lockTick = (1.0 - smoothstep(0.012, 0.028, abs(abs(p.x) - ringR - 0.05))) * step(abs(p.y), 0.055) * uCharge;
          chargeTint = mix(uTint, vec3(1.0, 0.86, 0.28), smoothstep(0.35, 0.96, uCharge));
          if (uCharge > 0.94) chargeTint += vec3(0.45, 0.38, 0.18) * (0.65 + 0.35 * sin(uTime * 22.0));
          brackets = clamp(spreadRing * (0.9 + 0.35 * uCharge) + chevIn * 0.82 + lockTick * 0.9, 0.0, 1.0);
        } else {
          // RG-7 Arc Railgun reticle: twin rail brackets converge inward while vertical capacitor bars fill up!
          float ch = clamp(uCharge, 0.0, 1.0);
          float bx = mix(0.38, 0.19, ch);
          dotCore = 1.0 - smoothstep(0.018, 0.048, r);
          float railV = (1.0 - smoothstep(0.012, 0.028, abs(abs(p.x) - bx))) * (1.0 - smoothstep(0.42, 0.48, abs(p.y)));
          float railCap = (1.0 - smoothstep(0.012, 0.028, abs(abs(p.y) - 0.42))) * smoothstep(bx - 0.16, bx - 0.12, abs(p.x)) * (1.0 - smoothstep(bx + 0.01, bx + 0.04, abs(p.x)));
          float hLance = (1.0 - smoothstep(0.008, 0.022, abs(p.y))) * smoothstep(0.11, 0.15, abs(p.x)) * (1.0 - smoothstep(0.72, 0.76, abs(p.x)));
          // Side bottom-to-top capacitor charge gauges
          float barX = smoothstep(0.03, 0.0, abs(abs(p.x) - (bx + 0.12)));
          float barY = (p.y + 0.38) / 0.76;
          float barSeg = step(0.14, fract(max(0.0, barY) * 6.0));
          float barFill = barX * step(0.0, barY) * step(barY, ch) * barSeg * step(0.02, ch);
          chargeTint = mix(uTint, vec3(0.84, 1.0, 0.28), smoothstep(0.82, 1.0, ch));
          if (ch > 0.92) chargeTint += vec3(0.55, 0.75, 0.65) * (0.65 + 0.35 * sin(uTime * 28.0));
          brackets = clamp(railV * (0.88 + 0.4 * ch) + railCap * 0.75 + hLance * 0.85 + barFill * 1.15, 0.0, 1.0);
        }
        float glassEdge = smoothstep(0.72, 1.0, max(abs(vUv.x * 2.0 - 1.0), abs(vUv.y * 2.0 - 1.0))) * 0.14;
        vec3 bracketCol = chargeTint;
        if (uAmmo <= 0.19) {
          float pulse = 0.65 + 0.35 * sin(uTime * 14.0);
          bracketCol = vec3(1.5, 0.14, 0.18) * (1.1 + 0.45 * pulse);
        } else if (uAmmo <= 0.35 && uCharge < 0.1) {
          bracketCol = vec3(1.15, 0.68, 0.12);
        }
        float adsBoost = mix(0.62, 1.55, uAim) * (1.0 + uCharge * 0.32);
        vec3 coreCol = mix(chargeTint * 1.9, vec3(2.8, 2.9, 3.0), 0.65) * dotCore;
        vec3 col = (coreCol + bracketCol * 1.75 * brackets + chargeTint * glassEdge) * adsBoost;
        float alpha = clamp((dotCore * 1.2 + brackets * 0.92 + glassEdge) * mix(0.68, 1.0, uAim), 0.0, 1.0);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }`,
  });
}

// Dynamic thermal barrel jacket shader for SG-9 perforated heat-shield slots & breacher collar.
// Dark gunmetal at rest; blazes molten yellow-white -> orange -> cherry embers as uHeat decays.
function createBarrelHeatMaterial() {
  return new T.ShaderMaterial({
    toneMapped: false,
    uniforms: {
      uHeat: { value: 0.0 },
      uCharge: { value: 0.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uHeat, uCharge, uTime;
      varying vec2 vUv;
      void main() {
        float h = clamp(uHeat, 0.0, 1.0);
        float c = clamp(uCharge, 0.0, 1.0);
        float shimmer = 0.85 + 0.15 * sin(vUv.y * 28.0 - uTime * 9.0 + vUv.x * 12.0);
        vec3 baseMetal = vec3(0.08, 0.09, 0.11);
        vec3 cherry = vec3(1.1, 0.12, 0.03);
        vec3 molten = vec3(2.2, 0.72, 0.12);
        vec3 hot = vec3(3.1, 2.55, 1.25);
        vec3 heatCol = mix(cherry, molten, smoothstep(0.18, 0.62, h));
        heatCol = mix(heatCol, hot, smoothstep(0.65, 1.0, h));
        float wave = 0.55 + 0.45 * sin(vUv.y * 16.0 - uTime * 14.0);
        vec3 chokeCol = vec3(2.35, 1.15, 0.18) * c * wave * (0.45 + 0.55 * smoothstep(0.2, 0.9, vUv.y));
        vec3 col = baseMetal + heatCol * (h * h * 0.95 + h * 0.45) * shimmer + chokeCol;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

// Additive HDR electromagnetic core lane surging rear -> muzzle between RG-7's split rails.
function createRailCoreMaterial() {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    toneMapped: false,
    uniforms: {
      uCharge: { value: 0.0 },
      uHeat: { value: 0.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uCharge, uHeat, uTime;
      varying vec2 vUv;
      void main() {
        float ch = clamp(uCharge, 0.0, 1.0);
        float ht = clamp(uHeat, 0.0, 1.0);
        // vUv.y: 0 at breech -> 1 at muzzle tip!
        float across = abs(vUv.x * 2.0 - 1.0);
        float core = 1.0 - smoothstep(0.08, 0.56, across);
        float halo = exp(-pow(max(0.0001, across) * 2.3, 2.0));
        // Rear-to-muzzle 4-stage electromagnetic surge traveling forward faster as charge climbs!
        float speed = mix(4.5, 22.0, ch);
        float front = smoothstep(vUv.y - 0.12, vUv.y + 0.04, mix(0.08, 1.06, ch));
        float pulse = 0.5 + 0.5 * sin(vUv.y * 22.0 - uTime * speed);
        float coilBand = 0.65 + 0.35 * sin(vUv.y * 12.56);
        float idleGlow = 0.22 * (0.7 + 0.3 * sin(uTime * 3.5 - vUv.y * 8.0));
        float energy = idleGlow + ch * (0.95 + 0.9 * pulse) * front + ht * 0.9 * (0.6 + 0.4 * sin(uTime * 16.0 + vUv.y * 14.0));
        float alpha = clamp((core * 0.9 + halo * 0.55) * energy * coilBand, 0.0, 1.0);
        if (alpha < 0.01) discard;
        vec3 base = mix(vec3(0.08, 0.95, 0.78), vec3(0.45, 2.2, 2.4), core * 0.65 + ht * 0.25);
        vec3 hotCol = mix(base, vec3(3.1, 3.3, 2.8), clamp(core * (ch * 0.85 + ht * 0.45), 0.0, 1.0));
        gl_FragColor = vec4(hotCol * alpha, alpha);
      }`,
  });
}

// Additive HDR 24fps stepped procedural jagged lightning arcs leaping between RG-7's split rails!
function createRailArcMaterial() {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    toneMapped: false,
    uniforms: {
      uCharge: { value: 0.0 },
      uHeat: { value: 0.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uCharge, uHeat, uTime;
      varying vec2 vUv;
      float hash(float n) { return fract(sin(n) * 43758.5453123); }
      void main() {
        float activity = max(clamp(uCharge, 0.0, 1.0), clamp(uHeat, 0.0, 1.0) * 0.78);
        if (activity < 0.03) discard;
        float frame = floor(uTime * 24.0);
        float z = vUv.y;
        float x = vUv.x * 2.0 - 1.0;
        // 3 distinct stepped jagged lightning bolts crossing the open rail gap!
        float intensity = 0.0;
        for (int i = 0; i < 3; i++) {
          float fi = float(i);
          float slot = fract(0.18 + fi * 0.31 + hash(frame * 1.7 + fi * 13.3) * 0.16);
          float arcOn = step(0.12, activity + fi * 0.05) * step(hash(frame * 2.3 + fi * 7.1), 0.25 + activity * 0.85);
          float jag = (hash(floor(x * 7.0) * 11.7 + frame * 3.1 + fi * 19.0) - 0.5) * 0.085;
          float dz = abs(z - slot - jag);
          float bolt = (1.0 - smoothstep(0.004, 0.022 + 0.015 * activity, dz));
          float span = smoothstep(0.02, 0.18, 1.0 - abs(x));
          intensity += bolt * span * arcOn;
        }
        float alpha = clamp(intensity * (0.45 + 1.15 * activity), 0.0, 1.0);
        if (alpha < 0.02) discard;
        vec3 col = mix(vec3(0.28, 2.3, 1.9), vec3(3.2, 3.4, 3.0), clamp(intensity * 0.75, 0.0, 1.0));
        gl_FragColor = vec4(col * alpha, alpha);
      }`,
  });
}

// Additive HDR focal starburst/vortex suspended between RG-7's cantilevered rail tips during charge-up!
function createMuzzleChargeMaterial() {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    toneMapped: false,
    uniforms: {
      uCharge: { value: 0.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uCharge, uTime;
      varying vec2 vUv;
      void main() {
        float ch = clamp(uCharge, 0.0, 1.0);
        if (ch < 0.04) discard;
        vec2 q = vUv * 2.0 - 1.0;
        float r = max(0.0001, length(q));
        float a = atan(q.y, q.x);
        float core = exp(-r * r * 18.0) * (1.2 + 0.8 * ch);
        float spikes = pow(max(0.0001, abs(cos(a * 4.0 + uTime * (6.0 + ch * 14.0)))), 14.0) * (1.0 - smoothstep(0.08, 0.92, r));
        float ring = exp(-pow((r - mix(0.68, 0.24, ch)) * 11.0, 2.0)) * 0.85;
        float mask = 1.0 - smoothstep(0.82, 1.0, r);
        float alpha = clamp((core + spikes * 0.85 + ring) * mask * smoothstep(0.04, 0.45, ch), 0.0, 1.0);
        if (alpha < 0.01) discard;
        vec3 col = mix(vec3(0.18, 2.1, 1.75), vec3(3.3, 3.4, 2.95), clamp(core * 0.72, 0.0, 1.0));
        gl_FragColor = vec4(col * alpha, alpha);
      }`,
  });
}

// =========================================================================
// 1) P-12 — TACTICAL PRECISION SIDEARM ("Light. Precise. Immediate.")
// Stepped tapered ceramic slide, top lightening window revealing fluted titanium barrel,
// low-profile RMR micro-reflex ears, brass-trimmed ejection port, dual-port match compensator,
// and detailed under-barrel laser/light module.
// =========================================================================
function pistol(assembly) {
  const slide = pivot(assembly, [0, 0, 0]),
    light = lights.pistol;
  body(assembly, true);

  // Lower CNC frame & dust cover with textured thumb-rest ledge & recessed accessory rail.
  profile(
    assembly,
    0.078,
    [
      [-0.172, -0.008],
      [-0.144, -0.036],
      [0.068, -0.04],
      [0.105, -0.072],
      [0.16, -0.06],
      [0.174, -0.006],
      [0.138, 0.02],
      [-0.166, 0.016],
    ],
    dark,
    0,
    0.0025,
  );
  // Under-barrel rail slots.
  for (let i = 0; i < 3; i++) crisp(assembly, 0.06, 0.005, 0.01, 0, -0.035, -0.08 - i * 0.026, carbon);
  for (const s of sides) {
    crisp(assembly, 0.005, 0.014, 0.28, s * 0.04, -0.012, -0.015, slate);
    // Angled gas-pedal tactical thumb rest ledge + extended slide release & takedown pin.
    crisp(assembly, 0.012, 0.007, 0.04, s * 0.046, -0.002, -0.056, steel);
    fastener(assembly, s * 0.042, -0.014, 0.084, 0.006);
    fastener(assembly, s * 0.042, -0.012, -0.042, 0.005);
    crisp(assembly, 0.007, 0.01, 0.042, s * 0.044, 0.004, 0.042, titanium);
  }

  // Detailed under-barrel tactical laser/illuminator module with dual optic bezels & side paddle switch.
  hull(assembly, 0.054, 0.036, -0.162, -0.044, -0.048, graphite, 0.26);
  hull(assembly, 0.058, 0.02, -0.114, -0.066, -0.048, slate, 0.22);
  lathe(
    assembly,
    [
      [0.008, -0.01],
      [0.013, -0.01],
      [0.014, 0.004],
      [0.011, 0.01],
    ],
    titanium,
    [0, -0.048, -0.164],
    Math.PI / 2,
    14,
  );
  ring(assembly, 0.008, 0.004, 0, -0.048, -0.171, light, false, 12);
  for (const s of sides) {
    crisp(assembly, 0.004, 0.008, 0.046, s * 0.029, -0.048, -0.106, light);
    crisp(assembly, 0.006, 0.016, 0.018, s * 0.029, -0.044, -0.044, rubber);
    fastener(assembly, s * 0.03, -0.038, -0.086, 0.0045);
  }

  // Sculpted 2-tier chamfered reciprocating slide with tapered upper profile!
  hull(slide, 0.086, 0.074, -0.178, 0.156, 0.04, carbon, 0.28);
  hull(slide, 0.092, 0.068, -0.168, 0.106, 0.046, ceramic, 0.3);
  // Top lightening window cut exposing the fluted brushed-titanium match barrel & brass hood accent!
  hull(slide, 0.062, 0.016, -0.128, -0.068, 0.079, boreDark, 0.18);
  ring(slide, 0.019, 0.105, 0, 0.071, -0.088, titanium, false, 14);
  for (let i = 0; i < 3; i++) crisp(slide, 0.004, 0.005, 0.048, (i - 1) * 0.01, 0.086, -0.098, steel);
  // Exposed match barrel hood + crisp brass-rimmed ejection port recess on right side.
  hull(slide, 0.056, 0.022, -0.052, 0.03, 0.081, titanium, 0.22);
  crisp(slide, 0.066, 0.015, 0.076, 0.018, 0.075, -0.011, carbon);
  crisp(slide, 0.004, 0.01, 0.062, 0.047, 0.068, -0.011, brass);

  // Rear forged gunmetal striker housing & tapered backplate + live 12-segment OLED bar.
  hull(slide, 0.088, 0.074, 0.102, 0.158, 0.046, graphite, 0.26);
  hull(slide, 0.076, 0.064, 0.156, 0.166, 0.046, slate, 0.26);
  hull(slide, 0.06, 0.046, 0.164, 0.168, 0.046, carbon, 0.24);
  emblem(slide, 0, 0.038, 0.171, 0.019, light);
  const pAmmo = ammoDisplay(slide, 0.048, 0.011, [0, 0.064, 0.1705], 0, 0x35ecff, 12);

  for (const s of sides) {
    const x = s * 0.0475;
    // Beveled frost upper rail + angled forward & rear slide serrations.
    profile(
      slide,
      0.005,
      [
        [-0.162, 0.062],
        [-0.134, 0.077],
        [0.028, 0.077],
        [0.004, 0.05],
        [-0.158, 0.05],
      ],
      frost,
      x,
      0.001,
    );
    profile(
      slide,
      0.005,
      [
        [0.032, 0.009],
        [0.112, 0.009],
        [0.144, 0.075],
        [0.07, 0.075],
      ],
      slate,
      x,
      0.001,
    );
    vents(slide, x + s * 0.003, 0.044, 0.062, 5, 0.05, 0.013, 0.36);
    vents(slide, x + s * 0.003, 0.048, -0.145, 4, 0.028, 0.011, 0.38);
    // Cobalt racing channel + glowing cyan charge line + tiny brass slide detent.
    crisp(slide, 0.005, 0.011, 0.094, x + s * 0.001, 0.022, -0.105, blue);
    crisp(slide, 0.006, 0.0045, 0.074, x + s * 0.0015, 0.022, -0.105, light);
    // Low-profile protective RMR-cut rear tritium sight ears (sightline strictly centered at aimY = -0.117!).
    profile(
      slide,
      0.014,
      [
        [0.096, 0.084],
        [0.142, 0.084],
        [0.138, 0.108],
        [0.106, 0.106],
      ],
      graphite,
      s * 0.026,
      0.0014,
    );
    crisp(slide, 0.009, 0.006, 0.003, s * 0.026, 0.101, 0.142, light);
    // Subtle micro-beveled extractor dot on right flank.
    if (s > 0) crisp(slide, 0.004, 0.008, 0.036, x + 0.003, 0.064, 0.046, titanium);
  }
  // Machined RMR optic plate inset with twin hex screws right ahead of rear tritium ears.
  crisp(slide, 0.048, 0.006, 0.042, 0, 0.088, 0.068, steel);
  for (const s of sides) crisp(slide, 0.007, 0.004, 0.007, s * 0.014, 0.092, 0.068, titanium);
  label(slide, 'P-12', -0.051, 0.031, -0.01, 0.06);
  // Top matte anti-glare serrated rib + glowing front tritium sight post.
  crisp(slide, 0.032, 0.006, 0.14, 0, 0.088, -0.02, graphite);
  for (let i = 0; i < 4; i++) crisp(slide, 0.024, 0.003, 0.008, 0, 0.092, -0.048 + i * 0.018, carbon);
  shell(slide, 0.012, 0.016, 0.022, 0, 0.1, -0.148, graphite);
  crisp(slide, 0.007, 0.011, 0.006, 0, 0.104, -0.137, light);

  // Tapered CNC dual-port match compensator + lathe-crowned titanium inner barrel!
  hull(assembly, 0.072, 0.06, -0.214, -0.174, 0.038, graphite, 0.3);
  for (const s of sides) {
    crisp(assembly, 0.008, 0.016, 0.016, s * 0.036, 0.04, -0.194, boreDark);
    crisp(assembly, 0.004, 0.006, 0.022, s * 0.034, 0.058, -0.194, titanium);
  }
  crisp(assembly, 0.026, 0.008, 0.014, 0, 0.067, -0.194, boreDark);
  lathe(
    assembly,
    [
      [0.014, -0.006],
      [0.022, -0.006],
      [0.026, 0.008],
      [0.019, 0.012],
    ],
    titanium,
    [0, 0.04, -0.214],
    Math.PI / 2,
    18,
  );
  ring(assembly, 0.015, 0.012, 0, 0.04, -0.217, boreDark, false, 16);
  return { slide, magazine: powerBlock(assembly, 'pistol'), aimY: -0.117, tip: -0.22, displays: [pAmmo] };
}

// Shared precision lower chassis, role-specific stock & fluted ported barrel base.
function chassis(assembly, id) {
  const light = lights[id],
    long = id === 'sniper',
    open = id === 'marksman';
  body(assembly);

  // Sculpted forged CNC upper/lower receiver core with beveled side facets.
  hull(assembly, 0.108, 0.118, -0.187, 0.211, 0.012, graphite, 0.2);
  profile(
    assembly,
    0.096,
    [
      [-0.164, 0.02],
      [0.211, 0.02],
      [0.19, -0.062],
      [0.066, -0.052],
      [0.037, -0.044],
      [-0.007, -0.09],
      [-0.128, -0.09],
      [-0.14, -0.04],
    ],
    slate,
    0,
    0.0025,
  );
  for (const s of sides) {
    crisp(assembly, 0.007, 0.034, 0.108, 0.056 * s, -0.014, 0.13, dark);
    fastener(assembly, 0.061 * s, -0.014, 0.167, 0.006);
    fastener(assembly, 0.061 * s, -0.014, 0.095, 0.0055);
    crisp(assembly, 0.008, 0.014, 0.028, 0.054 * s, -0.024, -0.008, titanium);
  }
  // Angled brass deflector & recessed ejection window on right receiver flank (visible on inspect!).
  crisp(assembly, 0.018, 0.034, 0.094, 0.052, 0.046, 0.025, carbon);
  crisp(assembly, 0.008, 0.028, 0.072, 0.055, 0.046, 0.025, steel);
  profile(
    assembly,
    0.018,
    [
      [0.074, 0.032],
      [0.096, 0.032],
      [0.088, 0.062],
      [0.072, 0.052],
    ],
    graphite,
    0.061,
    0.0014,
  );

  // Role-specific sci-fi combat stock!
  const end = long ? 0.405 : 0.393;
  if (open) {
    // DMR-14 skeletonized twin-strut aerospace stock + diagonal truss brace + titanium buffer rod + cheek saddle.
    ring(assembly, 0.02, 0.21, 0, 0.038, 0.285, titanium, false, 14);
    for (const y of [0.048, -0.046]) {
      hull(assembly, 0.046, 0.026, 0.174, end, y, slate, 0.24);
      hull(assembly, 0.056, 0.036, 0.212, 0.268, y, carbon, 0.24);
    }
    crisp(assembly, 0.022, 0.092, 0.022, 0, 0.0, 0.33, graphite);
    const truss = crisp(assembly, 0.016, 0.125, 0.018, 0, 0.0, 0.275, steel);
    truss.rotation.x = 0.62;
    profile(
      assembly,
      0.072,
      [
        [0.262, 0.06],
        [0.29, 0.08],
        [0.384, 0.08],
        [0.392, 0.032],
        [0.284, 0.028],
      ],
      ceramic,
      0,
      0.003,
    );
    crisp(assembly, 0.054, 0.01, 0.094, 0, 0.083, 0.336, rubber);
    knurledRing(assembly, 0.014, 0.014, -0.044, 0.052, 0.336, titanium, 12, 'x');
    ring(assembly, 0.008, 0.006, -0.052, 0.052, 0.336, steel, true, 12);
  } else if (long) {
    // SR-1 precision adjustable sniper stock: twin vertical guide posts, cheek wheel, skeleton cut & monopod!
    hull(assembly, 0.074, 0.088, 0.19, end, -0.022, carbon, 0.22);
    ring(assembly, 0.015, 0.19, 0, -0.066, 0.295, titanium, false, 12);
    // Twin exposed brushed-titanium vertical cheek-riser guide posts + raised cheek saddle.
    for (const pz of [0.275, 0.345]) {
      const post = ring(assembly, 0.009, 0.075, 0, 0.046, pz, titanium, false, 12);
      post.rotation.x = 0;
    }
    profile(
      assembly,
      0.086,
      [
        [0.22, 0.052],
        [0.26, 0.086],
        [0.38, 0.086],
        [0.392, 0.046],
        [0.24, 0.042],
      ],
      ceramic,
      0,
      0.003,
    );
    crisp(assembly, 0.066, 0.011, 0.114, 0, 0.089, 0.318, rubber);
    knurledRing(assembly, 0.016, 0.016, -0.05, 0.062, 0.31, titanium, 14, 'x');
    ring(assembly, 0.009, 0.006, -0.059, 0.062, 0.31, steel, true, 12);
    for (const s of sides) {
      crisp(assembly, 0.006, 0.01, 0.12, s * 0.04, 0.004, 0.305, violetTrim);
      crisp(assembly, 0.006, 0.0045, 0.084, s * 0.042, 0.004, 0.305, light);
    }
    // Rear precision adjustable monopod strut with knurled height wheel & rubber foot.
    const mp = ring(assembly, 0.011, 0.068, 0, -0.092, 0.355, steel, false, 12);
    mp.rotation.x = 0;
    knurledRing(assembly, 0.016, 0.012, 0, -0.086, 0.355, titanium, 12, 'y');
    crisp(assembly, 0.028, 0.012, 0.036, 0, -0.126, 0.355, rubber);
  } else {
    // AR-30 telescoping carbine stock with exposed titanium buffer tube, lock wheel & QD sling loop.
    ring(assembly, 0.022, 0.185, 0, 0.034, 0.282, titanium, false, 16);
    hull(assembly, 0.066, 0.084, 0.24, end, -0.004, carbon, 0.24);
    profile(
      assembly,
      0.082,
      [
        [0.218, 0.036],
        [0.262, 0.074],
        [0.376, 0.074],
        [0.39, 0.024],
        [0.244, 0.01],
      ],
      slate,
      0,
      0.003,
    );
    crisp(assembly, 0.06, 0.009, 0.108, 0, 0.077, 0.316, rubber);
    knurledRing(assembly, 0.013, 0.01, -0.044, 0.038, 0.295, titanium, 12, 'x');
    for (const s of sides) {
      crisp(assembly, 0.006, 0.012, 0.112, s * 0.044, 0.041, 0.305, graphite);
      crisp(assembly, 0.007, 0.0045, 0.068, s * 0.045, 0.041, 0.298, light);
      ring(assembly, 0.009, 0.01, s * 0.038, -0.032, 0.258, titanium, true, 12);
    }
  }
  // Contoured ribbed recoil buttpad.
  hull(assembly, 0.084, 0.172, end - 0.01, end + 0.036, -0.026, graphite, 0.2);
  hull(assembly, 0.086, 0.178, end + 0.036, end + 0.056, -0.026, rubber, 0.22);
  for (const s of sides) {
    for (let i = 0; i < 4; i++)
      crisp(assembly, 0.0035, 0.008, 0.02, s * 0.043, -0.01 - i * 0.016, end + 0.016, slate);
    fastener(assembly, s * 0.044, 0.028, end + 0.012, 0.0055);
  }

  // Heavy fluted dark-steel precision barrel + lathe-crowned multi-chambered muzzle brake!
  const length = long ? 0.818 : open ? 0.725 : 0.565;
  ring(assembly, 0.021, length - 0.13, 0, 0.021, -(length + 0.13) / 2, steel, false, 18);
  for (const s of sides) {
    crisp(assembly, 0.006, 0.007, length - 0.26, s * 0.02, 0.021, -(length + 0.22) / 2, carbon);
  }
  const mz = -length;
  lathe(
    assembly,
    [
      [0.018, -0.008],
      [0.028, -0.008],
      [0.034, 0.012],
      [0.022, 0.028],
    ],
    titanium,
    [0, 0.021, mz + 0.095],
    Math.PI / 2,
    16,
  );
  // Role-sized multi-chambered muzzle brake (3-baffle anti-materiel on SR-1!).
  const brakeLen = long ? 0.125 : 0.088;
  hull(assembly, long ? 0.078 : 0.06, long ? 0.066 : 0.054, mz + 0.006, mz + brakeLen, 0.021, graphite, 0.28);
  const baffles = long ? [0.026, 0.058, 0.09] : [0.03, 0.062];
  for (const off of baffles) {
    for (const s of sides) {
      crisp(assembly, 0.009, 0.026, 0.018, s * (long ? 0.038 : 0.029), 0.021, mz + off, boreDark);
    }
    crisp(assembly, 0.026, 0.009, 0.016, 0, long ? 0.052 : 0.048, mz + off, boreDark);
  }
  ring(assembly, long ? 0.036 : 0.032, 0.01, 0, 0.021, mz + brakeLen * 0.52, light, false, 18);
  ring(assembly, 0.027, 0.012, 0, 0.021, mz + 0.004, titanium, false, 18);
  ring(assembly, 0.018, 0.014, 0, 0.021, mz - 0.004, boreDark, false, 16);
  return mz - 0.016;
}

// Sculpted Armored Holographic Reflex Sight (AR-30 panoramic reflex) & Prism LPVO Hybrid (DMR-14)!
function holoOptic(parent, id, light) {
  const isDmr = id === 'marksman';
  const z = isDmr ? 0.045 : 0.091;
  const reticleY = isDmr ? 0.149 : 0.144;

  // Machined quick-detach Picatinny rail mount + knurled thumbscrew clamp.
  hull(parent, 0.084, 0.022, z - 0.056, z + 0.054, 0.112, carbon, 0.22);
  hull(parent, 0.076, 0.014, z - 0.046, z + 0.046, 0.123, graphite, 0.2);
  knurledRing(parent, 0.012, 0.014, -0.045, 0.112, z, titanium, 12, 'x');
  fastener(parent, 0.044, 0.112, z - 0.022, 0.005);
  fastener(parent, 0.044, 0.112, z + 0.022, 0.005);

  if (isDmr) {
    // DMR-14 sculpted prism-hybrid ACOG/LPVO optic with glowing top fiber-optic collector tube!
    lathe(
      parent,
      [
        [0.036, -0.055],
        [0.042, -0.044],
        [0.042, 0.028],
        [0.038, 0.046],
        [0.032, 0.056],
      ],
      graphite,
      [0, reticleY, z],
      Math.PI / 2,
      20,
    );
    hull(parent, 0.076, 0.018, z - 0.036, z + 0.034, 0.184, steel, 0.24);
    // Glowing amber fiber-optic daylight collector rod along top ridge!
    tube(
      parent,
      [
        [0, 0.194, z - 0.032],
        [0, 0.197, z],
        [0, 0.194, z + 0.032],
      ],
      0.0055,
      light,
      10,
      8,
    );
    knurledRing(parent, 0.015, 0.016, 0.044, reticleY, z, titanium, 14, 'x');
    knurledRing(parent, 0.014, 0.012, 0, 0.188, z - 0.014, brass, 12, 'y');
    for (const s of sides) {
      crisp(parent, 0.006, 0.022, 0.056, s * 0.041, reticleY - 0.014, z, honey);
      crisp(parent, 0.004, 0.018, 0.005, s * 0.035, reticleY, z + 0.036, light);
    }
  } else {
    // AR-30 panoramic armored EOTech-inspired reflex sight with side battery housing & rubber lip.
    for (const s of sides) {
      profile(
        parent,
        0.011,
        [
          [z - 0.038, 0.122],
          [z - 0.02, 0.18],
          [z + 0.024, 0.18],
          [z + 0.039, 0.122],
          [z + 0.023, 0.122],
          [z + 0.013, 0.166],
          [z - 0.011, 0.166],
          [z - 0.021, 0.122],
        ],
        graphite,
        s * 0.038,
        0.0014,
      );
      crisp(parent, 0.005, 0.026, 0.008, s * 0.044, 0.15, z + 0.014, slate);
      crisp(parent, 0.004, 0.02, 0.005, s * 0.036, 0.148, z + 0.027, light);
      crisp(parent, 0.015, 0.008, 0.038, s * 0.032, 0.178, z + 0.002, slate);
    }
    // Side cylindrical battery cap with knurled face + micro rubber brow bumper.
    ring(parent, 0.011, 0.044, 0.046, 0.128, z - 0.008, steel, false, 12);
    knurledRing(parent, 0.011, 0.01, 0.046, 0.128, z - 0.03, brass, 10, 'z');
    crisp(parent, 0.056, 0.005, 0.01, 0, 0.179, z + 0.021, rubber);
    // Canted 45-deg front backup iron sight.
    hull(parent, 0.028, 0.018, -0.334, -0.304, 0.112, graphite, 0.2);
    crisp(parent, 0.007, 0.018, 0.008, 0, 0.125, -0.319, light);
  }

  const pane = new T.Mesh(new T.PlaneGeometry(0.062, 0.044), holoGlass[id]);
  pane.position.set(0, reticleY, z);
  parent.add(pane);
  const holoMat = holoReticleMaterial(id);
  const reticle = new T.Mesh(new T.PlaneGeometry(0.06, 0.042), holoMat);
  reticle.position.set(0, reticleY, z + 0.0012);
  reticle.userData.dynamic = true;
  reticle.renderOrder = 3;
  parent.add(reticle);
  return holoMat;
}

// =========================================================================
// 2) AR-30 — MODULAR SCI-FI ASSAULT RIFLE ("Controlled Force. Full Automatic.")
// Ventilated M-LOK handguard, exposed copper gas tube & titanium regulator, right-rail PEQ
// laser box with pressure-pad cable, panoramic reflex sight & skeletonized carbine stock.
// =========================================================================
function rifle(assembly) {
  const light = lights.rifle,
    tip = chassis(assembly, 'rifle');

  // Ventilated M-LOK handguard revealing steel barrel & exposed copper gas tube!
  hull(assembly, 0.11, 0.106, -0.398, -0.125, 0.023, graphite, 0.26);
  hull(assembly, 0.094, 0.096, -0.436, -0.388, 0.024, carbon, 0.26);
  hull(assembly, 0.102, 0.1, -0.408, -0.394, 0.023, blue, 0.24);
  // Exposed curved copper gas tube + machined titanium gas-block regulator dial!
  tube(
    assembly,
    [
      [0, 0.064, -0.13],
      [0, 0.072, -0.26],
      [0, 0.064, -0.42],
    ],
    0.0075,
    copper,
    12,
    8,
  );
  hull(assembly, 0.046, 0.05, -0.456, -0.418, 0.046, slate, 0.22);
  knurledRing(assembly, 0.013, 0.016, 0, 0.068, -0.458, titanium, 12, 'z');

  // Sculpted clearcoat ceramic upper receiver shroud & rear bevel cap.
  hull(assembly, 0.116, 0.072, -0.169, 0.202, 0.056, ceramic, 0.22);
  hull(assembly, 0.112, 0.07, 0.201, 0.228, 0.053, dark, 0.24);
  emblem(assembly, 0, 0.053, 0.23, 0.024, light);

  // Ergonomic stippled angled foregrip / handstop right where leftHand cradles at z = -0.255!
  profile(
    assembly,
    0.046,
    [
      [-0.318, -0.028],
      [-0.196, -0.028],
      [-0.212, -0.052],
      [-0.294, -0.064],
      [-0.318, -0.052],
    ],
    polymer,
    0,
    0.003,
  );
  crisp(assembly, 0.05, 0.008, 0.11, 0, -0.032, -0.256, slate);

  // Right-rail AN/PEQ tactical laser/illuminator box with curved pressure-pad cable (merge-safe explicit X!).
  hullAt(assembly, 0.068, 0.034, 0.034, -0.34, -0.222, 0.026, graphite, 0.22);
  hullAt(assembly, 0.068, 0.036, 0.016, -0.32, -0.248, 0.026, slate, 0.2);
  ring(assembly, 0.0085, 0.012, 0.068, 0.026, -0.344, titanium, false, 12);
  ring(assembly, 0.0052, 0.004, 0.068, 0.026, -0.351, light, false, 10);
  knurledRing(assembly, 0.009, 0.008, 0.068, 0.046, -0.275, brass, 10, 'y');
  tube(
    assembly,
    [
      [0.064, 0.042, -0.232],
      [0.056, 0.072, -0.215],
      [0.028, 0.095, -0.225],
    ],
    0.0042,
    rubber,
    10,
    6,
  );
  crisp(assembly, 0.024, 0.006, 0.048, 0.012, 0.102, -0.228, rubber);

  for (const s of sides) {
    const x = 0.06 * s;
    profile(
      assembly,
      0.011,
      [
        [-0.39, 0.072],
        [-0.33, 0.09],
        [-0.104, 0.09],
        [-0.165, 0.02],
        [-0.384, 0.02],
      ],
      ceramic,
      x,
      0.002,
    );
    profile(
      assembly,
      0.01,
      [
        [-0.376, 0.014],
        [-0.174, 0.014],
        [-0.212, -0.03],
        [-0.34, -0.03],
      ],
      slate,
      x,
      0.002,
    );
    vents(assembly, 0.067 * s, 0.045, -0.35, 7, 0.03, 0.024, 0.39);
    // M-LOK lower rail cooling slots.
    for (let i = 0; i < 3; i++) crisp(assembly, 0.006, 0.012, 0.038, 0.064 * s, -0.006, -0.23 - i * 0.056, boreDark);
    crisp(assembly, 0.0045, 0.0055, 0.142, 0.067 * s, 0.073, -0.274, light);
    profile(
      assembly,
      0.008,
      [
        [-0.16, 0.016],
        [-0.122, 0.068],
        [0.081, 0.068],
        [0.041, 0.016],
      ],
      blue,
      x,
      0.0014,
    );
    profile(
      assembly,
      0.007,
      [
        [0.053, 0.014],
        [0.094, 0.072],
        [0.194, 0.072],
        [0.195, 0.014],
      ],
      frost,
      x,
      0.001,
    );
    for (let i = 0; i < 3; i++)
      crisp(assembly, 0.0035, 0.028, 0.0085, 0.066 * s, 0.041, 0.114 + i * 0.019, carbon).rotation.x = 0.51;
    fastener(assembly, 0.066 * s, 0.041, 0.18, 0.006);
    fastener(assembly, 0.066 * s, -0.003, -0.184, 0.006);
    shell(assembly, 0.015, 0.046, 0.054, s * 0.056, -0.052, -0.057, graphite);
  }
  label(assembly, 'AR-30', -0.066, 0.044, -0.042, 0.106);
  crisp(assembly, 0.004, 0.018, 0.062, -0.064, 0.018, 0.036, carbon);
  const rSide = ammoDisplay(assembly, 0.056, 0.013, [-0.0665, 0.018, 0.036], -Math.PI / 2, 0x48ffe4, 10);
  const rRear = ammoDisplay(assembly, 0.058, 0.011, [0, 0.114, 0.147], 0, 0x48ffe4, 10);

  picatinny(assembly, 0.096, -0.34, 0.18, 0.052, 0.026);
  const holo = holoOptic(assembly, 'rifle', light);

  // Reciprocating tactical charging handle (exact pivot [0, 0.035, 0.094] preserved!).
  const slide = pivot(assembly, [0, 0.035, 0.094]);
  hull(slide, 0.146, 0.02, -0.022, 0.022, 0, graphite, 0.24);
  crisp(slide, 0.014, 0.014, 0.03, -0.074, 0, 0, titanium);
  crisp(slide, 0.01, 0.006, 0.022, -0.076, 0, 0, light);
  return { slide, magazine: powerBlock(assembly, 'rifle'), aimY: -0.144, tip, holo, displays: [rSide, rRear] };
}

// =========================================================================
// 3) DMR-14 — PRECISION MAGNETIC-DISC MARKSMAN RIFLE ("Every Shot Is a Decision.")
// Spoked amber rotary disc + side locking yoke + armored energy feed cable, open-lattice
// 5-coil barrel shroud, sculpted fiber-optic prism optic & skeletonized twin-tube stock.
// =========================================================================
function marksman(assembly) {
  const tip = chassis(assembly, 'marksman'),
    light = lights.marksman;

  hull(assembly, 0.098, 0.084, -0.292, 0.188, 0.058, dark, 0.22);
  // Open-lattice split twin magnetic accelerator rails + 5 brushed-copper induction coils!
  hull(assembly, 0.072, 0.02, -0.605, -0.285, 0.05, graphite, 0.24);
  hull(assembly, 0.072, 0.02, -0.605, -0.285, -0.006, graphite, 0.24);
  hull(assembly, 0.086, 0.058, -0.405, -0.286, 0.024, ceramic, 0.24);
  for (let i = 0; i < 5; i++) {
    const cz = -0.422 - i * 0.036;
    ring(assembly, 0.028, 0.011, 0, 0.022, cz, copper, false, 16);
    crisp(assembly, 0.054, 0.009, 0.012, 0, 0.022, cz - 0.017, light);
    // Ceramic upper radiator fins bridging barrel top.
    crisp(assembly, 0.044, 0.01, 0.012, 0, 0.064, cz, frost);
  }
  hull(assembly, 0.096, 0.07, -0.556, -0.512, 0.024, honey, 0.24);
  hull(assembly, 0.084, 0.072, -0.618, -0.542, 0.024, graphite, 0.24);

  // Articulated armored energy conduit curving from disc hub forward into the induction coils!
  tube(
    assembly,
    [
      [-0.072, 0.034, -0.105],
      [-0.064, 0.048, -0.21],
      [-0.052, 0.036, -0.34],
      [-0.038, 0.026, -0.425],
    ],
    0.0075,
    copper,
    16,
    8,
  );
  ring(assembly, 0.012, 0.014, -0.068, 0.042, -0.16, titanium, false, 12);

  // Stippled forend handstop at leftHand z = -0.285.
  profile(
    assembly,
    0.044,
    [
      [-0.355, -0.008],
      [-0.235, -0.008],
      [-0.252, -0.036],
      [-0.335, -0.044],
      [-0.355, -0.032],
    ],
    polymer,
    0,
    0.003,
  );

  for (const s of sides) {
    const x = 0.056 * s;
    profile(
      assembly,
      0.011,
      [
        [-0.31, 0.044],
        [-0.236, 0.09],
        [-0.078, 0.09],
        [-0.11, 0.049],
        [-0.227, 0.004],
        [-0.312, 0.004],
      ],
      frost,
      x,
      0.002,
    );
    profile(
      assembly,
      0.011,
      [
        [-0.265, -0.004],
        [-0.154, 0.026],
        [-0.116, -0.035],
        [-0.18, -0.06],
        [-0.255, -0.046],
      ],
      carbon,
      x,
      0.002,
    );
    vents(assembly, s * 0.063, 0.058, -0.225, 5, 0.026, 0.018, -0.42);
    profile(
      assembly,
      0.006,
      [
        [0.013, 0.07],
        [0.04, 0.091],
        [0.177, 0.091],
        [0.209, 0.044],
        [0.048, 0.044],
      ],
      ceramic,
      x,
      0.001,
    );
    crisp(assembly, 0.006, 0.008, 0.092, s * 0.061, 0.027, 0.089, light);
    crisp(assembly, 0.011, 0.01, 0.19, 0.037 * s, 0.044, -0.456, titanium);
    // Side drum housing collar + articulated locking yoke on left side.
    ring(assembly, 0.076, 0.013, x, 0.006, -0.045, graphite, true, 28);
    ring(assembly, 0.068, 0.015, x, 0.006, -0.045, honey, true, 28);
    fastener(assembly, 0.067 * s, 0.006, -0.045, 0.02);
  }
  // Left-flank articulated locking latch arm hugging the rotary plasma disc.
  crisp(assembly, 0.014, 0.024, 0.065, -0.072, 0.08, -0.052, titanium);
  label(assembly, 'DMR-14', -0.061, 0.067, 0.113, 0.112);
  const dSide = ammoDisplay(assembly, 0.088, 0.011, [-0.0645, 0.027, 0.089], -Math.PI / 2, 0xffb840, 14);

  picatinny(assembly, 0.099, -0.22, 0.14, 0.048, 0.026);
  const holo = holoOptic(assembly, 'marksman', light);

  // Reciprocating top precision bolt indicator (exact pivot [0, 0.068, 0.167] preserved!).
  const slide = pivot(assembly, [0, 0.068, 0.167]);
  hull(slide, 0.092, 0.04, -0.012, 0.049, 0, slate, 0.24);
  const dRear = ammoDisplay(slide, 0.052, 0.01, [0, 0.002, 0.053], 0, 0xffb840, 14);

  // Detailed turbine-spoked glowing plasma disc magazine (exact pivot [-0.073, 0.006, -0.045] preserved!).
  const disc = pivot(assembly, [-0.073, 0.006, -0.045]);
  for (const [x, r, w, m] of [
    [0.01, 0.06, 0.03, slate],
    [-0.002, 0.068, 0.018, carbon],
    [-0.013, 0.059, 0.01, light],
    [-0.021, 0.054, 0.012, graphite],
    [-0.027, 0.036, 0.008, copper],
    [-0.031, 0.025, 0.007, honey],
    [-0.036, 0.015, 0.005, titanium],
  ]) {
    ring(disc, r, w, x, 0, 0, m, true, 28);
  }
  for (let i = 0; i < 12; i++) {
    const angle = (i * tau) / 12;
    crisp(
      disc,
      0.006,
      0.016,
      0.0065,
      -0.029,
      0.045 * Math.cos(angle),
      0.045 * Math.sin(angle),
      i % 2 ? titanium : light,
    ).rotation.x = angle;
  }
  return { magazine: disc, slide, aimY: -0.149, tip, holo, displays: [dSide, dRear] };
}

// =========================================================================
// 4) SR-1 — HIGH-ENERGY PRECISION RAIL-SNIPER ("One Line. One Opportunity.")
// Open-truss barrel shroud, twin braided violet HV cables, lathe-bell precision variable-zoom
// scope with parallax wheel, throw-lever & bubble level, folded bipod & adjustable cheek/monopod stock.
// =========================================================================
function sniper(assembly) {
  const tip = chassis(assembly, 'sniper'),
    light = lights.sniper;

  // Open-truss skeletonized carbon-titanium barrel shroud revealing glowing violet accelerator collars!
  hull(assembly, 0.112, 0.1, -0.525, -0.175, 0.022, slate, 0.24);
  hull(assembly, 0.105, 0.094, -0.552, -0.514, 0.022, carbon, 0.24);
  hull(assembly, 0.084, 0.066, -0.608, -0.548, 0.022, ceramic, 0.24);
  // Twin extended forward rail-accelerator blades + violet accelerator rings.
  hull(assembly, 0.056, 0.018, -0.72, -0.54, 0.054, graphite, 0.24);
  hull(assembly, 0.056, 0.018, -0.72, -0.54, -0.01, graphite, 0.24);
  for (let i = 0; i < 3; i++) {
    ring(assembly, 0.029, 0.012, 0, 0.021, -0.56 - i * 0.065, titanium, false, 16);
    crisp(assembly, 0.044, 0.008, 0.012, 0, 0.021, -0.58 - i * 0.065, light);
  }
  for (const s of sides) crisp(assembly, 0.006, 0.008, 0.17, s * 0.03, 0.022, -0.635, light);

  // Twin curved braided high-voltage conduit cables feeding forward from side power core!
  for (const sy of [-1, 1]) {
    tube(
      assembly,
      [
        [0.068, 0.006 + sy * 0.022, -0.04],
        [0.072, 0.022 + sy * 0.026, -0.18],
        [0.068, 0.03 + sy * 0.02, -0.36],
        [0.054, 0.022 + sy * 0.014, -0.52],
      ],
      0.0065,
      sy > 0 ? steel : violetTrim,
      16,
      8,
    );
  }

  // Detailed folded tactical bipod with notched leg detents & rubber claw feet (tucked cleanly forward!).
  hull(assembly, 0.066, 0.024, -0.515, -0.455, -0.036, graphite, 0.2);
  for (const s of sides) {
    const leg = ring(assembly, 0.011, 0.22, s * 0.044, -0.038, -0.595, titanium, false, 12);
    leg.rotation.z = s * 0.045;
    for (let k = 0; k < 3; k++) ring(assembly, 0.014, 0.009, s * 0.044, -0.038, -0.54 - k * 0.045, steel, false, 10);
    ring(assembly, 0.017, 0.03, s * 0.046, -0.038, -0.708, rubber, false, 12);
    fastener(assembly, s * 0.034, -0.036, -0.485, 0.006);
  }

  hull(assembly, 0.114, 0.09, -0.171, 0.213, 0.047, ceramic, 0.22);
  hull(assembly, 0.118, 0.078, 0.214, 0.246, 0.05, graphite, 0.22);

  // Subtle sculpted forend palm shelf right at leftHand z = -0.325.
  profile(
    assembly,
    0.05,
    [
      [-0.388, -0.026],
      [-0.258, -0.026],
      [-0.274, -0.048],
      [-0.372, -0.05],
    ],
    polymer,
    0,
    0.003,
  );

  for (const s of sides) {
    const x = 0.056 * s;
    profile(
      assembly,
      0.014,
      [
        [-0.516, 0.063],
        [-0.479, 0.086],
        [-0.137, 0.086],
        [-0.104, 0.033],
        [-0.421, 0.026],
        [-0.5, -0.019],
      ],
      ceramic,
      x,
      0.002,
    );
    profile(
      assembly,
      0.013,
      [
        [-0.465, -0.024],
        [-0.4, 0.017],
        [-0.144, 0.017],
        [-0.164, -0.03],
      ],
      dark,
      x,
      0.002,
    );
    crisp(assembly, 0.005, 0.014, 0.23, x + s * 0.008, 0.054, -0.298, violetTrim);
    crisp(assembly, 0.006, 0.005, 0.188, x + s * 0.009, 0.054, -0.313, light);
    vents(assembly, 0.065 * s, -0.004, -0.328, 5, 0.024, 0.026, 0.41);
    fastener(assembly, 0.066 * s, 0.043, -0.466, 0.006);
    profile(
      assembly,
      0.008,
      [
        [-0.153, 0.076],
        [0.174, 0.076],
        [0.207, 0.05],
        [0.184, -0.016],
        [-0.099, -0.017],
      ],
      graphite,
      0.059 * s,
      0.0014,
    );
    for (let i = 0; i < 3; i++)
      crisp(assembly, 0.005, 0.047, 0.01, s * 0.065, 0.035, -0.117 + i * 0.023, light).rotation.x = -0.34;
    fastener(assembly, 0.065 * s, 0.036, 0.174, 0.006);
  }
  label(assembly, 'SR-1', -0.064, 0.033, 0.025, 0.11);
  picatinny(assembly, 0.092, -0.42, 0.18, 0.05, 0.026);

  // Flagship lathe-contoured variable-zoom precision scope (exact axis y = 0.176, z = 0.263 preserved!).
  hull(assembly, 0.056, 0.02, -0.155, 0.145, 0.106, graphite, 0.2);
  for (const z of [-0.127, 0.108]) {
    hull(assembly, 0.072, 0.074, z - 0.026, z + 0.026, 0.134, carbon, 0.22);
    ring(assembly, 0.053, 0.042, 0, 0.176, z, graphite, false, 20);
    for (const s of sides) {
      fastener(assembly, s * 0.052, 0.176, z, 0.0055);
      fastener(assembly, s * 0.038, 0.116, z, 0.0055);
    }
  }
  // Contoured central tube + smooth objective sunshade bell & ocular eyecup!
  ring(assembly, 0.042, 0.495, 0, 0.176, -0.01, dark, false, 32);
  lathe(
    assembly,
    [
      [0.042, 0],
      [0.046, 0.03],
      [0.063, 0.065],
      [0.066, 0.14],
      [0.064, 0.16],
    ],
    ceramic,
    [0, 0.176, -0.15],
    -Math.PI / 2,
    28,
  );
  ring(assembly, 0.066, 0.022, 0, 0.176, -0.305, graphite, false, 28);
  ring(assembly, 0.058, 0.01, 0, 0.176, -0.315, light, false, 28);
  lathe(
    assembly,
    [
      [0.042, 0],
      [0.048, 0.028],
      [0.056, 0.062],
      [0.061, 0.11],
      [0.062, 0.135],
    ],
    ceramic,
    [0, 0.176, 0.115],
    Math.PI / 2,
    28,
  );
  ring(assembly, 0.062, 0.01, 0, 0.176, 0.201, light, false, 28);
  knurledRing(assembly, 0.062, 0.036, 0, 0.176, 0.226, rubber, 24, 'z');
  ring(assembly, 0.062, 0.01, 0, 0.176, 0.25, titanium, false, 28);
  ring(assembly, 0.05, 0.004, 0, 0.176, 0.26, dark, false, 28);
  lens(assembly, 0.176, 0.263, 0.045);
  // Magnification throw-lever + mini bubble-level under rear ring!
  crisp(assembly, 0.01, 0.032, 0.012, -0.056, 0.214, 0.218, titanium).rotation.z = 0.65;
  crisp(assembly, 0.042, 0.012, 0.012, -0.048, 0.132, 0.108, graphite);
  crisp(assembly, 0.024, 0.006, 0.006, -0.048, 0.132, 0.115, amberLed);
  // Knurled precision windage turret (right), side parallax focus wheel (left) & tall elevation turret (top)!
  knurledRing(assembly, 0.024, 0.026, 0.05, 0.176, 0.008, graphite, 16, 'x');
  ring(assembly, 0.019, 0.008, 0.065, 0.176, 0.008, titanium, true, 16);
  knurledRing(assembly, 0.03, 0.022, -0.052, 0.176, 0.008, steel, 20, 'x');
  ring(assembly, 0.02, 0.008, -0.065, 0.176, 0.008, violetTrim, true, 16);
  hull(assembly, 0.05, 0.022, -0.022, 0.022, 0.222, slate, 0.22);
  knurledRing(assembly, 0.029, 0.024, 0, 0.242, 0, graphite, 18, 'y');
  const dialCap = ring(assembly, 0.023, 0.007, 0, 0.256, 0, titanium, false, 18);
  dialCap.rotation.x = 0;

  // Reciprocating oversized sniper bolt handle (exact pivot [0.075, 0.028, 0.131] preserved!).
  const slide = pivot(assembly, [0.075, 0.028, 0.131]);
  hull(slide, 0.038, 0.036, -0.038, 0.038, 0, dark, 0.24);
  ring(slide, 0.015, 0.042, 0.03, -0.006, 0.014, titanium, true, 14);
  knurledRing(slide, 0.018, 0.018, 0.052, -0.008, 0.014, steel, 12, 'x');
  crisp(slide, 0.04, 0.007, 0.034, 0, 0, 0.016, light);

  // Side-loading high-energy violet power core (exact pivot [0.075, 0.005, 0.035] preserved!).
  const core = pivot(assembly, [0.075, 0.005, 0.035]);
  hull(core, 0.049, 0.096, -0.079, 0.067, 0, graphite, 0.22);
  hull(core, 0.053, 0.099, -0.081, -0.054, 0, slate, 0.22);
  hull(core, 0.055, 0.105, 0.057, 0.076, 0, carbon, 0.22);
  for (let j = 0; j < 5; j++) {
    const z = -0.04 + j * 0.02;
    hull(core, 0.052, 0.095, z, z + 0.011, 0, j % 2 ? titanium : light, 0.2);
  }
  crisp(core, 0.012, 0.023, 0.12, 0.031, 0, 0.009, violetTrim);
  crisp(core, 0.014, 0.006, 0.075, 0.032, 0, 0.009, light);
  crisp(core, 0.029, 0.007, 0.004, 0, 0, 0.079, light);
  const sSide = ammoDisplay(assembly, 0.092, 0.013, [-0.062, 0.052, 0.042], -Math.PI / 2, 0xba9cff, 5);
  const sRear = ammoDisplay(assembly, 0.052, 0.011, [0, 0.092, 0.205], 0, 0xba9cff, 5);
  return { slide, magazine: core, aimY: -0.176, tip, displays: [sSide, sRear] };
}

// =========================================================================
// 5) SG-9 — HEAVY BREACHING PLASMA SCATTERGUN ("Eight Pellets. Close-Range Devastation.")
// =========================================================================
// 5) SG-9 — HEAVY PUMP-ACTION TACTICAL BREACHING SHOTGUN ("Eight pellets. Close-range devastation.")
// Authentic heavy 12-gauge Benelli M4 / SPAS-12 / Halo M45D silhouette: NO hanging rifle box mag!
// Single massive cylindrical 12ga barrel inside perforated ventilated heat-shield exposing dynamic
// molten thermal coils, parallel full-length underbarrel tubular magazine + figure-8 CNC clamp,
// stepped 6-prong door-breacher standoff choke, open right-side ejection port + reciprocating steel
// bolt, wrap-around ribbed pump forend + twin sliding titanium action bars, left-receiver 5-shell
// tactical side-saddle (3 static + 2 animated reload shells) & skeletonized breaching buttstock!
// =========================================================================
function shotgunShellMesh(parent, x, y, z, rotZ = 0) {
  const brassBase = ring(parent, 0.0118, 0.017, x, y - 0.025, z, brass, false, 14);
  brassBase.rotation.set(0, 0, rotZ);
  const rim = ring(parent, 0.013, 0.004, x, y - 0.034, z, brass, false, 14);
  rim.rotation.set(0, 0, rotZ);
  const hullBody = ring(parent, 0.0112, 0.04, x, y + 0.003, z, crimsonLed, false, 14);
  hullBody.rotation.set(0, 0, rotZ);
  const band = ring(parent, 0.0115, 0.012, x, y + 0.006, z, amberLed, false, 14);
  band.rotation.set(0, 0, rotZ);
  const crimp = ring(parent, 0.0112, 0.009, x, y + 0.026, z, graphite, false, 14);
  crimp.rotation.set(0, 0, rotZ);
}

function shotgun(assembly) {
  const light = lights.shotgun;
  body(assembly, false);
  const tip = -0.7;

  // Dynamic thermal shader barrel jacket glowing molten orange-white under perforated heat-shield!
  const heatMat = createBarrelHeatMaterial();

  // Heavy chamfered forged shotgun receiver (clean sleek belly — ZERO protruding rifle box mag!).
  hull(assembly, 0.088, 0.072, -0.2, 0.16, 0.028, dark, 0.2);
  hull(assembly, 0.104, 0.068, -0.185, 0.135, 0.068, ceramic, 0.26);
  // Beveled underside loading-port bay + gleaming hinged titanium shell lifter spoon!
  crisp(assembly, 0.062, 0.012, 0.14, 0, -0.008, -0.07, boreDark);
  crisp(assembly, 0.046, 0.006, 0.118, 0, -0.016, -0.068, titanium).rotation.x = 0.06;
  // Open right-side ejection port showing a live chambered crimson-brass 12ga shell!
  crisp(assembly, 0.022, 0.036, 0.115, 0.044, 0.056, -0.072, boreDark);
  const chamberBrass = ring(assembly, 0.0115, 0.018, 0.036, 0.055, -0.042, brass, false, 12);
  chamberBrass.position.set(0.036, 0.055, -0.042);
  const chamberHull = ring(assembly, 0.011, 0.052, 0.036, 0.055, -0.076, crimsonLed, false, 12);
  chamberHull.position.set(0.036, 0.055, -0.076);
  // Reciprocating brushed-titanium bolt carrier + knurled charging handle on right flank!
  const bolt = pivot(assembly, [0.046, 0.054, -0.068]);
  hull(bolt, 0.02, 0.03, -0.048, 0.048, 0, titanium, 0.22);
  crisp(bolt, 0.01, 0.014, 0.042, 0.009, 0.002, 0.008, steel);
  ring(bolt, 0.0075, 0.034, 0.028, 0.002, 0.02, titanium, true, 12);
  ring(bolt, 0.0095, 0.012, 0.046, 0.002, 0.02, carbon, true, 12);

  // Skeletonized tactical breaching buttstock with raised cheek comb & thick rubber recoil buttpad!
  hull(assembly, 0.064, 0.056, 0.155, 0.235, 0.034, graphite, 0.24);
  profile(
    assembly,
    0.056,
    [
      [0.19, 0.056],
      [0.425, 0.052],
      [0.43, -0.088],
      [0.375, -0.086],
      [0.245, -0.02],
      [0.19, -0.018],
    ],
    dark,
    0,
    0.003,
  );
  // Triangular weight-reduction cutout shadow recess inside stock!
  profile(
    assembly,
    0.06,
    [
      [0.265, 0.026],
      [0.39, 0.024],
      [0.39, -0.046],
    ],
    boreDark,
    0,
    0.001,
  );
  // Raised slim stippled polymer cheek comb + thick grooved rubber buttpad + steel QD sling swivel.
  hull(assembly, 0.052, 0.014, 0.245, 0.415, 0.046, polymer, 0.24);
  hull(assembly, 0.072, 0.148, 0.425, 0.465, -0.016, rubber, 0.2);
  for (let i = 0; i < 5; i++) crisp(assembly, 0.074, 0.009, 0.014, 0, -0.07 + i * 0.026, 0.463, carbon);
  ring(assembly, 0.012, 0.016, -0.038, 0.022, 0.34, titanium, true, 12);

  // Massive single 12-gauge cylindrical heavy barrel (y = 0.058, z = -0.18..-0.68)!
  ring(assembly, 0.029, 0.5, 0, 0.058, -0.43, steel, false, 22);
  ring(assembly, 0.022, 0.04, 0, 0.058, -0.685, boreDark, false, 18);
  // Dynamic molten thermal jacket peeking inside staggered perforated heat-shield slots!
  const heatCore = new T.Mesh(new T.CylinderGeometry(0.032, 0.032, 0.34, 18), heatMat);
  heatCore.rotation.x = Math.PI / 2;
  heatCore.position.set(0, 0.058, -0.37);
  heatCore.userData.dynamic = true;
  assembly.add(heatCore);
  // Perforated ventilated steel upper heat-shield shroud wrapping over the heavy barrel!
  hull(assembly, 0.078, 0.046, -0.545, -0.195, 0.074, steel, 0.28);
  for (let i = 0; i < 6; i++) {
    const vz = -0.23 - i * 0.052;
    crisp(assembly, 0.082, 0.012, 0.018, 0, 0.094, vz, carbon);
    for (const s of sides) {
      crisp(assembly, 0.006, 0.024, 0.014, s * 0.04, 0.068, vz - 0.024, carbon);
      crisp(assembly, 0.008, 0.01, 0.026, s * 0.041, 0.084, vz, graphite);
    }
  }
  // Stepped circular Lathe door-breacher standoff muzzle crown with 6 jagged radial prongs!
  lathe(
    assembly,
    [
      [0.022, -0.055],
      [0.034, -0.055],
      [0.038, -0.035],
      [0.038, 0.01],
      [0.044, 0.022],
      [0.042, 0.052],
      [0.024, 0.052],
      [0.024, 0.01],
    ],
    carbon,
    [0, 0.058, -0.65],
    -Math.PI / 2,
    20,
  );
  const collar = new T.Mesh(new T.CylinderGeometry(0.039, 0.039, 0.014, 18), heatMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, 0.058, -0.635);
  collar.userData.dynamic = true;
  assembly.add(collar);
  for (let i = 0; i < 6; i++) {
    const a = (tau * i) / 6;
    const p = crisp(assembly, 0.012, 0.014, 0.028, Math.cos(a) * 0.036, 0.058 + Math.sin(a) * 0.036, -0.706, titanium);
    p.rotation.z = a;
  }

  // Prominent full-length underbarrel tubular 6-shell magazine + knurled titanium cap + CNC figure-8 clamp!
  ring(assembly, 0.024, 0.445, 0, -0.008, -0.402, graphite, false, 20);
  knurledRing(assembly, 0.0265, 0.026, 0, -0.008, -0.625, titanium, 14, 'z');
  ring(assembly, 0.014, 0.008, 0, -0.008, -0.64, honey, false, 12);
  // Heavy CNC figure-8 barrel/tube clamp tying barrel & tubular mag rock-solid!
  hull(assembly, 0.068, 0.112, -0.582, -0.548, 0.024, titanium, 0.28);
  for (const s of sides) {
    fastener(assembly, s * 0.036, 0.024, -0.565, 0.0065);
    crisp(assembly, 0.008, 0.018, 0.038, s * 0.038, -0.006, -0.565, carbon);
  }
  // Right-side compact tactical laser diode pod on clamp!
  ring(assembly, 0.012, 0.055, 0.048, -0.006, -0.56, graphite, false, 12);
  ring(assembly, 0.006, 0.006, 0.048, -0.006, -0.589, amberLed, false, 10);

  // Subtle side ceramic trim accents, bolts & crisp SG-9 stencil.
  for (const s of sides) {
    crisp(assembly, 0.006, 0.015, 0.24, s * 0.053, 0.072, -0.018, honey);
    crisp(assembly, 0.006, 0.006, 0.19, s * 0.055, 0.072, -0.04, light);
    fastener(assembly, s * 0.054, 0.082, -0.145, 0.006);
    fastener(assembly, s * 0.054, 0.082, 0.105, 0.006);
  }
  label(assembly, 'SG-9', -0.055, 0.072, 0.082, 0.072);
  picatinny(assembly, 0.102, -0.32, 0.11, 0.046, 0.025);

  // Iconic Left-Receiver 5-Shell Tactical Side-Saddle Carrier (cleanly below white ceramic bevel!):
  // 3 static brass/crimson-amber 12ga shells + 2 animated reload shells (`magazine`) flush in slots 4-5!
  hullAt(assembly, -0.058, 0.018, 0.026, -0.14, 0.095, 0.002, carbon, 0.2);
  for (let i = 0; i < 3; i++) {
    shotgunShellMesh(assembly, -0.072, 0.002, -0.114 + i * 0.044);
  }
  const mag = pivot(assembly, [-0.072, 0.002, 0.04]);
  for (let i = 0; i < 2; i++) {
    shotgunShellMesh(mag, 0, 0, -0.022 + i * 0.044);
  }

  // Low-profile armored CQB ghost-ring / breacher reflex sight (optical axis y = 0.140 preserved!).
  const sightZ = -0.02;
  hull(assembly, 0.084, 0.018, sightZ - 0.044, sightZ + 0.044, 0.102, graphite, 0.24);
  for (const s of sides) {
    profile(
      assembly,
      0.01,
      [
        [sightZ - 0.032, 0.11],
        [sightZ - 0.018, 0.168],
        [sightZ + 0.018, 0.168],
        [sightZ + 0.03, 0.11],
        [sightZ + 0.016, 0.11],
        [sightZ + 0.01, 0.154],
        [sightZ - 0.01, 0.154],
        [sightZ - 0.016, 0.11],
      ],
      carbon,
      s * 0.044,
      0.0014,
    );
    crisp(assembly, 0.005, 0.02, 0.008, s * 0.044, 0.14, sightZ + 0.024, light);
  }
  knurledRing(assembly, 0.01, 0.012, -0.048, 0.112, sightZ, titanium, 12, 'x');
  const sGlass = new T.Mesh(new T.PlaneGeometry(0.076, 0.046), holoGlass.shotgun);
  sGlass.position.set(0, 0.14, sightZ + 0.006);
  assembly.add(sGlass);
  const holo = holoReticleMaterial('shotgun');
  const sRet = new T.Mesh(new T.PlaneGeometry(0.074, 0.044), holo);
  sRet.position.set(0, 0.14, sightZ + 0.003);
  sRet.userData.dynamic = true;
  assembly.add(sRet);

  // Thick wrap-around ribbed tactical pump-action forend (`slide`) with twin titanium action bars!
  const slide = pivot(assembly, [0, -0.008, -0.35]);
  hull(slide, 0.086, 0.068, -0.118, 0.118, 0, polymer, 0.34);
  for (let i = 0; i < 7; i++) {
    crisp(slide, 0.092, 0.016, 0.014, 0, -0.002, -0.09 + i * 0.03, graphite);
  }
  crisp(slide, 0.078, 0.026, 0.016, 0, -0.028, -0.114, slate);
  crisp(slide, 0.078, 0.024, 0.016, 0, -0.026, 0.114, slate);
  // Twin gleaming titanium pump action transfer bars parented to `slide` -> rack cleanly into receiver!
  for (const s of sides) {
    crisp(slide, 0.009, 0.014, 0.28, s * 0.044, 0.018, 0.14, titanium);
    crisp(slide, 0.006, 0.008, 0.16, s * 0.046, 0.016, 0, light);
  }

  const dSide = ammoDisplay(assembly, 0.088, 0.014, [-0.055, 0.082, 0.015], -Math.PI / 2, 0xff9a28, 6);
  const dRear = ammoDisplay(assembly, 0.054, 0.012, [0, 0.092, 0.136], 0, 0xff9a28, 6);
  return {
    slide,
    magazine: mag,
    bolt,
    heatMat,
    extraParts: { bolt },
    aimY: -0.14,
    tip,
    holo,
    displays: [dSide, dRear],
  };
}

// =========================================================================
// 6) RG-7 — EXPERIMENTAL SPLIT-RAIL ELECTROMAGNETIC CANNON ("Piercing Hyper-Velocity Lance.")
// Wide-stance cantilevered LEFT & RIGHT open-top accelerator rails enclosing a deep 0.068m air
// channel with animated plasma surge core, 24fps crackling inter-rail lightning arcs & muzzle
// focal starburst! Left-flank docked cylindrical Cryo-Capacitor Core (`magazine`, NO bottom mag!),
// hinged flared radiator wing cowls (`ventLeft`/`ventRight`) & twin hydraulic recoil dampers!
// =========================================================================
function railgun(assembly) {
  const light = lights.railgun;
  body(assembly, false);
  const tip = -0.92;

  const railCoreMat = createRailCoreMaterial();
  const railArcMat = createRailArcMaterial();
  const muzzleCoreMat = createMuzzleChargeMaterial();

  // Heavy armored breech housing (z = -0.20..+0.22) + glowing emerald radiator cooling core!
  hull(assembly, 0.104, 0.092, -0.21, 0.22, 0.032, dark, 0.22);
  hull(assembly, 0.114, 0.068, -0.18, 0.14, 0.074, ceramic, 0.26);
  // Deep underslung structural spine + angled truss frame + ergonomic polymer foregrip cradle!
  hull(assembly, 0.064, 0.034, -0.58, -0.18, -0.018, steel, 0.24);
  hull(assembly, 0.058, 0.044, -0.37, -0.21, -0.036, polymer, 0.28);
  for (let i = 0; i < 4; i++) crisp(assembly, 0.062, 0.012, 0.012, 0, -0.054, -0.34 + i * 0.028, graphite);
  // Exposed twin brushed-titanium hydraulic recoil pistons linking breech to cantilevered rails!
  for (const s of sides) {
    ring(assembly, 0.011, 0.24, s * 0.048, -0.008, -0.3, titanium, false, 14);
    ring(assembly, 0.0155, 0.065, s * 0.048, -0.008, -0.21, steel, false, 14);
    fastener(assembly, s * 0.058, 0.076, -0.145, 0.006);
    fastener(assembly, s * 0.058, 0.076, 0.115, 0.006);
    // Braided HV power conduit curving from breech into each cantilevered rail!
    tube(
      assembly,
      [
        [s * 0.054, -0.014, -0.04],
        [s * 0.078, 0.012, -0.16],
        [s * 0.076, 0.042, -0.28],
        [s * 0.06, 0.044, -0.34],
      ],
      0.0078,
      s < 0 ? steel : copper,
      14,
      8,
    );
    ring(assembly, 0.013, 0.018, s * 0.078, 0.014, -0.16, titanium, false, 12);
    crisp(assembly, 0.005, 0.014, 0.24, s * 0.059, 0.072, -0.01, blue);
  }

  // Heavy counterweight bullpup stabilizer stock with exposed twin recoil dampers!
  hull(assembly, 0.088, 0.086, 0.2, 0.44, 0.032, frost, 0.24);
  hull(assembly, 0.094, 0.122, 0.43, 0.48, 0.016, rubber, 0.2);
  for (const s of sides) {
    crisp(assembly, 0.012, 0.028, 0.16, s * 0.046, 0.018, 0.31, boreDark);
    ring(assembly, 0.009, 0.155, s * 0.047, 0.018, 0.31, titanium, false, 12);
    ring(assembly, 0.013, 0.026, s * 0.047, 0.018, 0.255, steel, false, 12);
  }

  // Wide-stance CANTILEVERED LEFT & RIGHT SPLIT ACCELERATOR RAILS (open-top 0.068m air channel!).
  // Articulated pivots kick outward/rearward on firing, clamp inward during charging & spread on reload!
  const makeRailBlade = (side) => {
    const r = pivot(assembly, [side * 0.054, 0.044, -0.54]);
    // Main beveled dark gunmetal rail beam & inner titanium conductive track!
    hull(r, 0.032, 0.068, -0.37, 0.35, 0, graphite, 0.24);
    crisp(r, 0.008, 0.048, 0.72, -side * 0.018, 0, -0.01, titanium);
    crisp(r, 0.01, 0.018, 0.68, -side * 0.02, 0, -0.01, light);
    // Copper busbar laminations running along upper/lower edges facing the air gap.
    crisp(r, 0.018, 0.01, 0.7, -side * 0.008, 0.032, -0.01, copper);
    crisp(r, 0.018, 0.01, 0.7, -side * 0.008, -0.032, -0.01, copper);
    // Ceramic tapered outer armor shroud + beveled tungsten muzzle caliper prong!
    hullAt(r, side * 0.014, 0.016, 0.05, -0.26, 0.33, 0.004, ceramic, 0.28);
    hullAt(r, side * 0.006, 0.024, 0.04, -0.39, -0.26, 0, titanium, 0.26);
    crisp(r, 0.008, 0.018, 0.08, -side * 0.014, 0, -0.35, light);
    // 4 swept aerodynamic copper-wound electromagnetic induction stator fins!
    for (let i = 0; i < 4; i++) {
      const fz = 0.21 - i * 0.145;
      profile(
        r,
        0.024,
        [
          [fz - 0.022, -0.044],
          [fz + 0.018, -0.044],
          [fz + 0.028, 0.048],
          [fz - 0.01, 0.054],
        ],
        copper,
        side * 0.022,
        0.002,
      );
      crisp(r, 0.016, 0.028, 0.02, side * 0.032, 0.004, fz, titanium);
      crisp(r, 0.006, 0.018, 0.008, side * 0.04, 0.004, fz, light);
      fastener(r, side * 0.036, 0.038, fz, 0.0042);
    }
    return r;
  };
  const railLeft = makeRailBlade(-1);
  const railRight = makeRailBlade(1);

  // Inside the wide open-top central gap (`userData.dynamic = true`, merged per shader material!):
  // 1) Crossed electromagnetic plasma surge core (`vUv.y` runs breech -> muzzle!)
  const corePieces = [0, Math.PI / 2].map((ang) => {
    const g = new T.PlaneGeometry(0.052, 0.72);
    g.rotateX(-Math.PI / 2);
    g.rotateZ(ang);
    return g;
  });
  const coreStrip = new T.Mesh(mergeGeometries(corePieces, false), railCoreMat);
  corePieces.forEach((g) => g.dispose());
  coreStrip.position.set(0, 0.044, -0.54);
  coreStrip.userData.dynamic = true;
  assembly.add(coreStrip);
  // 2) Crossed 24fps procedural jagged inter-rail lightning arc planes!
  const arcPieces = [0.22, -0.22, Math.PI / 2].map((ang) => {
    const g = new T.PlaneGeometry(0.072, 0.7);
    g.rotateX(-Math.PI / 2);
    g.rotateZ(ang);
    return g;
  });
  const arcMesh = new T.Mesh(mergeGeometries(arcPieces, false), railArcMat);
  arcPieces.forEach((g) => g.dispose());
  arcMesh.position.set(0, 0.046, -0.55);
  arcMesh.userData.dynamic = true;
  assembly.add(arcMesh);
  // 3) Suspended muzzle focal starburst/vortex between the cantilevered rail tips!
  const muzzleCore = new T.Group();
  muzzleCore.position.set(0, 0.044, -0.9);
  muzzleCore.userData.dynamic = true;
  const mcPieces = [0, Math.PI / 2].map((ang) => {
    const g = new T.PlaneGeometry(0.24, 0.24);
    if (ang) g.rotateY(ang);
    return g;
  });
  const mcMesh = new T.Mesh(mergeGeometries(mcPieces, false), muzzleCoreMat);
  mcPieces.forEach((g) => g.dispose());
  mcMesh.userData.dynamic = true;
  muzzleCore.add(mcMesh);
  muzzleCore.scale.setScalar(0.001);
  assembly.add(muzzleCore);

  // Recessed glowing emerald radiator cooling fins beneath breech cowls!
  for (let i = 0; i < 5; i++) crisp(assembly, 0.076, 0.018, 0.008, 0, 0.068, 0.08 + i * 0.022, light);
  // Reciprocating top-rear thermal vent louver carriage (`slide`).
  const slide = pivot(assembly, [0, 0.082, 0.13]);
  hull(slide, 0.096, 0.032, -0.056, 0.058, 0, titanium, 0.24);
  for (let i = 0; i < 3; i++) crisp(slide, 0.098, 0.006, 0.014, 0, 0.012, -0.028 + i * 0.028, carbon).rotation.x = 0.35;
  for (const s of sides) crisp(slide, 0.012, 0.016, 0.072, s * 0.05, 0, 0, light);

  // Hinged articulated side radiator wing cowls (flare outward on fire + reload purge!).
  const makeVent = (side) => {
    const v = pivot(assembly, [side * 0.054, 0.048, 0.11]);
    hullAt(v, side * 0.008, 0.016, 0.054, -0.065, 0.065, 0, ceramic, 0.26);
    crisp(v, 0.008, 0.014, 0.095, -side * 0.002, 0.004, 0, light);
    for (let i = 0; i < 3; i++) crisp(v, 0.005, 0.034, 0.012, side * 0.017, 0.002, -0.034 + i * 0.034, carbon);
    return v;
  };
  const ventLeft = makeVent(-1);
  const ventRight = makeVent(1);

  // Left-flank recessed cradle & docked CYLINDRICAL CRYO-CAPACITOR CORE (`magazine`, zero bottom mag!).
  hullAt(assembly, -0.054, 0.024, 0.072, -0.132, 0.04, 0.036, boreDark, 0.24);
  for (const cz of [-0.118, 0.028]) hullAt(assembly, -0.066, 0.028, 0.064, cz - 0.012, cz + 0.012, 0.036, steel, 0.28);
  const mag = pivot(assembly, [-0.074, 0.036, -0.045]);
  // Machined cryo cylinder with knurled twist-lock titanium end-caps, emerald rings & steel cage ribs!
  ring(mag, 0.024, 0.128, 0, 0, 0, dark, false, 18);
  for (let j = 0; j < 4; j++) {
    ring(mag, 0.0258, 0.012, 0, 0, -0.039 + j * 0.026, light, false, 18);
  }
  knurledRing(mag, 0.0285, 0.018, 0, 0, -0.062, titanium, 12, 'z');
  knurledRing(mag, 0.0285, 0.018, 0, 0, 0.062, titanium, 12, 'z');
  for (let k = 0; k < 4; k++) {
    const a = (tau * k) / 4 + Math.PI / 4;
    crisp(mag, 0.0055, 0.0055, 0.118, Math.cos(a) * 0.027, Math.sin(a) * 0.027, 0, steel);
  }
  // Copper twist-lock contact prongs facing inward into cradle.
  crisp(mag, 0.014, 0.02, 0.045, 0.022, 0, 0, copper);

  // Sleek wide open-arch electromagnetic rangefinder holo optic (optical axis y = 0.150 preserved!).
  const optZ = -0.02;
  hull(assembly, 0.08, 0.016, optZ - 0.056, optZ + 0.054, 0.108, graphite, 0.24);
  for (const s of sides) {
    profile(
      assembly,
      0.01,
      [
        [optZ - 0.042, 0.114],
        [optZ - 0.016, 0.184],
        [optZ + 0.02, 0.184],
        [optZ + 0.036, 0.114],
        [optZ + 0.022, 0.114],
        [optZ + 0.012, 0.168],
        [optZ - 0.01, 0.168],
        [optZ - 0.022, 0.114],
      ],
      carbon,
      s * 0.045,
      0.0014,
    );
    crisp(assembly, 0.006, 0.028, 0.014, s * 0.049, 0.17, optZ - 0.022, light);
  }
  crisp(assembly, 0.092, 0.008, 0.028, 0, 0.186, optZ + 0.002, titanium);
  // Right-side laser rangefinder pod on optic mount.
  ring(assembly, 0.012, 0.05, 0.056, 0.132, optZ - 0.012, steel, false, 12);
  ring(assembly, 0.007, 0.006, 0.056, 0.132, optZ - 0.039, light, false, 10);
  const rGlass = new T.Mesh(new T.PlaneGeometry(0.078, 0.05), holoGlass.railgun);
  rGlass.position.set(0, 0.15, optZ + 0.008);
  assembly.add(rGlass);
  const holo = holoReticleMaterial('railgun');
  const rRet = new T.Mesh(new T.PlaneGeometry(0.076, 0.048), holo);
  rRet.position.set(0, 0.15, optZ + 0.004);
  rRet.userData.dynamic = true;
  assembly.add(rRet);

  label(assembly, 'RG-7', -0.058, 0.074, 0.078, 0.088);
  picatinny(assembly, 0.106, -0.24, 0.12, 0.05, 0.025);

  const dSide = ammoDisplay(assembly, 0.088, 0.014, [-0.059, 0.09, 0.052], -Math.PI / 2, 0x3ef8c6, 4);
  const dRear = ammoDisplay(assembly, 0.054, 0.012, [0, 0.094, 0.19], 0, 0x3ef8c6, 4);
  return {
    slide,
    magazine: mag,
    railLeft,
    railRight,
    ventLeft,
    ventRight,
    railCoreMat,
    railArcMat,
    muzzleCoreMat,
    muzzleCore,
    extraParts: { railLeft, railRight, ventLeft, ventRight },
    aimY: -0.15,
    tip,
    holo,
    displays: [dSide, dRear],
  };
}

// =========================================================================
// 7) K-01 — COMPOUND-BEVEL HOLLOW-GROUND TANTŌ VIBRO-BLADE
// Custom 3D diamond-section tantō BufferGeometry, live ionized plasma fuller pulse shader,
// jimped CNC spine, bolster capacitor cell, full-tang stippled handle & karambit retention ring!
// =========================================================================
function buildTantoBladeGeometry() {
  // Cross-section stations from bolster (y=0) to tantō primary point (y=0.258) to armor-piercing tip (y=0.415).
  // [y, spineX, ridgeX, edgeX, halfThickness]
  const stations = [
    [0.0, -0.048, -0.008, 0.048, 0.0115],
    [0.12, -0.049, -0.006, 0.05, 0.0108],
    [0.24, -0.047, -0.004, 0.046, 0.0094],
    [0.32, -0.036, -0.002, 0.033, 0.0068],
    [0.415, 0.012, 0.012, 0.012, 0.0005],
  ];
  // 6 profile vertices around each diamond-bevel ring:
  // 0: spine-front, 1: ridge-front, 2: razor edge, 3: ridge-back, 4: spine-back, 5: spine-mid-cap
  const pos = [],
    uv = [],
    idx = [];
  const ring = 5;
  for (let i = 0; i < stations.length; i++) {
    const [y, sx, rx, ex, ht] = stations[i];
    const v = y / 0.415;
    const pts = [
      [sx, y, ht * 0.65, 0.0],
      [rx, y, ht, 0.42],
      [ex, y, 0.0, 1.0],
      [rx, y, -ht, 0.42],
      [sx, y, -ht * 0.65, 0.0],
    ];
    for (const [px, py, pz, u] of pts) {
      pos.push(px, py, pz);
      uv.push(u, v);
    }
    if (i > 0) {
      const a = (i - 1) * ring;
      const b = i * ring;
      for (let j = 0; j < ring; j++) {
        const jn = (j + 1) % ring;
        idx.push(a + j, b + j, a + jn);
        idx.push(a + jn, b + j, b + jn);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  // Non-indexed vertex normals give razor-crisp compound-bevel specular facet edges!
  const flat = g.toNonIndexed();
  g.dispose();
  flat.computeVertexNormals();
  return flat;
}

function createVibroBladeMaterial() {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    toneMapped: false,
    uniforms: { uTime: { value: 0.0 } },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        // Travelling ionized cyan-white pulse along the blade fuller & edge filament!
        float wave = 0.55 + 0.45 * sin(vUv.y * 18.0 - uTime * 9.5);
        float core = 1.0 - smoothstep(0.08, 0.48, abs(vUv.x - 0.5));
        float tip = smoothstep(0.86, 1.0, vUv.y);
        vec3 col = mix(vec3(0.08, 0.78, 1.8), vec3(1.5, 2.35, 2.6), core * 0.72 + tip * 0.28);
        float alpha = clamp((core * 0.92 + tip * 0.35) * wave, 0.0, 1.0);
        gl_FragColor = vec4(col * alpha, alpha);
      }`,
  });
}

export function createKnife(assembly) {
  // True 3D compound-bevel honed titanium tantō blade!
  const bladeGeom = buildTantoBladeGeometry();
  const blade = new T.Mesh(bladeGeom, titanium);
  blade.position.set(0, -0.015, 0.048);
  assembly.add(blade);

  // Dark DLC anodized inner flat bevel plates + merged live ionized vibro-edge fuller shader strips!
  const bladeMat = createVibroBladeMaterial();
  const bladeFxPieces = [];
  for (const side of sides) {
    const fz = 0.048 + side * 0.0108;
    plate(
      assembly,
      [
        [-0.041, 0.008],
        [-0.042, 0.232],
        [-0.026, 0.312],
        [0.008, 0.365],
        [-0.006, 0.16],
        [-0.007, 0.008],
      ],
      0.0024,
      [0, -0.015, fz],
      carbon,
      0.0005,
      1,
    );
    const pulseG = new T.PlaneGeometry(0.011, 0.285);
    pulseG.translate(-0.016, 0.14, 0.048 + side * 0.0132);
    bladeFxPieces.push(pulseG);
    // Razor-edge ionized plasma micro-line.
    const edgeG = new T.PlaneGeometry(0.0045, 0.26);
    edgeG.rotateZ(0.03);
    edgeG.translate(0.044, 0.115, 0.048 + side * 0.003);
    bladeFxPieces.push(edgeG);
  }
  const bladeFx = new T.Mesh(mergeGeometries(bladeFxPieces, false), bladeMat);
  bladeFxPieces.forEach((g) => g.dispose());
  bladeFx.userData.dynamic = true;
  assembly.add(bladeFx);
  // Machined CNC spine serrations & thumb-ramp jimping notches.
  for (let i = 0; i < 6; i++)
    crisp(assembly, 0.013, 0.014, 0.016, -0.052, 0.062 + i * 0.026, 0.048, graphite).rotation.z = 0.48;
  for (let i = 0; i < 4; i++)
    crisp(assembly, 0.01, 0.008, 0.018, -0.051, -0.005 + i * 0.013, 0.048, steel);

  // Machined titanium power bolster housing embedded glowing cyan vibro-capacitor cell!
  hull(assembly, 0.112, 0.042, 0.016, 0.08, -0.02, titanium, 0.28);
  hull(assembly, 0.132, 0.022, 0.018, 0.078, -0.032, graphite, 0.26);
  for (const side of sides) {
    crisp(assembly, 0.018, 0.012, 0.005, side * 0.052, -0.02, 0.081, knifeGlow);
    fastener(assembly, side * 0.046, -0.014, 0.048, 0.0065);
  }
  // Swept angled protective quillon finger guard!
  plate(
    assembly,
    [
      [-0.088, -0.014],
      [0.088, -0.014],
      [0.072, 0.014],
      [-0.072, 0.014],
    ],
    0.064,
    [0, -0.038, 0.048],
    graphite,
    0.003,
    1,
  );
  // Contoured full-tang ergonomic handle: brushed titanium tang + stippled polymer scales + hex rivets!
  shell(assembly, 0.034, 0.142, 0.042, 0, -0.11, 0.048, titanium);
  for (const side of sides) {
    shell(assembly, 0.012, 0.128, 0.046, side * 0.021, -0.11, 0.048, polymer);
    for (let i = 0; i < 4; i++)
      crisp(assembly, 0.005, 0.007, 0.048, side * 0.026, -0.068 - i * 0.026, 0.048, graphite);
    for (const ry of [-0.075, -0.145]) fastener(assembly, side * 0.028, ry, 0.048, 0.0065);
  }
  // Recessed glowing micro-capacitor spine slit along back of handle!
  crisp(assembly, 0.008, 0.088, 0.006, 0, -0.106, 0.026, knifeGlow);

  // Chamfered karambit-style tactical retention ring & tungsten glass-breaker pommel at base!
  const retRing = new T.Mesh(new T.TorusGeometry(0.036, 0.0095, 10, 22), titanium);
  retRing.position.set(0, -0.214, 0.048);
  assembly.add(retRing);
  const breaker = new T.Mesh(new T.ConeGeometry(0.012, 0.032, 6), steel);
  breaker.rotation.z = Math.PI;
  breaker.position.set(0, -0.265, 0.048);
  assembly.add(breaker);

  // Exact alignment offset preserved for rightHand grip & tests/actions.test.js (0.014 m)!
  for (const piece of assembly.children) {
    piece.position.y += 0.1;
    piece.position.z -= 0.048;
  }
  assembly.scale.setScalar(0.79);
  return { bladeMat };
}

export function createEquipment(assembly, id) {
  const design = { pistol, rifle, sniper, marksman, shotgun, railgun }[id](assembly);
  const cell = design.magazine;
  cell.name = id + '-cell';
  design.slide.name = id + '-indicator';
  return design;
}
