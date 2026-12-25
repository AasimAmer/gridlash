import {
  CylinderGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { box, plate, rod } from './geometry.js';

const satin = (color, roughness = 0.28, metalness = 0.42) =>
  new MeshStandardMaterial({ color, roughness, metalness });

// Calibrated AAA aerospace-military PBR material palette matching Gridlash flagship art:
// Deep luminous clearcoat team armor + brushed titanium/alloy mechanical hardware +
// tactile slate-carbon ballistic hex-weave undersuit + obsidian mirror visor glass.
const glass = satin(0x0a0f1a, 0.06, 0.9);
const fabric = satin(0x323b4a, 0.8, 0.06);
const fabricDark = satin(0x232a36, 0.84, 0.06);
const gunmetal = satin(0x3b4454, 0.34, 0.7);
const gunmetalDark = satin(0x28303d, 0.4, 0.64);
const alloy = satin(0x647185, 0.28, 0.78);
const titanium = satin(0x9aa8bc, 0.22, 0.86);
const stencil = satin(0xf2f6fb, 0.3, 0.14);

const lens = (color, emissive, emissiveIntensity) =>
  new MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity,
    roughness: 0.16,
  });

export const suits = {
  blue: {
    shell: satin(0x1b5ce8, 0.24, 0.38),
    trim: satin(0x112f74, 0.34, 0.46),
    highlight: satin(0x3a80ff, 0.2, 0.44),
    optic: lens(0xf0ffff, 0x3ef8ff, 5.4),
    halo: lens(0x1cb8ff, 0x22d4ff, 2.85),
    power: 0.84,
    bot: false,
  },
  red: {
    shell: satin(0xd41c24, 0.24, 0.38),
    trim: satin(0x701018, 0.34, 0.46),
    highlight: satin(0xf2343c, 0.2, 0.44),
    optic: lens(0xfff0ec, 0xff2c38, 5.4),
    halo: lens(0xee1c28, 0xff2230, 2.9),
    power: 0.74,
    bot: true,
  },
};

const signedPower = (x, p) => Math.sign(x) * Math.pow(Math.abs(x), p);

