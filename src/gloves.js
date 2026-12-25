import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  DataTexture,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Quaternion,
  RepeatWrapping,
  RGBAFormat,
  ShaderMaterial,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  TubeGeometry,
  UnsignedByteType,
  Vector2,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { suits } from './armor.js';
import { palette, box, oval, pivot, plate, rod, limb } from './geometry.js';
import { setMappedWeaponDetailMaps } from './batching.js';

const { silver, ceramic } = palette;
const { trim: blueTrim, highlight: blueHighlight } = suits.blue;

// Compact low-poly shared digit primitives (~75% fewer triangles on 1 cm phalanges/joints).
const digitSphere = new SphereGeometry(1, 8, 6);
const digitCyl = new CylinderGeometry(1, 1, 1, 7);
const digitUp = new Vector3(0, 1, 0);
const digitA = new Vector3(),
  digitB = new Vector3(),
  digitD = new Vector3();

function digitOval(parent, size, position, material) {
  const m = new Mesh(digitSphere, material);
  m.scale.set(...size);
  m.position.set(...position);
  parent.add(m);
  return m;
}
function digitRod(parent, start, end, radius, material) {
  digitA.set(...start);
  digitB.set(...end);
  digitD.subVectors(digitB, digitA);
  const len = digitD.length();
  const m = new Mesh(digitCyl, material);
  m.position.copy(digitA).add(digitB).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(digitUp, digitD.multiplyScalar(1 / Math.max(1e-6, len)));
  m.scale.set(radius, len, radius);
  parent.add(m);
  return m;
}
function digitLimb(parent, start, end, radiusA, radiusB, material) {
  digitA.set(...start);
  digitB.set(...end);
  digitD.subVectors(digitB, digitA);
  const len = digitD.length();
  const m = new Mesh(new CylinderGeometry(radiusB, radiusA, len, 7), material);
  m.position.copy(digitA).add(digitB).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(digitUp, digitD.multiplyScalar(1 / Math.max(1e-6, len)));
  parent.add(m);
  return m;
}

// Procedural close-up PBR micro-textures baked once at startup (zero DOM dependency):
// 1) Tactical carbon-hex ballistic Kevlar weave (albedo + tangent-space normal) for undersuit & glove liner.
// 2) Fine brushed aerospace alloy micro-normal for clearcoat armor plates & machined gunmetal.
function buildFirstPersonTextures() {
  const N = 128;
  const weaveCol = new Uint8Array(N * N * 4);
  const weaveNorm = new Uint8Array(N * N * 4);
  const metalNorm = new Uint8Array(N * N * 4);
  const hWeave = new Float32Array(N * N);
  const hMetal = new Float32Array(N * N);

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

      // Tactile ballistic carbon-hex diamond weave + subtle ripstop thread.
      const gx = u * 16,
        gy = v * 16;
      const d1 = Math.abs((((gx + gy) % 1) + 1) % 1 - 0.5) * 2;
      const d2 = Math.abs((((gx - gy) % 1) + 1) % 1 - 0.5) * 2;
      const cell = Math.min(1, Math.max(0, 1 - Math.pow(Math.max(d1, d2), 2.3)));
      const rib = 0.5 + 0.5 * Math.sin(v * 16 * Math.PI * 2);
      const w = cell * 0.8 + rib * 0.2;
      hWeave[idx] = w;

      const shade = Math.round((0.7 + 0.34 * w) * 255);
      const k = idx * 4;
      weaveCol[k] = Math.round(shade * 0.86);
      weaveCol[k + 1] = Math.round(shade * 0.92);
      weaveCol[k + 2] = Math.min(255, Math.round(shade * 1.04));
      weaveCol[k + 3] = 255;

      // Fine anisotropic brushed grain for aerospace clearcoat & machined titanium/gunmetal.
      const streak = noise(u * 0.25, v, 32, 19) * 0.65 + noise(u * 0.125, v, 64, 53) * 0.35;
      const micro = noise(u, v, 32, 97) * 0.35;
      hMetal[idx] = streak * 0.72 + micro * 0.28;
    }
  }

  for (let y = 0; y < N; y++) {
    const ym = (y - 1 + N) & (N - 1),
      yp = (y + 1) & (N - 1);
    for (let x = 0; x < N; x++) {
      const xm = (x - 1 + N) & (N - 1),
        xp = (x + 1) & (N - 1);
      const dwx = (hWeave[y * N + xp] - hWeave[y * N + xm]) * 2.2;
      const dwy = (hWeave[yp * N + x] - hWeave[ym * N + x]) * 2.2;
      const dmx = (hMetal[y * N + xp] - hMetal[y * N + xm]) * 1.4;
      const dmy = (hMetal[yp * N + x] - hMetal[ym * N + x]) * 1.4;
      const k = (y * N + x) * 4;
      weaveNorm[k] = Math.round(Math.min(1, Math.max(0, 0.5 - dwx * 0.5)) * 255);
      weaveNorm[k + 1] = Math.round(Math.min(1, Math.max(0, 0.5 - dwy * 0.5)) * 255);
      weaveNorm[k + 2] = 235;
      weaveNorm[k + 3] = 255;

      metalNorm[k] = Math.round(Math.min(1, Math.max(0, 0.5 - dmx * 0.5)) * 255);
      metalNorm[k + 1] = Math.round(Math.min(1, Math.max(0, 0.5 - dmy * 0.5)) * 255);
      metalNorm[k + 2] = 242;
      metalNorm[k + 3] = 255;
    }
  }

  const makeTex = (data, repX, repY) => {
    const t = new DataTexture(data, N, N, RGBAFormat, UnsignedByteType);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.repeat.set(repX, repY);
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  };
  return {
    weaveMap: makeTex(weaveCol, 3.5, 4.5),
    weaveBump: makeTex(weaveNorm, 3.5, 4.5),
    metalBump: makeTex(metalNorm, 3.0, 3.0),
  };
}