// Compact low-poly sphere for semi-hidden joint sockets (~58% fewer triangles than high-res oval).
const jointSphere = new SphereGeometry(1, 10, 8);
const jointSphereLow = new SphereGeometry(1, 6, 5);
let activeLod = 0;
function jointBall(parent, size, position, material) {
  const mesh = new Mesh(activeLod > 0 ? jointSphereLow : jointSphere, material);
  mesh.scale.set(...size);
  mesh.position.set(...position);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addMesh(parent, mat, xyz, uv, indices) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(xyz, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  const part = new Mesh(g, mat);
  part.castShadow = part.receiveShadow = true;
  parent.add(part);
  return part;
}

function shell(parent, mat, rows, power = 0.84, segments = 16, arc = Math.PI, turn = 0, opts = {}) {
  if (activeLod > 0) segments = Math.max(5, Math.round(segments * 0.5));
  const { keel = 0, backDrop = 0, capBottom = false, capTop = false, thick = 0 } = opts;
  const xyz = [],
    uv = [],
    indices = [];
  const closed = arc === Math.PI;
  const stride = closed ? segments : segments + 1;
  const nRows = rows.length;

  rows.forEach(([y, w, d, z = 0, rise = 0, x = 0, tilt = 0, bd = d], i) => {
    const tRow = i / Math.max(1, nRows - 1);
    for (let j = 0; j < stride; j++) {
      const a = turn + arc * ((2 * j) / segments - 1);
      const s = Math.sin(a),
        c = Math.cos(a);
      let depth = c >= 0 ? d : bd;
      if (keel && c > 0) depth += keel * c * c * c;
      const drop = backDrop && c < 0 ? backDrop * (-c) ** 1.45 * (1 - tRow) : 0;
      xyz.push(
        x + w * signedPower(s, power),
        y + rise * (1 - c) + tilt * s - drop,
        z - depth * signedPower(c, power),
      );
      uv.push(j / segments, tRow);
      if (i && j < segments) {
        const k = i * stride + j,
          next = i * stride + ((j + 1) % stride);
        indices.push(k - stride, k, next - stride, next - stride, k, next);
      }
    }
  });

  if (capBottom && closed) {
    let cx = 0,
      cy = 0,
      cz = 0;
    for (let j = 0; j < stride; j++) {
      cx += xyz[j * 3];
      cy += xyz[j * 3 + 1];
      cz += xyz[j * 3 + 2];
    }
    const center = xyz.length / 3;
    xyz.push(cx / stride, cy / stride, cz / stride);
    uv.push(0.5, 0);
    for (let j = 0; j < segments; j++) indices.push(center, j, (j + 1) % stride);
  }
  if (capTop && closed) {
    const base = (nRows - 1) * stride;
    let cx = 0,
      cy = 0,
      cz = 0;
    for (let j = 0; j < stride; j++) {
      cx += xyz[(base + j) * 3];
      cy += xyz[(base + j) * 3 + 1];
      cz += xyz[(base + j) * 3 + 2];
    }
    const center = xyz.length / 3;
    xyz.push(cx / stride, cy / stride, cz / stride);
    uv.push(0.5, 1);
    for (let j = 0; j < segments; j++) indices.push(center, base + ((j + 1) % stride), base + j);
  }

  if (thick > 0 && !closed) {
    const gTmp = new BufferGeometry();
    gTmp.setAttribute('position', new Float32BufferAttribute(xyz, 3));
    gTmp.setIndex(indices);
    gTmp.computeVertexNormals();
    const norm = gTmp.attributes.normal.array;
    const border = [];
    for (let j = 0; j < stride; j++) border.push(j);
    for (let i = 1; i < nRows; i++) border.push(i * stride + stride - 1);
    for (let j = stride - 2; j >= 0; j--) border.push((nRows - 1) * stride + j);
    for (let i = nRows - 2; i >= 1; i--) border.push(i * stride);

    const start = xyz.length / 3;
    for (const idx of border) {
      const px = xyz[idx * 3],
        py = xyz[idx * 3 + 1],
        pz = xyz[idx * 3 + 2];
      const nx = norm[idx * 3],
        ny = norm[idx * 3 + 1],
        nz = norm[idx * 3 + 2];
      xyz.push(px - nx * thick, py - ny * thick, pz - nz * thick);
      uv.push(uv[idx * 2], uv[idx * 2 + 1]);
    }
    const m = border.length;
    for (let k = 0; k < m; k++) {
      const next = (k + 1) % m;
      const o0 = border[k],
        o1 = border[next],
        i0 = start + k,
        i1 = start + next;
      indices.push(o0, o1, i0, i0, o1, i1);
    }
    gTmp.dispose();
  }

  return addMesh(parent, mat, xyz, uv, indices);
}

// Parametric 3D beveled armor plate with automatic outward normal check and optional enclosed back.
function panel(parent, mat, uSegs, vSegs, fn, thick = 0.01, inside = [0, 0, 0], closedBack = false) {
  if (activeLod > 0) {
    uSegs = Math.max(2, Math.round(uSegs * 0.5));
    vSegs = Math.max(2, Math.round(vSegs * 0.5));
  }
  const xyz = [],
    uv = [],
    indices = [];
  const stride = uSegs + 1;
  for (let i = 0; i <= vSegs; i++) {
    const v = i / vSegs;
    for (let j = 0; j <= uSegs; j++) {
      const u = j / uSegs;
      const p = fn(u, v);
      xyz.push(p[0], p[1], p[2]);
      uv.push(u, v);
    }
  }

  const ci = Math.floor(vSegs / 2),
    cj = Math.floor(uSegs / 2);
  const k0 = ci * stride + cj,
    ku = k0 + 1,
    kv = k0 + stride;
  const p0 = new Vector3(xyz[k0 * 3], xyz[k0 * 3 + 1], xyz[k0 * 3 + 2]);
  const pu = new Vector3(xyz[ku * 3], xyz[ku * 3 + 1], xyz[ku * 3 + 2]);
  const pv = new Vector3(xyz[kv * 3], xyz[kv * 3 + 1], xyz[kv * 3 + 2]);
  const nTest = new Vector3().subVectors(pv, p0).cross(new Vector3().subVectors(pu, p0));
  const outward = new Vector3(p0.x - inside[0], p0.y - inside[1], p0.z - inside[2]);
  const flip = nTest.dot(outward) < 0;

  for (let i = 1; i <= vSegs; i++) {
    for (let j = 1; j <= uSegs; j++) {
      const k = i * stride + j;
      if (flip) indices.push(k - stride - 1, k - stride, k - 1, k - 1, k - stride, k);
      else indices.push(k - stride - 1, k - 1, k - stride, k - stride, k - 1, k);
    }
  }

  if (thick > 0) {
    const gTmp = new BufferGeometry();
    gTmp.setAttribute('position', new Float32BufferAttribute(xyz, 3));
    gTmp.setIndex(indices);
    gTmp.computeVertexNormals();
    const norm = gTmp.attributes.normal.array;

    const border = [];
    for (let j = 0; j <= uSegs; j++) border.push(j);
    for (let i = 1; i <= vSegs; i++) border.push(i * stride + uSegs);
    for (let j = uSegs - 1; j >= 0; j--) border.push(vSegs * stride + j);
    for (let i = vSegs - 1; i >= 1; i--) border.push(i * stride);

    if (closedBack) {
      const nVerts = xyz.length / 3;
      for (let idx = 0; idx < nVerts; idx++) {
        xyz.push(
          xyz[idx * 3] - norm[idx * 3] * thick,
          xyz[idx * 3 + 1] - norm[idx * 3 + 1] * thick,
          xyz[idx * 3 + 2] - norm[idx * 3 + 2] * thick,
        );
        uv.push(uv[idx * 2], uv[idx * 2 + 1]);
      }
      for (let i = 1; i <= vSegs; i++) {
        for (let j = 1; j <= uSegs; j++) {
          const k = nVerts + i * stride + j;
          if (flip) indices.push(k - stride - 1, k - 1, k - stride, k - stride, k - 1, k);
          else indices.push(k - stride - 1, k - stride, k - 1, k - 1, k - stride, k);
        }
      }
      const m = border.length;
      for (let k = 0; k < m; k++) {
        const next = (k + 1) % m;
        const o0 = border[k],
          o1 = border[next],
          i0 = nVerts + o0,
          i1 = nVerts + o1;
        if (flip) indices.push(o0, i0, o1, i0, i1, o1);
        else indices.push(o0, o1, i0, i0, o1, i1);
      }
    } else {
      let cx = 0,
        cy = 0,
        cz = 0;
      for (const idx of border) {
        cx += xyz[idx * 3];
        cy += xyz[idx * 3 + 1];
        cz += xyz[idx * 3 + 2];
      }
      cx /= border.length;
      cy /= border.length;
      cz /= border.length;

      const start = xyz.length / 3;
      for (const idx of border) {
        const px = xyz[idx * 3],
          py = xyz[idx * 3 + 1],
          pz = xyz[idx * 3 + 2];
        const nx = norm[idx * 3],
          ny = norm[idx * 3 + 1],
          nz = norm[idx * 3 + 2];
        xyz.push(
          px - nx * thick + (cx - px) * 0.04,
          py - ny * thick + (cy - py) * 0.04,
          pz - nz * thick + (cz - pz) * 0.04,
        );
        uv.push(uv[idx * 2], uv[idx * 2 + 1]);
      }
      const m = border.length;
      for (let k = 0; k < m; k++) {
        const next = (k + 1) % m;
        const o0 = border[k],
          o1 = border[next],
          i0 = start + k,
          i1 = start + next;
        if (flip) indices.push(o0, i0, o1, i0, i1, o1);
        else indices.push(o0, o1, i0, i0, o1, i1);
      }
    }
    gTmp.dispose();
  }
  return addMesh(parent, mat, xyz, uv, indices);
}

const bearing = new CylinderGeometry(1, 1, 1, 12);
const bearingLow = new CylinderGeometry(1, 1, 1, 7);
const earRing = new TorusGeometry(0.025, 0.0018, 5, 14);
const earRingLow = new TorusGeometry(0.025, 0.0018, 4, 9);

// Sleek aerodynamic combat helmet sculpted after flagship Gridlash art (~24 cm tall, y in 1.586..1.835):
// Faceted clearcoat armor crown & swept prow faceplate, recessed obsidian visor channel with razor glowing V-optic,
// carved dark panel seam lines, swept occipital aero fin, and flush machined titanium ear pods.
export function helmetShell(group, suit, lod = 0) {
  const prevLod = activeLod;
  activeLod = lod;
  try {
  const { shell: color, trim, bot, power, optic, halo } = suit;
  const n = bot ? 18 : 22;
  const rise = bot ? 0.048 : 0.036;
  const keel = bot ? 0.017 : 0.011;
  const dy = -0.038;

  // Carbon-weave ballistic inner liner seals neck cleanly at all head pitches.
  shell(
    group,
    fabric,
    [
      [1.574, 0.058, 0.068, -0.004, 0, 0, 0, 0.066],
      [1.648 + dy, 0.075, 0.092, -0.004, 0.006, 0, 0, 0.086],
      [1.704 + dy, 0.086, 0.112, -0.004, 0.008, 0, 0, 0.104],
      [1.766 + dy, 0.088, 0.114, -0.002, 0.004, 0, 0, 0.108],
      [1.822 + dy, 0.07, 0.09, 0.002, 0, 0, 0, 0.092],
      [1.846 + dy, 0.038, 0.05, 0.003, 0, 0, 0, 0.052],
    ],
    power,
    12,
    Math.PI,
    0,
    { capBottom: true, capTop: true },
  );

  // Recessed obsidian mirror ballistic visor band (narrow aerodynamic slit channel, not a bulky dome).
  shell(
    group,
    glass,
    [
      [1.702 + dy, 0.087, 0.122, -0.006, rise * 0.94],
      [1.716 + dy, 0.094, 0.129, -0.006, rise * 0.92],
      [1.734 + dy, 0.095, 0.13, -0.005, rise * 0.8],
      [1.748 + dy, 0.092, 0.124, -0.004, rise * 0.66],
    ],
    power,
    n,
    1.46,
    0,
    { keel: keel * 0.9 },
  );

  // Razor-sharp glowing angled V-visor optic tucked inside the recessed dark channel.
  const visorSpan = bot ? 1.14 : 1.04;
  const addVisorSlit = (mat, halfH, pad, segs = 16) => {
    if (activeLod > 0) segs = 8;
    const xyz = [],
      uv = [],
      indices = [];
    for (let i = 0; i < 2; i++) {
      const sign = i === 0 ? -1 : 1;
      for (let j = 0; j <= segs; j++) {
        const t = (2 * j) / segs - 1;
        const a = t * visorSpan;
        const s = Math.sin(a),
          c = Math.cos(a);
        const taper = 1 - 0.72 * Math.pow(Math.abs(t), 2.6);
        const d = 0.13 + pad + keel * 0.92 * Math.max(0, c) ** 3;
        const w = 0.095 + pad;
        const vDrop = (bot ? 0.011 : 0.007) * (1 - Math.abs(t));
        const yCenter = 1.724 + dy + rise * 0.88 * (1 - c) - vDrop;
        xyz.push(w * signedPower(s, power), yCenter + sign * halfH * taper, -0.006 - d * signedPower(c, power));
        uv.push(j / segs, i);
        if (i && j < segs) {
          const k = segs + 1 + j;
          indices.push(k - (segs + 1), k, k - (segs + 1) + 1, k - (segs + 1) + 1, k, k + 1);
        }
      }
    }
    return addMesh(group, mat, xyz, uv, indices);
  };
  addVisorSlit(halo, 0.0074, 0.0009);
  addVisorSlit(optic, 0.0038, 0.0019);

  // Sleek aerodynamic clearcoat helmet dome with swept occipital rear fin (matches versus.jpg profile!).
  const domeRows = [
    [1.738 + dy, 0.095, 0.133, -0.006, rise * 0.68, 0, 0, 0.102],
    [1.75 + dy, 0.099, 0.141, -0.006, rise * 0.62, 0, 0, 0.126],
    [1.77 + dy, 0.1, 0.139, -0.003, rise * 0.44, 0, 0, 0.144],
    [1.798 + dy, 0.097, 0.129, 0.002, 0.014, 0, 0, 0.14],
    [1.825 + dy, 0.084, 0.11, 0.005, 0.004, 0, 0, 0.122],
    [1.844 + dy, 0.062, 0.082, 0.004, 0, 0, 0, 0.094],
    [1.856 + dy, 0.034, 0.048, 0.003, 0, 0, 0, 0.056],
    [1.86 + dy, 0.001, 0.001, 0.002, 0, 0, 0, 0.001],
  ];
  const domeOpts = { keel: keel * 1.25, backDrop: 0.092 };
  const head = shell(group, color, domeRows, bot ? 0.7 : 0.86, n, Math.PI, 0, domeOpts);

  // Carved aerodynamic crown brow overhang (clean beveled gunmetal shadow lip above visor slit).
  shell(
    group,
    gunmetalDark,
    [
      [1.734 + dy, 0.0955, 0.1335, -0.006, rise * 0.72],
      [1.741 + dy, 0.0975, 0.138, -0.006, rise * 0.66],
    ],
    bot ? 0.7 : 0.86,
    14,
    1.44,
    0,
    { keel: keel * 1.2 },
  );

  // Subtle sculpted metallic rear aero spine (NO loud white Power Ranger forehead stripe!).
  const rearSpine = domeRows.slice(2, 7).map(([y, w, d, z, r, x, t, bd]) => [
    y + 0.0018,
    w + 0.0018,
    d + 0.0018,
    z,
    r,
    x,
    t,
    bd + 0.004,
  ]);
  shell(group, gunmetal, rearSpine, bot ? 0.7 : 0.86, 4, bot ? 0.18 : 0.13, Math.PI, domeOpts);

  // Sculpted forward-swept athletic faceplate & tapered angular prow chin (lobby.jpg / versus.jpg silhouette!).
  shell(
    group,
    color,
    [
      [1.612 + dy, 0.02, 0.114, -0.015, 0.058],
      [1.628 + dy, 0.04, 0.123, -0.012, 0.056],
      [1.654 + dy, 0.066, 0.13, -0.009, 0.05],
      [1.682 + dy, 0.086, 0.134, -0.007, 0.044],
      [1.702 + dy, 0.095, 0.134, -0.006, rise * 0.96],
      [1.71 + dy, 0.093, 0.128, -0.006, rise * 0.92],
    ],
    bot ? 0.74 : 0.86,
    n,
    1.56,
    0,
    { keel: keel * 1.35, thick: 0.006 },
  );

  // Sleek dark gunmetal recessed chin intake + underside jaw cowl (no bulky protruding block).
  shell(
    group,
    gunmetalDark,
    [
      [1.614 + dy, 0.022, 0.104, -0.013, 0.048],
      [1.638 + dy, 0.056, 0.088, -0.004, 0.036],
      [1.656 + dy, 0.076, 0.076, 0.002, 0.018],
    ],
    0.84,
    10,
    1.48,
  );
  box(group, [0.028, 0.018, 0.008], [0, 1.638 + dy, -0.136], gunmetalDark);
  box(group, [0.022, 0.003, 0.004], [0, 1.642 + dy, -0.14], titanium);

  // Flush rear IFF telemetry micro-strip.
  box(group, [0.034, 0.0075, 0.006], [0, 1.75 + dy, 0.138], optic);

  // Symmetrical recessed dark cheek vents, carved aerospace panel seam lines & machined ear acoustic pods.
  for (const sign of [-1, 1]) {
    shell(
      group,
      gunmetal,
      [
        [1.654 + dy, 0.074, 0.104, 0.002, 0.012],
        [1.686 + dy, 0.092, 0.118, 0, 0.01],
        [1.718 + dy, 0.096, 0.12, -0.002, 0.008],
      ],
      0.86,
      6,
      0.44,
      sign * 1.64,
      { thick: 0.005 },
    );
    // Crisp dark aerospace panel-seam channels following dome curvature cleanly (zero chord dipping!).
    const seamRows = domeRows.slice(1, 5).map(([y, w, d, z, r, x, t, bd]) => [
      y + 0.0014,
      w + 0.0022,
      d + 0.0024,
      z,
      r,
      x,
      t,
      bd + 0.0024,
    ]);
    shell(
      group,
      gunmetalDark,
      seamRows,
      bot ? 0.7 : 0.86,
      2,
      0.015,
      sign * (bot ? 0.68 : 0.82),
      domeOpts,
    );
    // Flush circular machined ear acoustic pods (signature of lobby.jpg & versus.jpg!).
    const disc = (a, b, r, m) => {
      const part = rod(group, [sign * a, 1.732 + dy, 0.01], [sign * b, 1.732 + dy, 0.01], r, m);
      part.geometry = activeLod > 0 ? bearingLow : bearing;
    };
    disc(0.082, 0.097, 0.036, gunmetalDark);
    if (activeLod === 0) {
      disc(0.096, 0.102, 0.033, alloy);
      disc(0.101, 0.104, 0.027, gunmetalDark);
      disc(0.1035, 0.1055, 0.016, trim);
      const ring = new Mesh(activeLod > 0 ? earRingLow : earRing, halo);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(sign * 0.103, 1.732 + dy, 0.01);
      group.add(ring);
    }
  }
  // Red Raider aggressive flush twin-faceted crown crest + right-temple tactical rangefinder optic.
  if (bot) {
    const finRows = domeRows.slice(2, 7).map(([y, w, d, z, r, x, t, bd]) => [
      y + 0.0045,
      w + 0.0025,
      d + 0.005,
      z,
      r,
      x,
      t,
      bd + 0.006,
    ]);
    shell(group, trim, finRows, 0.7, 3, 0.14, 0, domeOpts);
    box(group, [0.018, 0.02, 0.056], [0.1, 1.762 + dy, -0.012], gunmetal);
    box(group, [0.01, 0.01, 0.006], [0.1, 1.762 + dy, -0.041], optic);
  }
  return head;
  } finally {
    activeLod = prevLod;
  }
}

// Sculpted athletic aerospace exosuit torso (matches lobby.jpg & versus.jpg!):
// Exposed ribbed carbon-weave neck (NO puffy white collar!), sculpted twin faceted pectoral plates,
// layered athletic abdominal armor, sleek dorsal spine thruster pack with whip comms antenna,
// and low-profile machined tactical belt & hip hardware.
export function torsoShell(body, upper, suit, lod = 0) {
  const prevLod = activeLod;
  activeLod = lod;
  try {
  const { shell: color, trim, bot, optic, halo } = suit;
  body.position.y = 0.88;

  // --- ATHLETIC PELVIS & LOW-PROFILE TACTICAL BELT (body space, origin at y = 0.88) ---
  shell(
    body,
    fabric,
    [
      [-0.09, 0.054, 0.072, 0, 0, 0, 0, 0.076],
      [-0.044, 0.156, 0.12, 0, 0, 0, 0, 0.124],
      [0.022, 0.18, 0.128, 0, 0, 0, 0, 0.132],
      [0.088, 0.168, 0.122, 0, 0, 0, 0, 0.126],
      [0.142, 0.156, 0.114, 0, 0, 0, 0, 0.118],
    ],
    0.84,
    16,
    Math.PI,
    0,
    { capBottom: true },
  );

  // Sleek sculpted pelvic armor codpiece (dark machined bezel + clearcoat team center shield, crisp CNC bevel).
  plate(
    body,
    [
      [-0.072, 0.062],
      [0.072, 0.062],
      [0.056, -0.016],
      [0.032, -0.07],
      [-0.032, -0.07],
      [-0.056, -0.016],
    ],
    0.026,
    [0, 0.004, -0.126],
    gunmetalDark,
    0.004,
    1,
  );
  plate(
    body,
    [
      [-0.054, 0.048],
      [0.054, 0.048],
      [0.044, -0.014],
      [0.022, -0.058],
      [-0.022, -0.058],
      [-0.044, -0.014],
    ],
    0.018,
    [0, 0.006, -0.137],
    color,
    0.004,
    1,
  );

  // Low-profile tactical utility belt with brushed titanium Cobra buckle & compact hardware.
  shell(
    body,
    gunmetalDark,
    [
      [0.058, 0.174, 0.132, 0, 0.01, 0, 0, 0.136],
      [0.07, 0.184, 0.138, 0, 0.008, 0, 0, 0.14],
      [0.106, 0.178, 0.134, 0, 0.006, 0, 0, 0.136],
      [0.116, 0.166, 0.126, 0, 0.004, 0, 0, 0.128],
    ],
    0.78,
    16,
  );
  box(body, [0.066, 0.038, 0.022], [0, 0.088, -0.14], gunmetal);
  box(body, [0.034, 0.022, 0.008], [0, 0.088, -0.151], titanium);
  // Compact rear utility housing + twin brushed titanium tactical canisters.
  box(body, [0.136, 0.068, 0.042], [0, 0.086, 0.142], gunmetal);
  for (const s of [-1, 1]) {
    const can = rod(body, [s * 0.092, 0.052, 0.134], [s * 0.092, 0.118, 0.134], 0.019, alloy);
    can.geometry = bearing;
    const cap = rod(body, [s * 0.092, 0.116, 0.134], [s * 0.092, 0.126, 0.134], 0.015, titanium);
    cap.geometry = bearing;
    // Sleek angled side hip armor plates + compact dark tactical mag pouches.
    box(body, [0.032, 0.068, 0.06], [s * 0.182, 0.082, -0.026], gunmetal);
    box(body, [0.01, 0.044, 0.042], [s * 0.197, 0.084, -0.026], alloy);
    panel(
      body,
      gunmetal,
      3,
      3,
      (u, v) => {
        const x = s * (0.018 + u * 0.144);
        const y = -0.054 + v * 0.114;
        const z = 0.122 + Math.sin(u * Math.PI) * 0.014 - u * u * 0.036;
        return [x, y, z];
      },
      0.007,
      [0, 0.0, 0],
    );
  }

  // --- ATHLETIC V-TAPER UPPER TORSO & SCULPTED RIBBED NECK (upper space, standing Y) ---
  shell(
    upper,
    fabric,
    [
      [0.955, 0.158, 0.116, 0, 0, 0, 0, 0.12],
      [1.04, 0.158, 0.118, -0.002, 0, 0, 0, 0.122],
      [1.14, 0.176, 0.128, -0.003, 0, 0, 0, 0.128],
      [1.26, 0.212, 0.14, -0.004, 0, 0, 0, 0.136],
      [1.38, 0.236, 0.144, -0.004, 0, 0, 0, 0.138],
      [1.455, 0.214, 0.128, -0.004, 0, 0, 0, 0.126],
      [1.508, 0.146, 0.104, -0.005, 0, 0, 0, 0.104],
      [1.548, 0.078, 0.078, -0.006, 0, 0, 0, 0.078],
      [1.608, 0.066, 0.068, -0.007, 0, 0, 0, 0.068],
    ],
    0.84,
    16,
  );
  // Sculpted dark carbon-weave anatomical neck musculature & flexor ribs (straight from lobby.jpg!).
  for (let r = 0; r < 3; r++) {
    const y = 1.52 + r * 0.021;
    shell(
      upper,
      fabricDark,
      [
        [y - 0.006, 0.081 - r * 0.004, 0.082 - r * 0.004, -0.007],
        [y + 0.006, 0.079 - r * 0.004, 0.08 - r * 0.004, -0.007],
      ],
      0.86,
      12,
    );
  }
  for (const s of [-1, 1]) {
    rod(upper, [s * 0.04, 1.486, -0.074], [s * 0.058, 1.59, -0.012], 0.017, fabricDark);
    rod(upper, [s * 0.06, 1.486, 0.052], [s * 0.044, 1.588, 0.054], 0.017, fabricDark);
  }

  // Sculpted athletic V-notched armored collar/gorget hugging the trapezius (replaces giraffe neck cleanly!).
  shell(
    upper,
    gunmetalDark,
    [
      [1.464, 0.144, 0.126, -0.005, 0.022, 0, 0, 0.128],
      [1.498, 0.126, 0.11, -0.006, 0.032, 0, 0, 0.118],
      [1.522, 0.104, 0.092, -0.006, 0.034, 0, 0, 0.104],
      [1.512, 0.09, 0.082, -0.006, 0.026, 0, 0, 0.092],
    ],
    0.76,
    16,
  );
  // Sleek sculpted armored collar flank guards curving cleanly into the trapezius (matches versus.jpg!).
  for (const s of [-1, 1]) {
    panel(
      upper,
      color,
      4,
      3,
      (u, v) => {
        const ang = s * (0.44 + u * 1.42);
        const r = 0.132 - v * 0.02;
        const y = 1.472 + v * 0.054 + u * 0.018;
        return [Math.sin(ang) * r, y, -Math.cos(ang) * (r * 0.92) - 0.004];
      },
      0.01,
      [0, 1.5, 0],
      true,
    );
  }
  // Dark machined exosuit inner torso vest chassis (frames the gaps between sculpted armor plates).
  shell(
    upper,
    gunmetalDark,
    [
      [1.045, 0.162, 0.124, -0.004, 0, 0, 0, 0.13],
      [1.15, 0.184, 0.134, -0.004, 0, 0, 0, 0.138],
      [1.265, 0.21, 0.144, -0.004, 0, 0, 0, 0.146],
      [1.385, 0.224, 0.146, -0.004, 0, 0, 0, 0.146],
      [1.456, 0.186, 0.128, -0.004, 0, 0, 0, 0.13],
    ],
    0.78,
    16,
  );

  // --- SCULPTED TWIN FACETED PECTORAL ARMOR PLATES (lobby.jpg / versus.jpg signature!) ---
  for (const s of [-1, 1]) {
    // Main left/right faceted pectoral chest plate with sharp diagonal bevel crease & recessed sternum split.
    panel(
      upper,
      color,
      4,
      4,
      (u, v) => {
        const xInner = 0.016 + 0.018 * (1 - v);
        const xOuter = 0.218 - 0.032 * Math.pow(1 - v, 1.5) - 0.014 * v * v;
        const x = s * (xInner + u * (xOuter - xInner));
        const yBot = 1.24 + 0.034 * Math.pow(u, 1.4);
        const yTop = 1.462 - 0.026 * Math.pow(1 - u, 1.6) - 0.012 * u * u;
        const y = yBot + (yTop - yBot) * v;
        // Sharp sculpted faceted chest crest peaks around u=0.35, v=0.45 then angles back cleanly.
        const facetRidge = (1 - Math.abs(u - 0.32) * 1.15) * Math.sin(v * Math.PI) * 0.02;
        const wrap = Math.pow(u, 2.1) * 0.068;
        const slope = Math.pow(v, 2.0) * 0.026 + Math.pow(1 - v, 2.0) * 0.014;
        const z = -0.172 - Math.max(0, facetRidge) + wrap + slope;
        return [x, y, z];
      },
      0.013,
      [0, 1.35, 0],
    );

    // Sleek armored collarbone trapezius bridge plate linking chest to back over the shoulders.
    panel(
      upper,
      color,
      4,
      4,
      (u, v) => {
        const ang = (v - 0.5) * Math.PI * 0.88;
        const x = s * (0.102 + u * 0.112);
        const y = 1.44 + Math.cos(ang) * (0.046 - u * 0.014);
        const z = Math.sin(ang) * (0.124 + u * 0.008) - 0.004;
        return [x, y, z];
      },
      0.011,
      [0, 1.35, 0],
    );
    // Low-profile dark machined collarbone strap latch tucked seamlessly into chest transition.
    box(upper, [0.026, 0.034, 0.014], [s * 0.128, 1.442, -0.124], gunmetal).rotation.x = -0.36;
    box(upper, [0.016, 0.01, 0.006], [s * 0.128, 1.445, -0.131], alloy).rotation.x = -0.36;

    // Sculpted oblique rib flank plates framing the athletic V-taper waist.
    for (let k = 0; k < 2; k++) {
      box(upper, [0.022, 0.056, 0.128], [s * (0.174 + k * 0.008), 1.078 + k * 0.074, 0.002], gunmetal);
      box(upper, [0.01, 0.034, 0.084], [s * (0.184 + k * 0.008), 1.078 + k * 0.074, -0.012], trim);
    }

    // Winged sculpted back scapula armor plates flanking the dorsal spine pack.
    panel(
      upper,
      color,
      4,
      4,
      (u, v) => {
        const x = s * (0.068 + u * 0.156);
        const y = 1.225 + v * 0.232 + u * 0.024 * (1 - v);
        const z = 0.166 - Math.pow(u, 1.8) * 0.086 - Math.pow(v, 2) * 0.028;
        return [x, y, z];
      },
      0.012,
      [0, 1.33, 0],
    );

    shoulder(upper, s, suit);
  }

  // Recessed machined sternum core & central chest telemetry bar.
  plate(
    upper,
    [
      [-0.034, 0.062],
      [0.034, 0.062],
      [0.024, -0.058],
      [-0.024, -0.058],
    ],
    0.016,
    [0, 1.344, -0.178],
    gunmetal,
    0.003,
    1,
  );
  box(upper, [0.032, 0.01, 0.008], [0, 1.364, -0.187], titanium);
  box(upper, [0.032, 0.0075, 0.007], [0, 1.344, -0.188], optic);

  // Sculpted contoured V-taper athletic abdominal armor plates (3D curved chevron slats matching lobby.jpg!).
  for (let i = 0; i < 3; i++) {
    const yMid = 1.196 - i * 0.066;
    const hw = 0.132 - i * 0.015;
    const matAb = i === 1 ? gunmetal : color;
    panel(
      upper,
      matAb,
      4,
      2,
      (u, v) => {
        const s = (u - 0.5) * 2;
        const x = s * hw * (1 - 0.12 * (1 - v));
        const vDrop = -0.016 * (1 - Math.abs(s));
        const y = yMid - 0.023 + v * 0.046 + vDrop;
        const z = -0.162 + i * 0.008 + s * s * 0.028 + Math.abs(v - 0.5) * 0.007;
        return [x, y, z];
      },
      0.01,
      [0, yMid, 0],
    );
  }
  box(upper, [0.044, 0.012, 0.008], [0, 1.124, -0.158], alloy);

  // Sleek angular dorsal exo-spine & thruster pack with titanium vents, core bar & asymmetric comms whip antenna!
  plate(
    upper,
    [
      [-0.126, 0.14],
      [0.126, 0.14],
      [0.142, 0.028],
      [0.098, -0.132],
      [-0.098, -0.132],
      [-0.142, 0.028],
    ],
    0.042,
    [0, 1.305, 0.15],
    gunmetal,
    0.006,
    1,
  );
  box(upper, [0.098, 0.205, 0.046], [0, 1.315, 0.172], gunmetalDark);
  box(upper, [0.076, 0.16, 0.014], [0, 1.32, 0.194], color);
  for (let i = 0; i < 3; i++) box(upper, [0.058, 0.009, 0.01], [0, 1.268 + i * 0.026, 0.201], titanium);
  box(upper, [bot ? 0.05 : 0.013, bot ? 0.01 : 0.066, 0.007], [0, 1.384, 0.203], optic);
  // Subtle asymmetric tactical comms whip antenna rising off left shoulder pack (classic military FPS silhouette!).
  rod(upper, [-0.096, 1.435, 0.156], [-0.118, 1.665, 0.172], 0.0038, gunmetalDark);
  rod(upper, [-0.118, 1.665, 0.172], [-0.12, 1.685, 0.174], 0.0055, titanium);
  } finally {
    activeLod = prevLod;
  }
}

// Sleek sculpted faceted aerospace shoulder pauldron (matches lobby.jpg & versus.jpg — zero clunky white bars!).
function shoulder(upper, s, suit) {
  const { shell: color, trim, bot } = suit;
  const start = upper.children.length;

  shell(
    upper,
    fabricDark,
    [
      [-0.086, 0.062, 0.066, 0, 0, s * 0.002, -s * 0.016],
      [-0.03, 0.074, 0.078, 0, 0, s * 0.002, -s * 0.018],
      [0.024, 0.066, 0.07, 0, 0, -s * 0.006, -s * 0.01],
      [0.048, 0.038, 0.042, 0, 0, -s * 0.01],
    ],
    0.86,
    12,
    Math.PI,
    0,
    { capBottom: true, capTop: true },
  );

  // Recessed machined gunmetal shoulder mount frame strictly inside outer pauldron.
  panel(
    upper,
    gunmetal,
    4,
    3,
    (u, v) => {
      const ang = (u - 0.5) * 2.08;
      const r = 0.078 + 0.005 * Math.sin(v * Math.PI);
      const y = -0.068 + v * 0.132 - (1 - Math.cos(ang)) * 0.016;
      return [s * (0.002 + Math.cos(ang) * r * (1 - 0.36 * v * v)), y, Math.sin(ang) * r * (1 - 0.25 * v * v)];
    },
    0.008,
    [0, -0.01, 0],
  );

  // Solid enclosed sculpted 2-tier faceted aerospace deltoid armor plate (lobby.jpg silhouette!).
  panel(
    upper,
    color,
    5,
    5,
    (u, v) => {
      const ang = (u - 0.5) * 2.12;
      const flatSide = Math.cos(ang * 0.84);
      // Crisp horizontal facet bevel around v = 0.38 catches bright sky top vs dark bevel skirt!
      const ridge = 1 - 0.2 * Math.abs(v - 0.42) - 0.32 * Math.pow(v, 2.3);
      const rx = (0.104 + 0.01 * Math.sin(v * Math.PI)) * ridge;
      const rz = (0.108 + 0.01 * Math.sin(v * Math.PI)) * (1 - 0.24 * Math.pow(v, 2.2));
      const y = -0.098 + v * 0.18 - (1 - Math.cos(ang)) * 0.016;
      const x = s * (0.012 + flatSide * rx - v * 0.024);
      const z = Math.sin(ang) * rz;
      return [x, y, z];
    },
    0.013,
    [-s * 0.02, -0.01, 0],
    true,
  );

  // Subtle dark trim lower bevel accent & machined top pin (replaces giant white blocks!).
  box(upper, [0.012, 0.012, 0.104], [s * 0.099, -0.082, 0], gunmetalDark).rotation.z = s * 0.12;
  box(upper, [0.036, 0.008, 0.052], [s * 0.034, 0.068, 0], alloy).rotation.z = -s * 0.46;

  // Crisp subtle unit chevron emblem (exact white V-chevron from lobby.jpg on Blue; brushed titanium slash on Red!).
  if (!bot) {
    const badge = plate(
      upper,
      [
        [-0.024, 0.016],
        [0, -0.002],
        [0.024, 0.016],
        [0, -0.016],
      ],
      0.0015,
      [0, 0, 0],
      stencil,
      0.0003,
    );
    badge.rotation.y = s * Math.PI * 0.5;
    badge.position.set(s * 0.11, -0.012, 0);
  } else {
    for (const off of [-0.016, 0.016]) {
      const slash = box(upper, [0.004, 0.032, 0.01], [s * 0.108, -0.012, off], titanium);
      slash.rotation.x = 0.34;
    }
  }

  for (const part of upper.children.slice(start)) {
    part.position.x += s * 0.26;
    part.position.y += 1.436;
    part.position.z += 0.008;
  }
}

// Athletic sculpted exosuit legs: tactile carbon-hex ballistic trousers, sleek swept quad plates,
// low-profile machined thigh gear, sculpted hinged knee pads, aerodynamic shin greaves & tactical boots.
export function legShell(leg, calf, foot, s, suit, lod = 0) {
  const prevLod = activeLod;
  activeLod = lod;
  try {
  const { shell: color, trim, power } = suit;

  // --- THIGH (length 0.40 m, y = 0..-0.40) ---
  jointBall(leg, [0.092, 0.094, 0.094], [0, 0, 0], fabric);
  shell(
    leg,
    fabric,
    [
      [-0.404, 0.068, 0.07],
      [-0.25, 0.094, 0.104],
      [-0.08, 0.106, 0.112],
      [0, 0.09, 0.094],
    ],
    0.86,
    14,
  );
  // Ballistic leg retention straps wrapping horizontally around carbon-weave thigh.
  for (const y of [-0.145, -0.265]) {
    shell(
      leg,
      fabricDark,
      [
        [y - 0.012, 0.103, 0.111],
        [y + 0.012, 0.105, 0.113],
      ],
      0.84,
      12,
    );
  }

  // Swept sculpted aerodynamic front/outer ballistic quad plate (lobby.jpg silhouette!).
  panel(
    leg,
    color,
    5,
    5,
    (u, v) => {
      const ang = s * (-0.42 + u * 1.65);
      const y = -0.348 + v * 0.272 + (1 - Math.abs(u - 0.5) * 2) * 0.022 * v;
      const r = 0.075 + v * 0.037 + Math.sin(v * Math.PI) * 0.009;
      return [Math.sin(ang) * r, y, -Math.cos(ang) * (r + 0.013)];
    },
    0.01,
    [0, -0.2, 0],
  );
  // Compact low-profile dark machined thigh utility rig (asymmetric tactical holster / spare mag pods).
  if (s > 0) {
    box(leg, [0.032, 0.13, 0.074], [0.104, -0.195, -0.008], gunmetal);
    box(leg, [0.01, 0.082, 0.042], [0.118, -0.188, -0.008], alloy);
    box(leg, [0.009, 0.018, 0.06], [0.113, -0.142, -0.008], titanium);
  } else {
    box(leg, [0.03, 0.116, 0.082], [-0.102, -0.2, -0.006], gunmetal);
    box(leg, [0.009, 0.08, 0.028], [-0.115, -0.2, -0.024], alloy);
    box(leg, [0.009, 0.08, 0.028], [-0.115, -0.2, 0.016], alloy);
  }

  // --- KNEE, AERODYNAMIC SHIN GREAVE & CALF (length 0.40 m, y = 0..-0.40) ---
  jointBall(calf, [0.074, 0.076, 0.076], [0, 0, 0], fabricDark);
  shell(
    calf,
    fabric,
    [
      [-0.4, 0.058, 0.06],
      [-0.19, 0.085, 0.094, 0.012],
      [-0.07, 0.076, 0.082, 0.006],
      [0, 0.066, 0.072],
    ],
    0.86,
    14,
  );

  // Sculpted clearcoat shin greave with sharp forward tibia ridge (NO giant white stripe!).
  shell(
    calf,
    color,
    [
      [-0.354, 0.065, 0.07, -0.004],
      [-0.295, 0.073, 0.082, -0.004],
      [-0.175, 0.09, 0.102, -0.003],
      [-0.092, 0.088, 0.098, -0.003],
      [-0.06, 0.073, 0.08, -0.002],
    ],
    power,
    12,
    2.1,
    0,
    { keel: 0.016, thick: 0.008 },
  );
  // Subtle recessed dark-steel tibia accent spine + machined calf armor strut.
  shell(
    calf,
    gunmetal,
    [
      [-0.335, 0.068, 0.074, -0.005],
      [-0.175, 0.091, 0.104, -0.004],
      [-0.095, 0.089, 0.1, -0.004],
    ],
    0.72,
    4,
    0.22,
    0,
    { keel: 0.017 },
  );
  shell(
    calf,
    gunmetal,
    [
      [-0.28, 0.073, 0.092, 0.01],
      [-0.17, 0.087, 0.104, 0.01],
      [-0.095, 0.081, 0.094, 0.008],
    ],
    0.82,
    8,
    0.92,
    Math.PI,
    { thick: 0.006 },
  );

  // Sculpted angular hinged knee armor (dark machined cradle + clearcoat team shield + titanium rotary pins).
  panel(
    calf,
    gunmetal,
    4,
    3,
    (u, v) => {
      const x = (u - 0.5) * 0.102 * (1 - 0.3 * Math.abs(v - 0.5));
      const y = -0.054 + v * 0.11;
      const arch = Math.cos((u - 0.5) * Math.PI) * Math.sin(v * Math.PI);
      return [x, y, -0.068 - 0.04 * arch];
    },
    0.009,
    [0, 0, 0],
  );
  panel(
    calf,
    color,
    4,
    3,
    (u, v) => {
      const x = (u - 0.5) * 0.076 * (1 - 0.36 * Math.abs(v - 0.5));
      const y = -0.042 + v * 0.084;
      const arch = Math.cos((u - 0.5) * Math.PI) * Math.sin(v * Math.PI);
      return [x, y, -0.078 - 0.039 * arch];
    },
    0.007,
    [0, 0, 0],
  );
  for (const side of [-1, 1]) {
    const p1 = rod(calf, [side * 0.065, 0, 0], [side * 0.08, 0, 0], 0.024, gunmetalDark);
    p1.geometry = bearing;
    const p2 = rod(calf, [side * 0.08, 0, 0], [side * 0.084, 0, 0], 0.015, titanium);
    p2.geometry = bearing;
  }

  // --- GROUNDED ARMORED TACTICAL COMBAT BOOT (sole strictly flat at y = -0.106) ---
  jointBall(foot, [0.058, 0.062, 0.064], [0, 0, 0], fabricDark);
  shell(
    foot,
    gunmetalDark,
    [
      [-0.106, 0.065, 0.152, -0.044, 0, 0, 0, 0.09],
      [-0.094, 0.071, 0.158, -0.044, 0, 0, 0, 0.094],
      [-0.074, 0.072, 0.16, -0.044, 0, 0, 0, 0.094],
      [-0.064, 0.067, 0.15, -0.044, 0, 0, 0, 0.088],
    ],
    0.58,
    12,
    Math.PI,
    0,
    { capBottom: true, keel: 0.006 },
  );
  shell(
    foot,
    fabricDark,
    [
      [-0.076, 0.066, 0.146, -0.044, 0, 0, 0, 0.086],
      [-0.048, 0.068, 0.14, -0.04, 0, 0, 0, 0.082],
      [-0.016, 0.065, 0.1, -0.022, 0, 0, 0, 0.072],
      [0.024, 0.061, 0.068, -0.004, 0, 0, 0, 0.066],
    ],
    0.66,
    12,
  );
  shell(
    foot,
    alloy,
    [
      [-0.08, 0.069, 0.156, -0.045],
      [-0.054, 0.071, 0.154, -0.045],
      [-0.032, 0.063, 0.13, -0.04],
    ],
    0.62,
    8,
    0.96,
    0,
    { keel: 0.008 },
  );
  shell(
    foot,
    color,
    [
      [-0.042, 0.069, 0.128, -0.034],
      [-0.012, 0.067, 0.098, -0.02],
      [0.018, 0.063, 0.07, -0.004],
    ],
    0.68,
    8,
    0.85,
    0,
    { thick: 0.005 },
  );
  shell(
    foot,
    gunmetal,
    [
      [-0.082, 0.067, 0.04, -0.044, 0, 0, 0, 0.092],
      [-0.036, 0.065, 0.04, -0.036, 0, 0, 0, 0.086],
      [-0.006, 0.061, 0.04, -0.02, 0, 0, 0, 0.076],
    ],
    0.68,
    8,
    0.82,
    Math.PI,
  );
  } finally {
    activeLod = prevLod;
  }
}

// Sculpted aerospace tactical arms: carbon-hex sleeves, clearcoat bicep & vambrace plates,
// brushed titanium rotary elbow bearings, and armored knuckle-plated combat gloves (matches lobby.jpg!).
export function armShell(arm, forearm, hand, s, suit, lod = 0) {
  const prevLod = activeLod;
  activeLod = lod;
  try {
  const { shell: color, trim, power } = suit;

  // --- UPPER ARM (length 0.30 m, y = 0..-0.30) ---
  jointBall(arm, [0.058, 0.056, 0.064], [0, 0, 0], fabricDark);
  shell(
    arm,
    fabric,
    [
      [-0.304, 0.056, 0.06],
      [-0.15, 0.076, 0.082],
      [0, 0.062, 0.066],
    ],
    0.86,
    12,
  );
  shell(
    arm,
    color,
    [
      [-0.244, 0.066, 0.068, 0, 0, 0, -s * 0.02],
      [-0.205, 0.081, 0.085, 0, 0, 0, -s * 0.016],
      [-0.138, 0.086, 0.093],
      [-0.092, 0.077, 0.083],
    ],
    power,
    12,
    2.05,
    s * 0.24,
    { thick: 0.007 },
  );
  shell(
    arm,
    fabricDark,
    [
      [-0.236, 0.075, 0.079],
      [-0.214, 0.08, 0.085],
    ],
    0.86,
    10,
  );

  // --- ELBOW BEARING & FACETED VAMBRACE GAUNTLET (length 0.315 m, y = 0..-0.315) ---
  jointBall(forearm, [0.06, 0.062, 0.062], [0, 0, 0], fabricDark);
  box(forearm, [0.068, 0.076, 0.038], [0, 0, 0.044], gunmetal);
  box(forearm, [0.048, 0.048, 0.012], [0, 0, 0.063], alloy);
  const ePin = rod(forearm, [s * 0.054, 0, 0], [s * 0.065, 0, 0], 0.019, gunmetalDark);
  ePin.geometry = bearing;
  const eCap = rod(forearm, [s * 0.065, 0, 0], [s * 0.069, 0, 0], 0.012, titanium);
  eCap.geometry = bearing;

  shell(
    forearm,
    fabric,
    [
      [-0.314, 0.044, 0.046],
      [-0.15, 0.063, 0.069],
      [0, 0.062, 0.064],
    ],
    0.86,
    12,
  );

  shell(
    forearm,
    gunmetal,
    [
      [-0.264, 0.049, 0.052],
      [-0.235, 0.057, 0.06],
      [-0.115, 0.074, 0.08],
      [-0.055, 0.075, 0.082],
      [-0.025, 0.066, 0.07],
    ],
    0.78,
    12,
  );
  shell(
    forearm,
    color,
    [
      [-0.248, 0.056, 0.059],
      [-0.118, 0.079, 0.085],
      [-0.062, 0.08, 0.087],
      [-0.036, 0.073, 0.077],
    ],
    power,
    12,
    2.32,
    s * 1.32,
    { thick: 0.006 },
  );
  // Subtle machined titanium forearm channel accent & left-wrist tactical data pad.
  shell(
    forearm,
    alloy,
    [
      [-0.228, 0.06, 0.063],
      [-0.072, 0.081, 0.088],
    ],
    power,
    3,
    0.16,
    s * 1.32,
  );
  if (s < 0) {
    box(forearm, [0.014, 0.074, 0.042], [-0.072, -0.155, -0.012], gunmetalDark);
    box(forearm, [0.006, 0.054, 0.028], [-0.078, -0.155, -0.012], glass);
  }
  const w1 = rod(forearm, [0, -0.278, 0], [0, -0.252, 0], 0.052, gunmetalDark);
  w1.geometry = bearing;
  const w2 = rod(forearm, [0, -0.285, 0], [0, -0.277, 0], 0.05, titanium);
  w2.geometry = bearing;

  // --- ARMORED TACTICAL COMBAT GLOVE (matches lobby.jpg armored hand & knuckle segments!) ---
  jointBall(hand, [0.045, 0.048, 0.049], [0, 0, 0], fabricDark);
  shell(
    hand,
    color,
    [
      [-0.034, 0.036, 0.026, 0.017],
      [-0.018, 0.048, 0.041, 0.016],
      [0.022, 0.05, 0.044, 0.014],
      [0.04, 0.038, 0.032, 0.011],
    ],
    0.62,
    8,
    1.22,
    Math.PI,
    { thick: 0.004 },
  );
  box(hand, [0.068, 0.015, 0.018], [0, 0.026, 0.045], alloy);
  box(hand, [0.022, 0.06, 0.054], [s * 0.039, -0.003, 0.002], fabricDark).rotation.z = -s * 0.18;
  for (let f = 0; f < 4; f++) {
    const x = -0.03 + 0.02 * f;
    const reach = 0.004 * Math.abs(f - 1.4);
    box(hand, [0.016, 0.024, 0.025], [x, 0.02, -0.042 + reach], color).rotation.x = 0.28;
    box(hand, [0.016, 0.028, 0.052], [x, -0.016, -0.018 + reach], fabricDark);
    box(hand, [0.015, 0.016, 0.026], [x, -0.03, -0.021], trim).rotation.x = -0.45;
  }
  box(hand, [0.022, 0.048, 0.032], [-s * 0.041, 0.012, -0.009], fabricDark).rotation.z = s * 0.29;
  } finally {
    activeLod = prevLod;
  }
}