const { weaveMap, weaveBump, metalBump } = buildFirstPersonTextures();

// First-person AAA aerospace exosuit materials (multi-material contrast — NO plastic-blue monotony!):
// Deep anodized clearcoat sapphire-cobalt + crisp satin Aero-Ceramic White bevels + cold brushed titanium
// + dark anodized gunmetal frame + carbon-hex ballistic Kevlar sleeve.
const armorShell = new MeshStandardMaterial({
  color: 0x184cc2,
  roughness: 0.2,
  metalness: 0.44,
  envMapIntensity: 1.35,
  normalMap: metalBump,
  normalScale: new Vector2(0.14, 0.14),
});
const armorAccent = new MeshStandardMaterial({
  color: 0x2f6be8,
  roughness: 0.19,
  metalness: 0.48,
  envMapIntensity: 1.35,
  normalMap: metalBump,
  normalScale: new Vector2(0.12, 0.12),
});
const armorCeramic = new MeshStandardMaterial({
  color: 0xe6eef6,
  roughness: 0.22,
  metalness: 0.18,
  envMapIntensity: 1.3,
  normalMap: metalBump,
  normalScale: new Vector2(0.09, 0.09),
});
const armorTrim = new MeshStandardMaterial({
  color: 0x11275c,
  roughness: 0.34,
  metalness: 0.52,
  normalMap: metalBump,
  normalScale: new Vector2(0.16, 0.16),
});
const gunmetal = new MeshStandardMaterial({
  color: 0x222a38,
  roughness: 0.34,
  metalness: 0.74,
  normalMap: metalBump,
  normalScale: new Vector2(0.18, 0.18),
});
const gunmetalDark = new MeshStandardMaterial({
  color: 0x141923,
  roughness: 0.44,
  metalness: 0.62,
});
const alloy = new MeshStandardMaterial({
  color: 0x5c6b82,
  roughness: 0.26,
  metalness: 0.84,
  normalMap: metalBump,
  normalScale: new Vector2(0.15, 0.15),
});
const titanium = new MeshStandardMaterial({
  color: 0xa8b6c8,
  roughness: 0.18,
  metalness: 0.9,
  normalMap: metalBump,
  normalScale: new Vector2(0.12, 0.12),
});
const weave = new MeshStandardMaterial({
  color: 0x202734,
  map: weaveMap,
  normalMap: weaveBump,
  normalScale: new Vector2(0.68, 0.68),
  roughness: 0.84,
  metalness: 0.08,
});
const weaveDark = new MeshStandardMaterial({
  color: 0x151a24,
  map: weaveMap,
  normalMap: weaveBump,
  normalScale: new Vector2(0.62, 0.62),
  roughness: 0.88,
  metalness: 0.08,
});
const rubberPad = new MeshStandardMaterial({
  color: 0x10141c,
  normalMap: weaveBump,
  normalScale: new Vector2(0.55, 0.55),
  roughness: 0.9,
  metalness: 0.06,
});
const visorScreen = new MeshStandardMaterial({
  color: 0x070d18,
  roughness: 0.06,
  metalness: 0.9,
  envMapIntensity: 1.5,
});
const opticCyan = new MeshStandardMaterial({
  color: 0xbcfaff,
  emissive: 0x20dcff,
  emissiveIntensity: 1.55,
  roughness: 0.2,
});
const stencilWhite = new MeshStandardMaterial({
  color: 0xeaf1fa,
  roughness: 0.32,
  metalness: 0.16,
});

export function setGloveMaterialQuality(usePhysical = true, useMaps = true) {
  const boost = usePhysical ? 1.45 : 1.25;
  armorShell.envMapIntensity = boost;
  armorAccent.envMapIntensity = boost;
  armorCeramic.envMapIntensity = usePhysical ? 1.4 : 1.2;
  visorScreen.envMapIntensity = usePhysical ? 1.65 : 1.35;
  const nMap = useMaps ? metalBump : null;
  for (const m of [armorShell, armorAccent, armorCeramic, armorTrim, gunmetal, alloy, titanium]) {
    if (m.normalMap !== nMap) {
      m.normalMap = nMap;
      m.needsUpdate = true;
    }
  }
  const wMap = useMaps ? weaveBump : null;
  setMappedWeaponDetailMaps(useMaps);
  for (const m of [weave, weaveDark, rubberPad]) {
    if (m.normalMap !== wMap) {
      m.normalMap = wMap;
      m.needsUpdate = true;
    }
  }
}

const signedPower = (x, p) => Math.sign(x) * Math.pow(Math.abs(x), p);

// Anatomical elliptical/faceted sleeve loft along the forearm (+Z toward elbow).
function sleeve(group, rings, material, start = 0, end = Math.PI * 2, power = 0.92, segs = 14) {
  const vertices = [],
    uv = [],
    indices = [];
  for (let i = 0; i < rings.length; i++) {
    const [z, rx, ry = rx, sweep = 0] = rings[i];
    for (let j = 0; j <= segs; j++) {
      const a = start + ((end - start) * j) / segs;
      const c = Math.cos(a),
        s = Math.sin(a);
      vertices.push(
        rx * signedPower(c, power),
        ry * signedPower(s, power),
        z + sweep * Math.cos(((a - start) / (end - start)) * Math.PI * 2),
      );
      uv.push(j / segs, i / (rings.length - 1));
      if (i && j) {
        const k = i * (segs + 1) + j;
        indices.push(k - segs - 2, k - segs - 1, k, k - segs - 2, k, k - 1);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  group.add(new Mesh(geometry, material));
}

// Anatomical elliptical forearm cross-section profile (wider across wrist/ulna than deep,
// muscular athletic forearm taper with zero skinny pinched toy wrist!).
const armProfile = [
  [0.044, 0.047, 0.039],
  [0.082, 0.056, 0.047],
  [0.148, 0.066, 0.056],
  [0.24, 0.075, 0.064],
  [0.34, 0.079, 0.068],
  [0.49, 0.076, 0.066],
];
function armRadii(z) {
  let i = 1;
  while (i < armProfile.length - 1 && armProfile[i][0] < z) i++;
  const [z0, rx0, ry0] = armProfile[i - 1],
    [z1, rx1, ry1] = armProfile[i];
  const t = Math.max(0, Math.min(1, (z - z0) / (z1 - z0)));
  return [rx0 + (rx1 - rx0) * t, ry0 + (ry1 - ry0) * t];
}

// Faceted 3D beveled vambrace armor plate hugging the elliptical forearm with crisp chamfered edges!
function armorPlate(arm, mat, rows, center = 0, segs = 12, facetPower = 0.82) {
  const xyz = [],
    uv = [],
    indices = [];
  for (const [i, [z, span, lift, sweep = 0]] of rows.entries()) {
    for (let j = 0; j <= segs; j++) {
      const u = (2 * j) / segs - 1;
      const depth = z + sweep * (1 - Math.abs(u));
      const a = Math.PI / 2 + center + span * u;
      const [rx, ry] = armRadii(depth);
      // Crisp 45-degree chamfer bevels on lateral plate borders (no paper-thin floating edges!).
      const edgeBevel = j === 0 || j === segs ? 0.18 : j === 1 || j === segs - 1 ? 0.84 : 1.0;
      const ridgeBoost = 1.0 + 0.06 * (1 - Math.abs(u));
      const h = lift * edgeBevel * ridgeBoost;
      const px = (rx + h) * signedPower(Math.cos(a), facetPower);
      const py = (ry + h) * signedPower(Math.sin(a), facetPower);
      xyz.push(px, py, depth);
      uv.push(j / segs, i / (rows.length - 1));
      if (i && j) {
        const k = i * (segs + 1) + j;
        indices.push(k - segs - 2, k - segs - 1, k, k - segs - 2, k, k - 1);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(xyz, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  const mesh = new Mesh(g, mat);
  arm.add(mesh);
  return mesh;
}

// Sculpted 3D multi-plate aerospace dorsal bracer (asymmetric left wrist OLED bay vs right stabilizer rail!).
function bracer(arm, sign) {
  // Deep anodized gunmetal inner dorsal frame anchoring all modular armor plates.
  armorPlate(
    arm,
    gunmetalDark,
    [
      [0.076, 0.72, 0.001],
      [0.092, 0.86, 0.004],
      [0.18, 0.9, 0.004],
      [0.32, 0.86, 0.004],
      [0.49, 0.76, 0.001],
    ],
    0,
    14,
    0.84,
  );

  // Sculpted angular aero-ceramic + sapphire wrist collar guard curving cleanly over the wrist joint.
  armorPlate(
    arm,
    armorShell,
    [
      [0.068, 0.62, 0.001],
      [0.076, 0.76, 0.007, -0.01],
      [0.102, 0.82, 0.009, 0.014],
      [0.11, 0.78, 0.003, 0.014],
    ],
    0,
    12,
    0.8,
  );
  // Crisp aero-ceramic leading wrist brow + brushed-titanium mechanical locking bevel!
  armorPlate(
    arm,
    armorCeramic,
    [
      [0.074, 0.44, 0.0085, -0.007],
      [0.086, 0.46, 0.0098, -0.005],
      [0.092, 0.42, 0.0088, -0.004],
    ],
    0,
    10,
    0.8,
  );
  armorPlate(
    arm,
    titanium,
    [
      [0.094, 0.24, 0.0096, -0.003],
      [0.1, 0.24, 0.0096, -0.003],
    ],
    0,
    8,
    0.82,
  );

  // Twin sculpted faceted fore-bracer armor plates flanking the center spine channel.
  for (const side of [-1, 1]) {
    armorPlate(
      arm,
      armorShell,
      [
        [0.112, 0.16, 0.002],
        [0.122, 0.28, 0.011, 0.008],
        [0.178, 0.3, 0.012],
        [0.242, 0.29, 0.011, 0.018],
        [0.252, 0.25, 0.003, 0.018],
      ],
      0.56 * side,
      10,
      0.8,
    );
    // Angled aero-ceramic upper chamfer highlight strip along outer ridge.
    armorPlate(
      arm,
      armorCeramic,
      [
        [0.128, 0.068, 0.0124],
        [0.18, 0.068, 0.0134],
        [0.236, 0.032, 0.0122],
      ],
      0.73 * side,
      6,
      0.8,
    );
    // Recessed dark cooling gill vents + real machined titanium hex fasteners.
    for (let i = 0; i < 3; i++) {
      const z = 0.15 + 0.016 * i;
      armorPlate(
        arm,
        gunmetalDark,
        [
          [z, 0.088, 0.0125, 0.004],
          [z + 0.008, 0.088, 0.0125, 0.004],
        ],
        0.57 * side,
        4,
      );
    }
    for (const z of [0.128, 0.228]) {
      const a = Math.PI / 2 + side * 0.56;
      const [rx, ry] = armRadii(z);
      const pt = (h) => [
        (rx + h) * signedPower(Math.cos(a), 0.8),
        (ry + h) * signedPower(Math.sin(a), 0.8),
        z,
      ];
      rod(arm, pt(0.008), pt(0.0125), 0.0052, gunmetalDark);
      rod(arm, pt(0.0125), pt(0.0133), 0.0028, titanium);
    }
  }

  // Asymmetric dorsal center bay:
  // Left forearm (prominent with rifles!) -> sleek recessed tactical wrist-computer OLED display!
  // Right forearm -> machined recoil-stabilizer spine with titanium cooling ribs & slim telemetry bar!
  armorPlate(
    arm,
    gunmetal,
    [
      [0.114, 0.26, 0.003, 0.01],
      [0.126, 0.25, 0.01, 0.006],
      [0.184, 0.25, 0.01],
      [0.236, 0.23, 0.01, 0.01],
      [0.246, 0.19, 0.004, 0.01],
    ],
    0,
    10,
    0.82,
  );
  if (sign < 0) {
    // Dark obsidian recessed wrist-computer glass bezel + 3 crisp tactical OLED bars.
    armorPlate(
      arm,
      visorScreen,
      [
        [0.128, 0.18, 0.0112, 0.005],
        [0.182, 0.185, 0.0115],
        [0.226, 0.165, 0.0112, 0.005],
      ],
      0,
      8,
      0.84,
    );
    // Live curved conformal Tactical Wrist OLED Display (live 8-segment ammo bar + biometric waveform!).
    const oledMat = new ShaderMaterial({
      toneMapped: false,
      uniforms: {
        uAmmo: { value: 1.0 },
        uTime: { value: 0.0 },
        uReload: { value: -1.0 },
        uMelee: { value: 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform float uAmmo, uTime, uReload, uMelee;
        varying vec2 vUv;
        void main() {
          // vUv.y runs along forearm (0 = wrist end, 1 = elbow end); vUv.x across width
          float border = smoothstep(0.05, 0.11, vUv.x) * (1.0 - smoothstep(0.89, 0.95, vUv.x)) *
                         smoothstep(0.05, 0.11, vUv.y) * (1.0 - smoothstep(0.89, 0.95, vUv.y));
          bool reloading = uReload >= 0.0;
          bool melee = uMelee > 0.5;
          float level = melee ? 1.0 : reloading ? clamp((uReload - 0.12) / 0.78, 0.0, 1.0) : uAmmo;

          // Dynamic status palette: electric cyan -> molten amber -> pulsing crimson!
          vec3 col = vec3(0.24, 0.92, 1.0);
          if (!melee && !reloading && uAmmo <= 0.19) {
            float pulse = 0.55 + 0.45 * sin(uTime * 14.0);
            col = vec3(1.0, 0.16, 0.24) * (0.85 + 0.55 * pulse);
          } else if (!melee && !reloading && uAmmo <= 0.45) {
            col = vec3(1.0, 0.68, 0.14);
          }

          // Right-half segmented 8-bar ammo/charge column along wrist!
          float barZone = smoothstep(0.42, 0.48, vUv.x) * (1.0 - smoothstep(0.84, 0.89, vUv.x));
          float uSeg = clamp((vUv.y - 0.12) / 0.76, 0.0, 0.999);
          float idx = floor(uSeg * 8.0);
          float cell = fract(uSeg * 8.0);
          float segMask = smoothstep(0.12, 0.22, cell) * (1.0 - smoothstep(0.78, 0.88, cell)) * barZone * border;
          float lit = step((idx + 0.5) / 8.0, level + 0.001) * segMask;

          // Left-half animated tactical status / pulse telemetry wave!
          float waveZone = smoothstep(0.12, 0.18, vUv.x) * (1.0 - smoothstep(0.36, 0.4, vUv.x));
          float wavePhase = vUv.y * 16.0 - uTime * (reloading ? 9.5 : uAmmo <= 0.19 && !melee ? 8.5 : 4.2);
          float waveCenter = 0.26 + 0.055 * sin(wavePhase) * (0.5 + 0.5 * sin(wavePhase * 0.37));
          float waveLine = (1.0 - smoothstep(0.012, 0.036, abs(vUv.x - waveCenter))) * waveZone * border;

          float scan = 0.88 + 0.12 * sin(vUv.y * 54.0);
          vec3 bg = vec3(0.02, 0.04, 0.075) + col * 0.06 * segMask;
          vec3 em = col * (lit * 2.15 + waveLine * 1.65) * scan;
          if (!melee && !reloading && uAmmo <= 0.001) {
            em += vec3(1.0, 0.14, 0.2) * (0.55 + 0.45 * sin(uTime * 16.0)) * segMask;
          }
          gl_FragColor = vec4(bg + em, 1.0);
        }`,
    });
    const oledMesh = armorPlate(
      arm,
      oledMat,
      [
        [0.132, 0.155, 0.0125, 0.004],
        [0.182, 0.16, 0.0128],
        [0.222, 0.142, 0.0125, 0.004],
      ],
      0,
      8,
      0.84,
    );
    oledMesh.userData.dynamic = true;
    arm.userData.oled = oledMat;
    // Machined titanium bezel frame + 2 tactile physical push-buttons + outer mounting rail.
    for (const bz of [0.125, 0.229]) {
      armorPlate(
        arm,
        titanium,
        [
          [bz, 0.195, 0.0122, 0.004],
          [bz + 0.005, 0.195, 0.0122, 0.004],
        ],
        0,
        8,
        0.84,
      );
    }
    const [rx1, ry1] = armRadii(0.11);
    const [rx2, ry2] = armRadii(0.29);
    for (const bz of [0.156, 0.192]) {
      const [bx] = armRadii(bz);
      box(arm, [0.009, 0.009, 0.014], [-bx * 0.42, ry1 + 0.018, bz], titanium);
    }
    rod(arm, [-rx1 - 0.007, 0.012, 0.11], [-rx2 - 0.009, 0.014, 0.29], 0.0044, titanium);
    box(arm, [0.012, 0.012, 0.022], [-rx1 - 0.005, 0.012, 0.115], gunmetal);
    box(arm, [0.012, 0.012, 0.024], [-rx2 - 0.007, 0.014, 0.285], gunmetal);
  } else {
    // Right Vanguard Exo-Stabilizer Vambrace: twin parallel titanium hydraulic recoil damper rods + ceramic spine!
    armorPlate(
      arm,
      armorCeramic,
      [
        [0.128, 0.145, 0.0115, 0.005],
        [0.182, 0.15, 0.0124],
        [0.226, 0.13, 0.0115, 0.005],
      ],
      0,
      6,
      0.84,
    );
    armorPlate(
      arm,
      opticCyan,
      [
        [0.144, 0.032, 0.0132],
        [0.208, 0.028, 0.0132],
      ],
      0,
      4,
    );
    const [, ryA] = armRadii(0.115);
    const [, ryB] = armRadii(0.245);
    for (const s of [-1, 1]) {
      rod(arm, [s * 0.018, ryA + 0.008, 0.118], [s * 0.018, ryB + 0.008, 0.242], 0.0042, titanium);
      box(arm, [0.011, 0.01, 0.018], [s * 0.018, ryA + 0.008, 0.12], gunmetal);
      box(arm, [0.011, 0.01, 0.022], [s * 0.018, ryB + 0.008, 0.236], gunmetal);
    }
  }

  // Two interlocking 3D stepped overlapping mid-forearm armor plates with crisp aero-ceramic leading edges.
  for (let i = 0; i < 2; i++) {
    const z = 0.272 + i * 0.048;
    armorPlate(
      arm,
      i === 0 ? armorShell : armorCeramic,
      [
        [z - 0.015, 0.72, 0.002, 0.022],
        [z - 0.005, 0.79, 0.012, 0.022],
        [z + 0.022, 0.77, 0.011, 0.022],
        [z + 0.029, 0.72, 0.002, 0.022],
      ],
      0,
      12,
      0.8,
    );
    armorPlate(
      arm,
      i === 0 ? titanium : alloy,
      [
        [z - 0.004, 0.32, 0.0128, 0.016],
        [z + 0.003, 0.32, 0.0128, 0.016],
      ],
      0,
      8,
      0.8,
    );
  }
  // Slim braided flex micro-conduit cable tucked neatly along the outer forearm armor channel.
  const [cx1] = armRadii(0.11);
  const [cx2] = armRadii(0.24);
  const [cx3] = armRadii(0.38);
  const conduitCurve = new CatmullRomCurve3([
    new Vector3(sign * (cx1 + 0.006), -0.012, 0.115),
    new Vector3(sign * (cx2 + 0.011), -0.018, 0.245),
    new Vector3(sign * (cx3 + 0.009), -0.014, 0.385),
  ]);
  arm.add(new Mesh(new TubeGeometry(conduitCurve, 8, 0.0042, 5, false), gunmetalDark));

  // Heavy upper-forearm vambrace cowl extending cleanly toward the elbow.
  armorPlate(
    arm,
    armorShell,
    [
      [0.346, 0.74, 0.002, 0.022],
      [0.362, 0.8, 0.011, 0.022],
      [0.43, 0.78, 0.01],
      [0.495, 0.72, 0.004],
    ],
    0,
    12,
    0.8,
  );
  armorPlate(
    arm,
    armorTrim,
    [
      [0.365, 0.2, 0.0118, 0.012],
      [0.44, 0.16, 0.011],
    ],
    0,
    6,
    0.82,
  );
}

function gauntlet(root, sign) {
  const arm = pivot(root, [0, 0, 0]);
  // Solid muscular anatomical carbon-hex ballistic wrist & inner undersuit sleeve (NO skinny pinched neck!).
  oval(arm, [0.044, 0.038, 0.046], [0, 0, 0.008], weaveDark);
  sleeve(
    arm,
    [
      [0.006, 0.042, 0.036],
      [0.052, 0.046, 0.039],
      [0.14, 0.06, 0.052],
      [0.25, 0.068, 0.059],
      [0.52, 0.068, 0.059],
    ],
    weave,
    0,
    Math.PI * 2,
    0.92,
    14,
  );
  // Three subtle dark ribbed ballistic flex rings around the wrist joint.
  for (let i = 0; i < 3; i++) {
    const rx = 0.044 + i * 0.0016,
      ry = 0.037 + i * 0.0014,
      z = 0.013 + i * 0.01;
    sleeve(
      arm,
      [
        [z, rx - 0.002, ry - 0.002],
        [z + 0.0025, rx + 0.001, ry + 0.001],
        [z + 0.0065, rx + 0.001, ry + 0.001],
        [z + 0.008, rx - 0.002, ry - 0.002],
      ],
      i === 1 ? gunmetal : weaveDark,
      0,
      Math.PI * 2,
      0.9,
      12,
    );
  }

  // Twin slim brushed-titanium micro-hydraulic wrist exo-tendons bridging flex cuff & forearm collar!
  for (const s of [-1, 1]) {
    rod(arm, [s * 0.029, 0.039, 0.016], [s * 0.032, 0.048, 0.072], 0.0038, titanium);
    box(arm, [0.009, 0.008, 0.01], [s * 0.029, 0.038, 0.016], gunmetalDark);
    box(arm, [0.01, 0.009, 0.012], [s * 0.032, 0.048, 0.072], gunmetal);
  }

  // Faceted aero-ceramic & gunmetal articulated wrist cuff collar with locking clasps!
  sleeve(
    arm,
    [
      [0.042, 0.044, 0.038],
      [0.048, 0.052, 0.044],
      [0.069, 0.054, 0.046],
      [0.075, 0.049, 0.042],
    ],
    gunmetal,
    0,
    Math.PI * 2,
    0.86,
    20,
  );
  sleeve(
    arm,
    [
      [0.051, 0.0525, 0.0445],
      [0.054, 0.0542, 0.0462],
      [0.058, 0.0542, 0.0462],
      [0.06, 0.0525, 0.0445],
    ],
    titanium,
    0,
    Math.PI * 2,
    0.86,
    20,
  );
  sleeve(
    arm,
    [
      [0.062, 0.0548, 0.0468],
      [0.066, 0.0548, 0.0468],
    ],
    opticCyan,
    1.15,
    1.99,
    0.86,
    10,
  );

  // Structural gunmetal forearm exo-cage underneath the sculpted cobalt armor plates.
  sleeve(
    arm,
    [
      [0.072, 0.048, 0.041],
      [0.082, 0.056, 0.047],
      [0.185, 0.069, 0.059],
      [0.31, 0.075, 0.065],
      [0.48, 0.072, 0.062],
    ],
    gunmetal,
    0,
    Math.PI * 2,
    0.86,
    20,
  );

  // Sculpted side vambrace shrouds wrapping cleanly around the outer/inner forearm.
  const sideRings = [
    [0.078, 0.055, 0.046],
    [0.145, 0.067, 0.057],
    [0.24, 0.076, 0.065],
    [0.34, 0.079, 0.068],
    [0.49, 0.075, 0.065],
  ];
  for (const dir of [-1, 1]) {
    const a = dir === 1 ? 0 : Math.PI;
    sleeve(arm, sideRings, armorShell, a - 0.72, a + 0.72, 0.84, 14);
    const sector = (rows, mat, span) => sleeve(arm, rows, mat, a - span, a + span, 0.82, 12);
    sector(
      [
        [0.12, 0.066, 0.056, 0.014],
        [0.175, 0.074, 0.063, 0.022],
        [0.255, 0.08, 0.069, 0.024],
        [0.32, 0.081, 0.07, 0.01],
      ],
      armorTrim,
      0.56,
    );
    sector(
      [
        [0.132, 0.068, 0.058, 0.014],
        [0.178, 0.076, 0.065, 0.021],
        [0.252, 0.082, 0.071, 0.022],
        [0.312, 0.082, 0.071, 0.01],
      ],
      armorShell,
      0.48,
    );
    // Slim machined alloy mechanical seam bar on lower side shroud.
    sector(
      [
        [0.185, 0.077, 0.066, 0.008],
        [0.196, 0.078, 0.067, 0.008],
      ],
      alloy,
      0.24,
    );
  }

  bracer(arm, sign);

  // Compact machined titanium rotary wrist pivot bearings on inner & outer wrist.
  for (const side of [-1, 1]) {
    const x = side * 0.049;
    const cap = (a, b, r, m) => rod(arm, [x + side * a, 0, 0.096], [x + side * b, 0, 0.096], r, m);
    cap(0.002, 0.011, 0.018, gunmetalDark);
    cap(0.011, 0.013, 0.0145, alloy);
    cap(0.013, 0.0145, 0.0115, opticCyan);
    cap(0.0145, 0.016, 0.0095, gunmetal);
    cap(0.016, 0.017, 0.0052, titanium);
  }

  arm.userData.sign = sign;
  return arm;
}

// A rigid skin allows the little plates to pivot without stretching. Cache
// geometry across the loadouts, but never share the current pose or skeleton.
const fingerGeometry = new Map();
const fingerPaint = new MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.28,
  metalness: 0.42,
  normalMap: metalBump,
  normalScale: new Vector2(0.16, 0.16),
});
const knuckleHeight = [0.051, 0.055, 0.05, 0.041];
const fingerRadius = [0.0129, 0.013, 0.0122, 0.0111];

function bakeDigits(bones) {
  const parts = [];
  for (const [i, bone] of bones.entries()) {
    bone.updateWorldMatrix(true, true);
    for (const mesh of [...bone.children]) {
      if (!mesh.isMesh) continue;
      const part = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      const count = part.attributes.position.count;
      if (!part.index) part.setIndex(Array.from({ length: count }, (_, k) => k));
      const index = new Uint16Array(4 * count),
        weight = new Float32Array(4 * count),
        color = new Float32Array(3 * count);
      for (let j = 0; j < count; j++) {
        index[j * 4] = i;
        weight[j * 4] = 1;
        mesh.material.color.toArray(color, j * 3);
      }
      part.setAttribute('skinIndex', new BufferAttribute(index, 4));
      part.setAttribute('skinWeight', new BufferAttribute(weight, 4));
      part.setAttribute('color', new BufferAttribute(color, 3));
      parts.push(part);
      mesh.removeFromParent();
    }
  }
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return geometry;
}

function fingerShell(base, middle, end, r, length) {
  const start = [0, 0, 0];
  digitOval(base, [r, r * 1.15, r * 1.15], start, gunmetal);
  digitLimb(base, start, middle.position.toArray(), r * 0.94, r, blueTrim);
  // Sculpted proximal phalanx armor shell + aero-ceramic ridge highlight + titanium lateral hinge pins!
  box(base, [r * 1.72, 0.024, 0.03], [0, 0.004, 0.002], armorCeramic, false);
  digitRod(base, [-r - 0.0005, 0, 0], [r + 0.0005, 0, 0], 0.0085, gunmetal);
  digitRod(base, [-r - 0.0014, 0, 0], [r + 0.0014, 0, 0], 0.0042, titanium);
  box(base, [r * 1.56, middle.position.y - 0.018, 0.012], [0, middle.position.y * 0.56, 0.011], armorShell, false);
  box(base, [r * 0.85, middle.position.y - 0.022, 0.003], [0, middle.position.y * 0.56, 0.0175], armorCeramic);
  // Articulated middle joint titanium pin + beveled phalanx plate.
  digitRod(middle, [-r - 0.0008, 0, 0], [r + 0.0008, 0, 0], 0.0048, titanium);
  digitOval(middle, [r * 0.94, r, r], start, weaveDark);
  digitLimb(middle, start, end.position.toArray(), r * 0.98, r, gunmetal);
  box(middle, [r * 1.6, end.position.y * 0.76, 0.01], [0, end.position.y * 0.5, 0.01], armorShell, false);
  box(middle, [r * 0.9, end.position.y * 0.55, 0.003], [0, end.position.y * 0.5, 0.0155], armorCeramic);
  // Distal fingertip with armored cap + dark stippled tactical grip pad!
  digitOval(end, [r * 0.9, r * 0.92, r * 0.91], start, weaveDark);
  digitLimb(end, start, [0, length, 0], r * 0.89, r * 0.86, gunmetal);
  box(end, [r * 1.5, length * 0.74, 0.009], [0, length * 0.46, 0.0085], blueTrim, false);
  box(end, [r * 1.15, length * 0.52, 0.004], [0, length * 0.54, -0.0082], rubberPad);
  digitOval(end, [r * 0.8, r * 0.77, r * 0.75], [0, length * 0.87, 0], rubberPad);
}

function buildDigits(hand, sign, fist) {
  const key = hand.userData.shape;
  const build = !fingerGeometry.has(key);
  const bones = [];
  const addJoint = (parent, x, y, z) => {
    const bone = new Bone();
    bone.position.set(x, y, z);
    parent?.add(bone);
    bones.push(bone);
    return bone;
  };
  const fingers = [];
  for (let i = 0; i < 4; i++) {
    const x = sign * (i - 1.5) * 0.0245;
    const y = knuckleHeight[i] - (fist ? 0 : 0.004);
    const z = 0.009 - 0.004 * Math.abs(i - 1);
    const scale = [0.98, 1, 0.944, 0.823][i];
    const base = addJoint(null, x, y, z);
    const middle = addJoint(base, 0, 0.047 * scale, 0);
    const end = addJoint(middle, 0, 0.029 * scale, 0);
    fingers.push({ base, middle, end });
    const r = fingerRadius[i];
    if (build) fingerShell(base, middle, end, r, 0.021 * scale);
    // These caps belong to the palm and stay under the rotating knuckle.
    box(hand, [r * 1.48, 0.021, 0.011], [x * 0.94, y - 0.018, 0.025], gunmetal, true).rotation.z =
      sign * (1.5 - i) * 0.12;
    box(hand, [r * 1.3, 0.016, 0.009], [x * 0.94, y - 0.018, 0.031], armorShell, true).rotation.z =
      sign * (1.5 - i) * 0.12;
  }
  const thumb = addJoint(null, -sign * 0.038, -0.019, 0.002);
  const tip = addJoint(thumb, -sign * 0.02, 0.03, -0.021);
  if (build) {
    const thumbEnd = fist ? [sign * 0.021, 0.007, -0.035] : [sign * 0.006, 0.027, -0.032];
    digitOval(thumb, [0.0155, 0.02, 0.017], [0, 0, 0], gunmetal);
    digitLimb(thumb, [0, 0, 0], tip.position.toArray(), 0.015, 0.0165, armorShell);
    digitOval(tip, [0.0125, 0.0125, 0.0135], [0, 0, 0], weaveDark);
    digitRod(tip, [0, 0, 0.009], [0, 0, 0.0135], 0.0068, blueTrim);
    digitRod(tip, [0, 0, 0.0135], [0, 0, 0.0145], 0.0035, silver);
    digitLimb(tip, [0, 0, 0], thumbEnd, 0.0125, 0.0135, blueHighlight);
    digitOval(tip, [0.011, 0.011, 0.012], thumbEnd, gunmetal);
    fingerGeometry.set(key, bakeDigits(bones));
  }
  const skin = new SkinnedMesh(fingerGeometry.get(key), fingerPaint);
  skin.frustumCulled = false;
  for (const { base } of fingers) skin.add(base);
  skin.add(thumb);
  skin.bind(new Skeleton(bones));
  hand.userData.digits = { fingers, thumb, tip, sign, fist };
  poseFingers(hand);
  skin.updateMatrixWorld(true);
  hand.add(skin);
}

const unit = (x) => Math.max(0, Math.min(x, 1));
/** Absolute inputs in [0,1]. The default pose is the original glove grip. */
export function poseFingers(hand, open = 0, spread = 0, point = 0, thumb = 0) {
  const rig = hand.userData.digits;
  const { sign, fist, fingers } = rig;
  open = unit(open);
  spread = unit(spread);
  point = unit(point);
  thumb = unit(thumb);
  rig.open = open;
  rig.spread = spread;
  rig.point = point;
  rig.flex = thumb;
  for (let i = 0; i < 4; i++) {
    const { base, middle, end } = fingers[i];
    const release = i === 0 ? open + (1 - open) * point : open;
    // Index first on opening, pinky first on closing. The last segment
    // trails the knuckle, so the hand unfurls instead of rotating as a claw.
    const t = release + (0.45 - i * 0.3) * release * (1 - release);
    const curl = 1 - t;
    const fan = sign * (1.5 - i);
    base.rotation.set(
      -0.045 - curl * ((fist ? 1.43 : 1.235) + i * 0.03),
      fan * curl * 0.045,
      fan * spread * 0.157 * t,
      'ZXY',
    );
    middle.rotation.x = -0.07 - (1 - t * t) * (fist ? 1.67 : 0.825);
    end.rotation.x = -0.075 - (1 - t * t * t) * (fist ? 0.94 : 0.66);
  }
  rig.thumb.rotation.set(0.41 * thumb, 0, sign * 0.56 * thumb, 'ZXY');
  rig.tip.rotation.set(0.43 * thumb, sign * 0.55 * thumb, sign * 0.31 * thumb, 'ZXY');
}

export function makeHand(root, side, position, fist = false) {
  const hand = pivot(root, position),
    sign = side === 'left' ? -1 : 1;
  const armored = (outline, z, depth, material, bevel = 0.002) =>
    plate(
      hand,
      outline.map(([x, y]) => [sign * x, y]),
      depth,
      [0, 0, z],
      material,
      bevel,
      1,
    );
  oval(hand, [0.052, 0.063, 0.033], [0, 0.005, -0.001], weave);
  oval(hand, [0.046, 0.046, 0.031], [0, -0.017, 0.003], weaveDark);
  // Contoured ballistic palm-heel impact pad & inner stippled grip patch!
  oval(hand, [0.042, 0.03, 0.014], [0, -0.022, -0.027], rubberPad);
  box(hand, [0.062, 0.044, 0.01], [0, 0.012, -0.029], rubberPad, true);
  // Tactile carbon-hex ballistic palm & knuckle gusset bridging dorsal shell and digits.
  armored(
    [
      [-0.046, 0.009],
      [-0.044, 0.044],
      [-0.014, 0.049],
      [0.013, 0.045],
      [0.044, 0.036],
      [0.046, 0.003],
    ],
    0.005,
    0.034,
    gunmetal,
    0.003,
  );
  // Sculpted multi-tiered metacarpal dorsal shield + aero-ceramic ridge + titanium knuckle guard bar!
  const outline = [
    [-0.047, 0.009],
    [-0.034, 0.026],
    [0.023, 0.025],
    [0.044, 0.015],
    [0.046, -0.01],
    [0.026, -0.04],
    [-0.023, -0.04],
    [-0.042, -0.024],
  ];
  armored(outline, 0.028, 0.013, gunmetal, 0.003);
  armored(
    outline.map(([x, y]) => [x * 0.935, y * 0.92]),
    0.036,
    0.011,
    armorShell,
  );
  // Machined brushed-titanium knuckle guard bar spanning across all 4 knuckles!
  armored(
    [
      [-0.044, 0.011],
      [-0.034, 0.024],
      [0.028, 0.023],
      [0.042, 0.014],
      [0.034, 0.005],
      [-0.032, 0.005],
    ],
    0.042,
    0.0035,
    titanium,
    0.0008,
  );
  // Aero-ceramic central dorsal spine ridge flanking the Gridlash V crest.
  armored(
    [
      [-0.012, 0.008],
      [0.012, 0.008],
      [0.016, -0.025],
      [-0.016, -0.025],
    ],
    0.0415,
    0.0022,
    armorCeramic,
    0.0005,
  );
  armored(
    [
      [-0.017, 0.003],
      [-0.009, 0.003],
      [0, -0.008],
      [0.009, 0.003],
      [0.017, 0.003],
      [0, -0.019],
    ],
    0.0432,
    0.0014,
    ceramic,
    0.00035,
  );
  for (const s of [-1, 1]) {
    rod(hand, [s * 0.029, -0.014, 0.041], [s * 0.029, -0.014, 0.043], 0.0038, gunmetalDark);
    rod(hand, [s * 0.029, -0.014, 0.043], [s * 0.029, -0.014, 0.044], 0.002, titanium);
  }
  box(hand, [0.034, 0.006, 0.003], [0, -0.029, 0.042], gunmetalDark);
  box(hand, [0.024, 0.0028, 0.002], [0, -0.029, 0.044], opticCyan);
  if (fist) hand.rotation.set(-0.42, sign * 0.33, sign * 0.24, 'YXZ');
  else hand.rotation.set(-0.05, sign * 0.25, sign * 0.06, 'YXZ');
  hand.userData.basePosition = hand.position.clone();
  hand.userData.baseRotation = hand.rotation.clone();
  hand.userData.arm = gauntlet(root, sign);
  hand.userData.shape = (fist ? 'fist' : 'grip') + side;
  buildDigits(hand, sign, fist);
  return hand;
}

const wrist = new Vector3(),
  along = new Vector3(),
  across = new Vector3(),
  up = new Vector3(),
  basis = new Matrix4(),
  inverse = new Quaternion();

// The elbow remains below the frame. A separate mesh keeps the cuff attached
// to the rolling wrist through jabs, weapon swaps and reloads.
export function alignCuff(root, hand) {
  const arm = hand.userData.arm,
    sign = arm.userData.sign;
  wrist.set(0, -0.046, 0.009).applyQuaternion(hand.quaternion).add(hand.position);
  arm.position.copy(wrist);
  inverse.copy(root.quaternion).invert();
  const eo = hand.userData.elbowOffset;
  along
    .set(0.36 * sign + (eo ? eo.x : 0), -0.46 + (eo ? eo.y : 0), 0.015 + (eo ? eo.z : 0))
    .sub(root.position)
    .applyQuaternion(inverse)
    .sub(wrist);
  arm.scale.z = Math.max(1, along.length() / 0.49);
  along.normalize();
  up.set(0, 1, 0).applyQuaternion(inverse);
  across.crossVectors(up, along).normalize();
  up.crossVectors(along, across);
  arm.quaternion.setFromRotationMatrix(basis.makeBasis(across, up, along));
}
