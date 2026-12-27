import {
  AdditiveBlending,
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  ConeGeometry,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector3,
} from 'three';
import * as T from 'three';

const V = T.Vector3;
const { clamp } = T.MathUtils;
const ice = 0x24dcff,
  ember = 0xff6228,
  rose = 0xff244c,
  gold = 0xffbe38,
  violet = 0xb884ff,
  smokeCol = 0x8ea4be;
const up = new V(0, 1, 0);
export const FADE_TIME = 0.78;
const sizes = { pistol: 0.88, rifle: 1.08, marksman: 1.25, sniper: 1.52, shotgun: 1.48, railgun: 1.56 };
const weaponColors = {
  pistol: 0x3ceeff,
  rifle: 0x28d6ff,
  marksman: 0xffa828,
  sniper: 0xbe80ff,
  shotgun: 0xff8a24,
  railgun: 0x3ef8c6,
};

// Sleek AAA tactical sci-fi 3D muzzle blast:
// 1) Crisp directional muzzle-brake flash: tight white-hot bore core + elongated horizontal
//    compensator gas vents + sharp X-shaped plasma flame jets.
// 2) Crossed 3D forward supersonic plasma lances jetting downrange along -Z!
export function muzzleFlash(id) {
  const flash = new T.Group();
  flash.visible = false;
  if (!sizes[id]) return flash;
  const col = new T.Color(weaponColors[id] || 0x38d8ff);
  const scale = sizes[id];

  const frontMat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
    uniforms: {
      tint: { value: col },
      uMode: { value: id === 'shotgun' ? 1.0 : id === 'railgun' ? 2.0 : 0.0 },
    },
    vertexShader: `
      varying highp vec2 q;
      void main(){
        q = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      precision mediump float;
      uniform vec3 tint;
      uniform float uMode;
      varying highp vec2 q;
      void main(){
        float r = max(0.0001, length(q));
        float a = atan(q.y, q.x);
        float core = exp(-28.0 * r * r);
        float energy;
        float hot;
        if (uMode > 0.5 && uMode < 1.5) {
          // SG-9: Wide 60-degree 6-prong door-breacher starburst + blazing top gas plumes!
          float star6 = pow(max(0.0001, abs(cos(a * 3.0))), 6.0) * (1.0 - smoothstep(0.16, 0.98, r));
          float ringFlare = exp(-pow((r - 0.34) * 8.5, 2.0)) * 0.72;
          float topPlume = exp(-pow(q.x * 5.2, 2.0)) * smoothstep(0.0, 0.14, q.y) * (1.0 - smoothstep(0.24, 0.92, q.y)) * 1.15;
          energy = exp(-16.0 * r * r) * 1.85 + star6 * 1.55 + ringFlare + topPlume;
          hot = clamp(exp(-18.0 * r * r) * 1.3 + star6 * 0.45, 0.0, 1.0);
        } else if (uMode > 1.5) {
          // RG-7: Collimated razor horizontal electromagnetic shear-cross + intense cyan-white lance!
          float shearX = exp(-pow(q.y * 14.0, 2.0)) * (1.0 - smoothstep(0.16, 0.96, abs(q.x)));
          float shearY = exp(-pow(q.x * 18.0, 2.0)) * (1.0 - smoothstep(0.12, 0.78, abs(q.y)));
          float machRing = exp(-pow((r - 0.38) * 14.0, 2.0)) * 0.56;
          energy = core * 1.45 + shearX * 1.25 + shearY * 0.72 + machRing;
          hot = clamp(core * 1.15 + shearX * 0.45, 0.0, 1.0);
        } else {
          float sideJet = exp(-pow(q.y * 8.5, 2.0)) * smoothstep(0.04, 0.16, abs(q.x)) * (1.0 - smoothstep(0.22, 0.98, abs(q.x)));
          float diag = pow(max(0.0001, abs(sin(a * 2.0))), 10.0) * (1.0 - smoothstep(0.14, 0.72, r));
          float topPort = exp(-pow(q.x * 9.0, 2.0)) * smoothstep(0.0, 0.12, q.y) * (1.0 - smoothstep(0.18, 0.64, q.y)) * 0.75;
          float needles = pow(max(0.0001, abs(cos(a * 9.0 + 0.4))), 48.0) * smoothstep(0.18, 0.34, r) * (1.0 - smoothstep(0.45, 0.95, r));
          energy = core * 1.55 + sideJet * 1.35 + diag * 0.95 + topPort + needles * 0.9;
          hot = clamp(core * 1.15 + sideJet * 0.42 + diag * 0.32, 0.0, 1.0);
        }
        float mask = 1.0 - smoothstep(0.84, 1.0, r);
        vec3 hdr = mix(tint * 2.5, vec3(3.1, 3.05, 2.95), hot);
        gl_FragColor = vec4(hdr * energy * mask, clamp(energy * mask, 0.0, 1.0));
      }`,
  });
  const front = new T.Mesh(new T.PlaneGeometry(0.68, 0.56), frontMat);
  front.scale.setScalar(scale);
  front.position.z = -0.025;
  front.renderOrder = 6;
  flash.add(front);

  const coneMat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
    uniforms: { tint: { value: col } },
    vertexShader: `
      varying highp vec2 vUv;
      void main(){
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      precision mediump float;
      uniform vec3 tint;
      varying highp vec2 vUv;
      void main(){
        float z = vUv.y;
        float halfW = mix(0.46, 0.03, pow(z, 0.65));
        float dx = abs(vUv.x - 0.5) / max(halfW, 0.01);
        float tongue = (1.0 - smoothstep(0.08, 1.0, dx)) * smoothstep(0.0, 0.06, z) * (1.0 - smoothstep(0.26, 1.0, z));
        float lance = (1.0 - smoothstep(0.02, 0.28, dx)) * (1.0 - smoothstep(0.15, 0.94, z));
        float shockRing = exp(-pow((z - 0.26) * 14.0, 2.0)) * (1.0 - smoothstep(0.2, 0.85, dx)) * 0.55;
        float alpha = clamp(tongue * 0.8 + lance * 1.15 + shockRing, 0.0, 1.0);
        vec3 hdr = mix(tint * 2.4, vec3(3.2, 3.1, 3.0), clamp(lance * 0.85, 0.0, 1.0));
        gl_FragColor = vec4(hdr * alpha, alpha);
      }`,
  });
  const coneGeo = new T.PlaneGeometry(0.24 * scale, 0.72 * scale);
  coneGeo.translate(0, 0.35 * scale, 0);
  coneGeo.rotateX(-Math.PI / 2);
  for (const ang of [Math.PI / 4, -Math.PI / 4]) {
    const cone = new T.Mesh(coneGeo, coneMat);
    cone.rotation.z = ang;
    cone.renderOrder = 6;
    flash.add(cone);
  }
  return flash;
}

// Each rig owns the sweep & hit-impact uniforms. Keep the original baked PBR shader
// and geometry, including its surface finish, across every life.
export function scanMaterials(root, scan, rim = true, hitOrigin = null, hitTint = null) {
  const variants = new Map();
  const hasHit = !!(hitOrigin && hitTint);
  const keySuffix = (rim ? '-vector-scan-rim' : '-vector-scan') + (hasHit ? '-hit' : '');
  root.traverse((mesh) => {
    if (!mesh.isMesh || mesh.material.isShaderMaterial) return;
    const original = mesh.material;
    if (!variants.has(original)) {
      const mat = original.clone();
      mat.customProgramCacheKey = function () {
        const base = original.customProgramCacheKey.call(this);
        return base + keySuffix;
      };
      const isLit = !original.isMeshBasicMaterial && !original.emissive?.getHex();
      const rimCode =
        rim && isLit
          ? `
          float rimNdv = clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
          float rimEdge = pow(1.0 - rimNdv, 3.6);
          float rimBoost = mix(0.24, 0.56, smoothstep(5.0, 26.0, length(vViewPosition)));
          outgoingLight += scan.xyz * rimEdge * rimBoost;`
          : '';
      const hitUniforms = hasHit ? 'uniform vec4 hitOrigin; uniform vec4 hitTint;\n' : '';
      const hitCode = hasHit && isLit
        ? `
          if (hitTint.w > 0.005) {
            float hitD = length(vScan - hitOrigin.xyz);
            float waveR = 0.06 + hitOrigin.w * 1.45;
            float ring = exp(-pow((hitD - waveR) * 12.5, 2.0));
            float hotSpot = exp(-hitD * 6.0) * (1.0 - hitOrigin.w * 0.78);
            float grid = 0.68 + 0.32 * sin(vScan.y * 62.0) * cos((vScan.x + vScan.z) * 62.0);
            float hitNdv = clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
            float hitFresnel = pow(1.0 - hitNdv, 2.75) * 0.62;
            outgoingLight += hitTint.rgb * hitTint.w * ((ring * 1.35 + hotSpot * 1.05) * grid + hitFresnel);
          }`
        : '';
      mat.onBeforeCompile = (shader, renderer) => {
        original.onBeforeCompile(shader, renderer);
        shader.uniforms.scan = scan;
        if (hasHit) {
          shader.uniforms.hitOrigin = hitOrigin;
          shader.uniforms.hitTint = hitTint;
        }
        shader.vertexShader =
          'varying vec3 vScan;\n' +
          shader.vertexShader.replace(
            '#include <project_vertex>',
            `
          vScan=(modelMatrix*vec4(transformed,1.)).xyz;
          #include <project_vertex>`,
          );
        shader.fragmentShader =
          `varying vec3 vScan; uniform vec4 scan;\n${hitUniforms}` +
          shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `
          ${rimCode}
          ${hitCode}
          if(scan.w<30.){
            vec3 cell=floor(vScan*vec3(18.,34.,18.));
            float noise=fract(sin(dot(cell,vec3(17.11,3.71,66.23)))*4313.63);
            float edge=scan.w-vScan.y+.14*(noise-.5);
            if(edge<0.)discard;
            outgoingLight+=scan.xyz*3.*(1.-smoothstep(.0,.18,edge));
            outgoingLight+=vec3(3.)*(1.-smoothstep(.0,.042,edge));
          }
          #include <opaque_fragment>`,
          );
      };
      variants.set(original, mat);
    }
    mesh.material = variants.get(original);
  });
}

export function surfaceNormal(point, colliders) {
  const n = _surfN.set(0, 1, 0);
  let best = Math.min(0.035, Math.abs(point.y));
  for (const { min, max, slope } of colliders) {
    if (
      point.x < min.x - 0.035 ||
      point.z < min.z - 0.035 ||
      point.y < min.y - 0.035 ||
      point.x > max.x + 0.035 ||
      point.z > max.z + 0.035 ||
      point.y > max.y + 0.035
    )
      continue;
    if (slope) {
      const d = Math.abs(point.y - (point[slope.axis] - slope.start) * slope.grade - (slope.padding || 0));
      if (d < best) {
        best = d;
        n.copy(up);
        n[slope.axis] = -slope.grade;
        n.normalize();
      }
    }
    for (const axis of ['x', 'y', 'z']) {
      for (const sign of [-1, 1]) {
        if (slope && axis === 'y' && sign === 1) continue;
        const d = Math.abs(point[axis] - (sign > 0 ? max : min)[axis]);
        if (d < best) {
          best = d;
          n.set(0, 0, 0);
          n[axis] = sign;
        }
      }
    }
  }
  return best < 0.035 ? n : null;
}

// All world VFX (glows, tracers, shock rings, shards, scorch craters, billowing smoke, hot casings & lasers)
// share ONE single batched dynamic WebGL draw call backed by a zero-allocation object pool!
const capacity = 1400;
const shape = { glow: 0, streak: 1, ring: 2, shard: 3, mark: 4, smoke: 5, casing: 6, laser: 7 };
const xAxis = new V(),
  yAxis = new V(),
  zAxis = new V(),
  center = new V(),
  across = new V(),
  along = new V(),
  view = new V(),
  _a = new V(),
  _b = new V(),
  _seg = new V();
// Scratch vectors for zero per-particle heap allocations during heavy combat & explosions.
const _p = new V(),
  _v = new V(),
  _dir = new V(),
  _n = new V(),
  _surfN = new V();

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

// Pre-bake ALL 8 VFX particle shapes into ONE 512x256 (4x2 x 128px) procedural DataTexture ONCE at module load.
// Eliminates the expensive 8-branch exp()/sin()/cos()/atan()/length() fragment shader on every transparent pixel!
// Channel packing: R = alpha, G = hotCore (or top-lit shade for smoke / emberCore for mark), B = hdrGainNorm.
function buildVfxAtlas() {
  const T = 128;
  const cols = 4;
  const rows = 2;
  const W = T * cols;
  const H = T * rows;
  const data = new Uint8Array(W * H * 4);

  const bakeGain = (gain) => Math.round(clamp01((gain - 0.85) / 1.95) * 255);
  const put = (tile, x, y, a, g, hdrGain) => {
    const col = tile & 3;
    const row = tile >> 2;
    const px = col * T + x;
    const py = row * T + y;
    const k = (py * W + px) * 4;
    data[k] = Math.round(clamp01(a) * 255);
    data[k + 1] = Math.round(clamp01(g) * 255);
    data[k + 2] = bakeGain(hdrGain);
    data[k + 3] = 255;
  };

  for (let y = 0; y < T; y++) {
    const qy = (y + 0.5) / T * 2 - 1;
    for (let x = 0; x < T; x++) {
      const qx = (x + 0.5) / T * 2 - 1;
      const r = Math.hypot(qx, qy);

      // 0: glow
      {
        const alpha = Math.exp(-4.2 * r * r) * (1 - smoothstep(0.72, 1.0, r));
        const hot = 1 - smoothstep(0.03, 0.34, r);
        put(0, x, y, alpha, hot, 2.4);
      }
      // 1: streak
      {
        const d = Math.abs(qy);
        const taper = smoothstep(-1.0, -0.08, qx) * (1 - smoothstep(0.76, 1.0, qx));
        const alpha = (0.62 * Math.exp(-3.6 * d * d) + 1 - smoothstep(0.11, 0.44, d)) * taper;
        const hot = (1 - smoothstep(0.02, 0.28, d)) * 0.96;
        put(1, x, y, alpha, hot, 2.75);
      }
      // 2: ring
      {
        const d = Math.abs(r - 0.82);
        const alpha = (1 - smoothstep(0.014, 0.16, d)) * (0.76 + 0.24 * Math.sin(6.0 * Math.atan2(qy, qx)));
        const hot = 0.78 * (1 - smoothstep(0.01, 0.075, d));
        put(2, x, y, alpha, hot, 2.35);
      }
      // 3: shard
      {
        const alpha = 1 - smoothstep(0.72, 1.0, Math.max(Math.abs(qx), Math.abs(qy)));
        const hot = 0.65 * (1 - smoothstep(-1.0, 0.45, qx));
        put(3, x, y, alpha, hot, 1.85);
      }
      // 4: mark (crater + rim + emberCore mask packed in G)
      {
        const crater = 1 - smoothstep(0.28, 0.96, r);
        const rimScorch = smoothstep(0.35, 0.65, r) * (1 - smoothstep(0.68, 0.98, r));
        const ember = 1 - smoothstep(0.04, 0.5, r);
        const alpha = clamp01(crater + rimScorch * 0.4);
        put(4, x, y, alpha, ember, 1.0);
      }
      // 5: smoke (turbulent volumetric puff; G packs top-lit brightness factor)
      {
        const turb = 0.82 + 0.1 * Math.sin(qx * 5.2 + qy * 3.8) + 0.08 * Math.cos(qy * 4.8 - qx * 4.2);
        const nr = r / turb;
        const alpha = Math.exp(-2.0 * nr * nr) * (1 - smoothstep(0.55, 1.0, nr));
        const shadeTop = 0.82 + 0.28 * clamp01(qy * 0.5 + 0.5);
        put(5, x, y, alpha, shadeTop / 1.1, 0.88);
      }
      // 6: casing
      {
        const boxMask = 1 - smoothstep(0.64, 0.95, Math.max(Math.abs(qx) * 0.8, Math.abs(qy) * 1.7));
        const hot = (1 - smoothstep(0.0, 0.55, Math.abs(qy) * 1.7)) * 0.62;
        put(6, x, y, boxMask, hot, 2.1);
      }
      // 7: laser (end fade baked on X, crisp core + soft halo on Y)
      {
        const d = Math.abs(qy);
        const core = 1 - smoothstep(0.04, 0.24, d);
        const halo = Math.exp(-4.8 * d * d) * 0.62;
        const endFade = smoothstep(-1.0, -0.92, qx) * (1 - smoothstep(0.96, 1.0, qx));
        const alpha = (core + halo) * endFade;
        const hot = core * 0.85;
        put(7, x, y, alpha, hot, 2.6);
      }
    }
  }

  const tex = new DataTexture(data, W, H, RGBAFormat, UnsignedByteType);
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const vfxAtlas = buildVfxAtlas();

function layer() {
  const geo = new T.BufferGeometry();
  const stream = new T.InterleavedBuffer(new Float32Array(capacity * 4 * 10), 10).setUsage(
    T.DynamicDrawUsage,
  );
  const attr = (name, size, offset) =>
    geo.setAttribute(name, new T.InterleavedBufferAttribute(stream, size, offset));
  attr('position', 3, 0);
  attr('uv', 2, 3);
  attr('rgba', 4, 5);
  attr('kind', 1, 9);
  const indices = [];
  for (let i = 0; i < capacity * 4; i += 4) indices.push(i, i + 1, i + 2, i + 2, i + 3, i);
  geo.setIndex(indices);
  geo.setDrawRange(0, 0);
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
    uniforms: { uAtlas: { value: vfxAtlas } },
    vertexShader: `
      attribute vec4 rgba; attribute float kind;
      varying vec4 shade; varying float style; varying highp vec2 vAtlasUv;
      void main(){
        shade = rgba;
        style = kind;
        float tile = floor(kind + 0.5);
        float col = mod(tile, 4.0);
        float row = floor(tile * 0.25);
        // Normalize laser beam uv.y (which stores +/- half-width) onto [-1, 1] inside its tile.
        vec2 q = kind > 6.5 ? vec2(uv.x, uv.y < 0.0 ? -1.0 : 1.0) : uv;
        vec2 localUv = q * 0.5 + 0.5;
        // Inset by 1.5 texels inside each 128x128 tile to prevent bilinear atlas bleed.
        vec2 pad = vec2(1.5 / 512.0, 1.5 / 256.0);
        vec2 tileMin = vec2(col * 0.25, row * 0.5) + pad;
        vec2 tileSpan = vec2(0.25, 0.5) - pad * 2.0;
        vAtlasUv = tileMin + localUv * tileSpan;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      precision mediump float;
      uniform sampler2D uAtlas;
      varying vec4 shade; varying float style; varying highp vec2 vAtlasUv;
      void main(){
        vec3 s = texture2D(uAtlas, vAtlasUv).rgb;
        float a = s.r * shade.a;
        if (a < 0.012) discard;
        vec3 baseCol = shade.rgb;
        float hot = s.g;
        float hdrGain = 0.85 + s.b * 1.95;
        if (style > 3.5 && style < 5.5) {
          if (style < 4.5) {
            float emberCore = s.g * smoothstep(0.38, 0.95, shade.a);
            baseCol = mix(baseCol, vec3(2.2, 0.72, 0.18), emberCore);
            hot = emberCore * 0.65;
            hdrGain = 1.0 + emberCore * 1.6;
          } else {
            baseCol *= s.g * 1.1;
            hot = 0.0;
            hdrGain = 0.88;
          }
        }
        vec3 col = mix(baseCol, vec3(1.0), hot) * hdrGain;
        gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
      }`,
  });
  const mesh = new T.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return { mesh, stream };
}

function makeSlot() {
  return {
    kind: 0,
    pos: new V(),
    to: new V(),
    velocity: new V(),
    normal: new V(),
    hasTo: false,
    hasVel: false,
    hasNormal: false,
    hasBasis: false,
    ax: 0,
    ay: 0,
    az: 0,
    bx: 0,
    by: 0,
    bz: 0,
    beam: false,
    local: false,
    color: 0xffffff,
    r: 1,
    g: 1,
    b: 1,
    duration: 1,
    size: 0.1,
    age: 0,
    gravity: 0,
    drag: 0,
    grow: 0,
    alpha: 1,
    spin: 0,
  };
}

export class Effects {
  constructor(world) {
    Object.assign(this, layer());
    world.add(this.mesh);
    // Tiered VFX budget: 0=ultralow (350), 1=low (650), 2=medium (1000), 3=high (1400).
    this.tier = 3;
    // Pre-allocated slot pool eliminates runtime GC pauses during bursts & explosions!
    this.pool = Array.from({ length: capacity }, makeSlot);
    this.free = [...this.pool];
    this.live = [];
    this.smokeCount = 0;
    this.clear();
  }
  get low() {
    return this.tier <= 1;
  }
  set low(v) {
    this.tier = v ? 1 : 3;
  }
  clear() {
    while (this.live.length) this.free.push(this.live.pop());
    this.smokeCount = 0;
    this.mesh.geometry.setDrawRange(0, 0);
    this.mesh.visible = false;
  }
  spawn(kind, pos, color, duration, size) {
    const cap = this.tier === 0 ? 350 : this.tier === 1 ? 650 : this.tier === 2 ? 1000 : capacity;
    let slot = null;
    let reused = false;
    if (kind === shape.smoke) {
      const maxSmoke = this.tier === 0 ? 3 : this.tier === 1 ? 6 : this.tier === 2 ? 10 : 14;
      if (this.smokeCount >= maxSmoke) {
        let oldestIdx = -1;
        let oldestFrac = -1;
        for (let i = 0; i < this.live.length; i++) {
          const f = this.live[i];
          if (f.kind === shape.smoke) {
            const frac = f.age / Math.max(0.001, f.duration);
            if (frac > oldestFrac) {
              oldestFrac = frac;
              oldestIdx = i;
            }
          }
        }
        if (oldestIdx >= 0) {
          slot = this.live[oldestIdx];
          reused = true;
        }
      }
    }
    if (!slot) {
      if (this.live.length < cap && this.free.length) {
        slot = this.free.pop();
      } else {
        // Recycle oldest slot O(1)-amortized when tier budget is saturated.
        slot = this.live[0];
        if (slot.kind === shape.smoke) this.smokeCount = Math.max(0, this.smokeCount - 1);
        this.live[0] = this.live[this.live.length - 1];
        this.live.pop();
      }
      if (kind === shape.smoke) this.smokeCount++;
    }
    slot.kind = kind;
    slot.pos.copy(pos);
    slot.color = color;
    slot.r = (color >> 16) / 255;
    slot.g = ((color >> 8) & 255) / 255;
    slot.b = (color & 255) / 255;
    slot.duration = duration;
    slot.size = size;
    slot.age = 0;
    slot.hasTo = false;
    slot.hasVel = false;
    slot.hasNormal = false;
    slot.hasBasis = false;
    slot.beam = false;
    slot.local = false;
    slot.gravity = 0;
    slot.drag = 0;
    slot.grow = 0;
    slot.alpha = 1;
    slot.spin = 0;
    if (!reused) this.live.push(slot);
    return slot;
  }

  muzzleBlast(origin, forward, right, camUp, weapon, local = true) {
    const color = weaponColors[weapon] || ice;
    const sz = sizes[weapon] || 1.0;
    const heavy = weapon === 'sniper' || weapon === 'marksman';

    _p.copy(origin).addScaledVector(forward, 0.14);
    const ring = this.spawn(shape.ring, _p, color, heavy ? 0.19 : 0.13, (heavy ? 0.34 : 0.22) * sz);
    ring.hasNormal = true;
    ring.normal.copy(forward);

    _p.copy(origin).addScaledVector(forward, 0.04);
    this.spawn(shape.glow, _p, color, heavy ? 0.11 : 0.075, 0.28 * sz);

    const smokeCount = this.low ? 2 : heavy ? 4 : 3;
    _p.copy(origin).addScaledVector(forward, 0.08);
    for (let i = 0; i < smokeCount; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const f = this.spawn(
        shape.smoke,
        _p,
        i % 2 === 0 ? smokeCol : 0xb2c4da,
        (heavy ? 0.78 : 0.56) + Math.random() * 0.3,
        (heavy ? 0.16 : 0.115) * sz,
      );
      f.hasVel = true;
      f.velocity
        .copy(forward)
        .multiplyScalar(1.3 + Math.random() * 1.9)
        .addScaledVector(right, side * (0.75 + Math.random() * 1.4))
        .addScaledVector(camUp, 0.32 + Math.random() * 0.72);
      f.gravity = -0.95;
      f.drag = 4.2;
      f.grow = 2.5;
      f.alpha = local ? 0.5 : 0.36;
      f.spin = i * 1.9;
    }

    const sparkCount = this.low ? 3 : heavy ? 9 : 6;
    _p.copy(origin).addScaledVector(forward, 0.04);
    for (let i = 0; i < sparkCount; i++) {
      const f = this.spawn(
        shape.streak,
        _p,
        i % 3 === 0 ? 0xfff0b8 : color,
        0.11 + Math.random() * 0.14,
        0.014 + Math.random() * 0.018,
      );
      f.hasVel = true;
      f.velocity
        .copy(forward)
        .multiplyScalar(6.5 + Math.random() * 9.0)
        .addScaledVector(right, (Math.random() - 0.5) * 4.8)
        .addScaledVector(camUp, (Math.random() - 0.32) * 3.6);
      f.gravity = 8.2;
    }

    if (local && !this.low) {
      _p.copy(origin)
        .addScaledVector(forward, -0.18)
        .addScaledVector(right, 0.085)
        .addScaledVector(camUp, -0.015);
      const c = this.spawn(
        shape.casing,
        _p,
        weapon === 'marksman' ? 0xffae36 : weapon === 'sniper' ? 0xc892ff : 0xffd26a,
        0.62,
        weapon === 'sniper' ? 0.032 : 0.024,
      );
      c.hasVel = true;
      c.velocity
        .copy(right)
        .multiplyScalar(1.55 + Math.random() * 0.65)
        .addScaledVector(camUp, 1.45 + Math.random() * 0.55)
        .addScaledVector(forward, -0.15 + Math.random() * 0.25);
      c.gravity = 8.6;
      c.spin = Math.random() * 6;
    }
  }

  smokeWisp(origin, camUp, right, weapon, strength = 1) {
    if (this.low) return;
    _p.copy(origin).addScaledVector(camUp, 0.015);
    const tint = weapon === 'marksman' ? 0xa89b8e : weapon === 'sniper' ? 0x9b92bc : 0x869ab2;
    const f = this.spawn(shape.smoke, _p, tint, 0.68 + Math.random() * 0.36, 0.068 + Math.random() * 0.042);
    f.hasVel = true;
    f.velocity
      .copy(camUp)
      .multiplyScalar(0.55 + Math.random() * 0.42)
      .addScaledVector(right, (Math.random() - 0.5) * 0.32);
    f.velocity.x += (Math.random() - 0.5) * 0.18;
    f.velocity.y += 0.12;
    f.velocity.z += (Math.random() - 0.5) * 0.18;
    f.gravity = -0.58;
    f.drag = 2.1;
    f.grow = 2.9;
    f.alpha = 0.44 * strength;
    f.spin = Math.random() * 6;
  }

  // Delicate plasma trail wisp behind thrown grenades in mid-flight!
  grenadeTrail(pos, hot = false) {
    const f = this.spawn(shape.glow, pos, hot ? 0xff4658 : 0x3ceeff, 0.18, hot ? 0.22 : 0.16);
    f.alpha = 0.68;
    if (!this.low) {
      const s = this.spawn(shape.smoke, pos, hot ? 0xff9888 : 0x8ad8f8, 0.38, 0.075);
      s.hasVel = true;
      s.velocity.set((Math.random() - 0.5) * 0.4, 0.35, (Math.random() - 0.5) * 0.4);
      s.drag = 2.6;
      s.grow = 1.8;
      s.alpha = 0.32;
      s.spin = Math.random() * 6;
    }
  }

  // Distinct angular 60-degree scatter cone VFX topology for the SG-9 Plasma Scattergun!
  // Tightens dynamically with ADS Plasma Choke (0..1)!
  shotgunCone(origin, forward, right, camUp, blue = true, choke = 0) {
    const tint = blue ? 0xff9228 : 0xff4458;
    const ch = clamp(choke || 0, 0, 1);
    _p.copy(origin).addScaledVector(forward, 0.22);
    this.spawn(shape.glow, _p, ch > 0.7 ? 0xfff6be : 0xffea9a, 0.12, 0.42 + ch * 0.1);
    // Expanding directional blast shockwave ring framing the breacher muzzle cone!
    const ring = this.spawn(shape.ring, _p, ch > 0.7 ? 0xffe26a : tint, 0.2, 0.48 - ch * 0.12);
    ring.hasNormal = true;
    ring.normal.copy(forward);
    const fan = this.low ? 8 : 14;
    const spreadBase = (0.34 - ch * 0.17);
    for (let i = 0; i < fan; i++) {
      const ang = (i / fan) * Math.PI * 2;
      const spread = spreadBase * (0.45 + Math.random() * 0.85);
      _v.copy(forward)
        .addScaledVector(right, Math.cos(ang) * spread)
        .addScaledVector(camUp, Math.sin(ang) * spread)
        .normalize()
        .multiplyScalar(12 + Math.random() * 8 + ch * 4);
      const f = this.spawn(
        shape.streak,
        _p,
        i % 3 === 0 ? 0xfff4c2 : tint,
        0.15 + Math.random() * 0.1,
        0.02 + ch * 0.004,
      );
      f.hasVel = true;
      f.velocity.copy(_v);
      f.gravity = 5.5;
    }
    if (!this.low) {
      for (let i = 0; i < 3; i++) {
        _p.copy(origin).addScaledVector(forward, 0.3 + i * 0.11);
        const s = this.spawn(shape.smoke, _p, i % 2 === 0 ? 0xc2a890 : 0x909aa8, 0.78, 0.22 + i * 0.03);
        s.hasVel = true;
        s.velocity
          .copy(forward)
          .multiplyScalar(2.6 + Math.random() * 1.5)
          .addScaledVector(right, (Math.random() - 0.5) * 1.9)
          .addScaledVector(camUp, 0.42 + Math.random() * 0.72);
        s.drag = 3.1;
        s.grow = 2.4;
        s.alpha = 0.28;
        s.spin = i * 1.8;
      }
    }
  }

  // Spinning crimson-and-brass 12ga shell ejection synced to SG-9 pump-rack bolt opening!
  ejectShotgunShell(origin, forward, right, camUp) {
    if (this.low) return;
    _p.copy(origin).addScaledVector(forward, -0.46).addScaledVector(right, 0.065).addScaledVector(camUp, 0.02);
    const hull = this.spawn(shape.casing, _p, 0xff3b30, 0.88, 0.052);
    hull.hasVel = true;
    hull.velocity
      .copy(right)
      .multiplyScalar(2.15 + Math.random() * 0.55)
      .addScaledVector(camUp, 1.55 + Math.random() * 0.45)
      .addScaledVector(forward, -0.45 + Math.random() * 0.25);
    hull.gravity = 9.2;
    hull.spin = Math.random() * 6;
    const brassCap = this.spawn(shape.casing, _p, 0xf2bc54, 0.84, 0.036);
    brassCap.hasVel = true;
    brassCap.velocity.copy(hull.velocity).addScaledVector(right, -0.14);
    brassCap.gravity = 9.2;
    brassCap.spin = hull.spin + 0.2;
    for (let i = 0; i < 2; i++) {
      const w = this.spawn(shape.smoke, _p, 0xb8c6d8, 0.58 + i * 0.2, 0.08 + i * 0.03);
      w.hasVel = true;
      w.velocity.copy(right).multiplyScalar(0.55 + i * 0.25).addScaledVector(camUp, 0.65);
      w.drag = 2.8;
      w.grow = 2.4;
      w.alpha = 0.42;
      w.spin = Math.random() * 6;
    }
  }

  // Distinct linear rail / corridor lance + spiraling helical corkscrew wake + Mach shockwave gates!
  railBeam(from, to, blue = true, local = false, power = 1) {
    const core = blue ? 0x3ef8c6 : 0xff3460;
    const pwr = clamp(power || 1, 0.85, 1.35);
    const distSq = from.distanceToSquared(to);
    if (distSq < 0.05) return;
    _dir.subVectors(to, from).normalize();
    const beam = this.spawn(shape.laser, from, 0xffffff, 0.48, 0.054 * pwr);
    beam.hasTo = true;
    beam.to.copy(to);
    beam.beam = true;
    beam.alpha = 0.98;
    beam.local = !!local;

    const halo = this.spawn(shape.laser, from, core, 0.72, 0.145 * pwr);
    halo.hasTo = true;
    halo.to.copy(to);
    halo.beam = true;
    halo.alpha = 0.78;
    halo.local = !!local;

    // Build orthonormal basis for the iconic spiraling helical plasma corkscrew wake!
    _n.set(Math.abs(_dir.y) > 0.9 ? 1 : 0, Math.abs(_dir.y) > 0.9 ? 0 : 1, 0);
    const u = _v.crossVectors(_dir, _n).normalize();
    const dist = Math.sqrt(distSq);
    const vX = u.x,
      vY = u.y,
      vZ = u.z;
    const wX = _dir.y * vZ - _dir.z * vY;
    const wY = _dir.z * vX - _dir.x * vZ;
    const wZ = _dir.x * vY - _dir.y * vX;

    if (!this.low) {
      const segs = Math.min(16, Math.max(8, Math.floor(dist / 3.2)));
      const rad = 0.16 * pwr;
      for (let i = 0; i < segs; i++) {
        const f0 = i / segs;
        const f1 = (i + 1) / segs;
        const a0 = f0 * dist * 0.95;
        const a1 = f1 * dist * 0.95;
        _p.lerpVectors(from, to, f0);
        _p.x += (vX * Math.cos(a0) + wX * Math.sin(a0)) * rad;
        _p.y += (vY * Math.cos(a0) + wY * Math.sin(a0)) * rad;
        _p.z += (vZ * Math.cos(a0) + wZ * Math.sin(a0)) * rad;
        const h = this.spawn(shape.laser, _p, i % 2 === 0 ? 0xa0ffe8 : core, 0.52 + f0 * 0.14, 0.022 * pwr);
        h.hasTo = true;
        h.to.lerpVectors(from, to, f1);
        h.to.x += (vX * Math.cos(a1) + wX * Math.sin(a1)) * rad;
        h.to.y += (vY * Math.cos(a1) + wY * Math.sin(a1)) * rad;
        h.to.z += (vZ * Math.cos(a1) + wZ * Math.sin(a1)) * rad;
        h.beam = true;
        h.alpha = 0.82;
        h.local = false;
      }
    }

    const gates = this.low ? 2 : Math.min(5, Math.max(3, Math.floor(dist / 8.5)));
    for (let i = 1; i <= gates; i++) {
      _p.lerpVectors(from, to, i / (gates + 1));
      const r = this.spawn(shape.ring, _p, core, 0.58, (0.68 + (i % 2) * 0.2) * pwr);
      r.hasNormal = true;
      r.normal.copy(_dir);
      if (!this.low && (i & 1) === 1) {
        const s = this.spawn(shape.smoke, _p, 0x86e8dc, 0.8, 0.22);
        s.hasVel = true;
        s.velocity.set((Math.random() - 0.5) * 0.6, 0.65, (Math.random() - 0.5) * 0.6);
        s.drag = 2.0;
        s.grow = 2.2;
        s.alpha = 0.34;
        s.spin = i * 2.3;
      }
    }
  }

  // Dedicated high-energy RG-7 wall impact detonation: molten crater + electric rings + cyan arcs + steam!
  railImpact(pos, normal) {
    _p.copy(pos).addScaledVector(normal, 0.032);
    const crater = this.spawn(shape.mark, _p, 0x0a1a1c, 9.0, 0.44);
    crater.hasNormal = true;
    crater.normal.copy(normal);
    this.spawn(shape.glow, _p, 0xffffff, 0.22, 1.45);
    this.spawn(shape.glow, _p, 0x3ef8c6, 0.46, 2.15);
    for (const [sz, dur, col] of [
      [1.25, 0.44, 0x3ef8c6],
      [0.78, 0.28, 0xffffff],
    ]) {
      const r = this.spawn(shape.ring, _p, col, dur, sz);
      r.hasNormal = true;
      r.normal.copy(normal);
    }
    const sparks = this.low ? 6 : 12;
    for (let i = 0; i < sparks; i++) {
      _v.randomDirection();
      if (_v.dot(normal) < 0) _v.reflect(normal);
      _v.addScaledVector(normal, 0.55).multiplyScalar(3.4 + Math.random() * 7.8);
      const f = this.spawn(shape.streak, _p, i % 3 === 0 ? 0xffffff : 0x3ef8c6, 0.22 + Math.random() * 0.28, 0.026);
      f.hasVel = true;
      f.velocity.copy(_v);
      f.gravity = 9.5;
    }
    if (this.tier > 0) {
      const smokeCount = this.tier === 1 ? 1 : 3;
      for (let i = 0; i < smokeCount; i++) {
        const s = this.spawn(shape.smoke, _p, 0x9ceee4, 0.92 + Math.random() * 0.35, 0.24 + Math.random() * 0.1);
        s.hasVel = true;
        _v.set((Math.random() - 0.5) * 1.4, 0.8 + Math.random() * 0.8, (Math.random() - 0.5) * 1.4);
        s.velocity.copy(normal).multiplyScalar(1.2 + Math.random() * 1.4).add(_v);
        s.gravity = -0.8;
        s.drag = 2.6;
        s.grow = 2.8;
        s.alpha = 0.48;
        s.spin = i * 2.1;
      }
    }
  }

  // Inward-imploding electromagnetic suction streaks & rail arcs while charging RG-7!
  railChargeTick(origin, forward, right, camUp, charge) {
    const ch = clamp(charge || 0, 0, 1);
    if (this.low || ch < 0.06) return;
    const count = ch > 0.72 ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = 0.24 + Math.random() * 0.22;
      _p.copy(origin)
        .addScaledVector(forward, -Math.random() * 0.22)
        .addScaledVector(right, Math.cos(ang) * dist)
        .addScaledVector(camUp, Math.sin(ang) * dist);
      const s = this.spawn(shape.streak, _p, ch > 0.85 ? 0xd9ff2e : 0x3ef8c6, 0.12, 0.012 + ch * 0.008);
      s.hasVel = true;
      s.velocity.subVectors(origin, _p).multiplyScalar(7.5);
      s.alpha = 0.65 + ch * 0.3;
    }
  }

  // Pressurized twin side-jets of cryo-vapor blasting horizontally out of RG-7 flared radiator cowls!
  railVentPurge(origin, forward, right, camUp, strength = 1) {
    if (this.low) return;
    const st = clamp(strength, 0.1, 1);
    for (const side of [-1, 1]) {
      _p.copy(origin)
        .addScaledVector(forward, -0.78)
        .addScaledVector(right, side * 0.08)
        .addScaledVector(camUp, 0.015);
      const jet = this.spawn(shape.smoke, _p, 0x9ef6ec, 0.56 + Math.random() * 0.25, 0.1 + st * 0.07);
      jet.hasVel = true;
      jet.velocity
        .copy(right)
        .multiplyScalar(side * (2.4 + st * 1.8))
        .addScaledVector(camUp, 0.6 + Math.random() * 0.5)
        .addScaledVector(forward, -0.45);
      jet.drag = 3.8;
      jet.grow = 2.9;
      jet.alpha = 0.52 * st;
      jet.spin = Math.random() * 6;
      if (st > 0.55) {
        const sp = this.spawn(shape.streak, _p, 0x3ef8c6, 0.12, 0.012);
        sp.hasVel = true;
        sp.velocity.copy(right).multiplyScalar(side * 4.5).addScaledVector(camUp, Math.random() * 1.4);
        sp.gravity = 4.5;
      }
    }
  }

  // Cataclysmic AAA sci-fi plasma frag detonation (zero heap allocations!).
  explosion(pos) {
    // 1) Scorched molten ground crater decal if near floor.
    if (pos.y < 1.2) {
      _p.set(pos.x, 0.032, pos.z);
      const m = this.spawn(shape.mark, _p, 0x0b1220, 8.5, 1.35);
      m.hasNormal = true;
      m.normal.copy(up);
    }
    // 2) HDR plasma core fireball + dual expanding shockwave rings!
    this.spawn(shape.glow, pos, 0xffffff, 0.22, 2.8);
    this.spawn(shape.glow, pos, 0x2ce8ff, 0.38, 3.8);
    const groundRing = this.spawn(shape.ring, pos, 0x38eeff, 0.44, 5.4);
    groundRing.hasNormal = true;
    groundRing.normal.copy(up);
    this.spawn(shape.ring, pos, 0xffb848, 0.34, 3.8);

    // 3) Radial shower of molten plasma sparks & shrapnel debris shards!
    const sparks = this.low ? 10 : 20;
    for (let i = 0; i < sparks; i++) {
      _v.randomDirection();
      _v.y = Math.abs(_v.y) * 0.85 + 0.22;
      _v.multiplyScalar(4.8 + Math.random() * 11.5);
      const f = this.spawn(
        i % 3 === 0 ? shape.shard : shape.streak,
        pos,
        i % 4 === 0 ? 0xffffff : i % 3 === 1 ? 0x38eeff : 0xffa634,
        0.34 + Math.random() * 0.46,
        0.034 + Math.random() * 0.052,
      );
      f.hasVel = true;
      f.velocity.copy(_v);
      f.gravity = 13.5;
      f.spin = i * 2.1;
    }

    // 4) Billowing plasma-smoke blast plume!
    const clouds = this.low ? 4 : 6;
    for (let i = 0; i < clouds; i++) {
      const ang = (i * Math.PI * 2) / clouds + Math.random() * 0.4;
      const spd = 2.2 + Math.random() * 4.5;
      _p.set(pos.x + Math.cos(ang) * 0.35, pos.y + 0.15, pos.z + Math.sin(ang) * 0.35);
      const s = this.spawn(
        shape.smoke,
        _p,
        i % 3 === 0 ? 0x7098bc : 0x384658,
        1.0 + Math.random() * 0.5,
        0.48 + Math.random() * 0.28,
      );
      s.hasVel = true;
      s.velocity.set(Math.cos(ang) * spd, 1.8 + Math.random() * 3.4, Math.sin(ang) * spd);
      s.gravity = -1.1;
      s.drag = 2.4;
      s.grow = 2.8;
      s.alpha = 0.62;
      s.spin = i * 1.7;
    }
  }

  meleeBurst(origin, forward, right, camUp, isKnife, attack = 0) {
    if (this.low) return;
    const col = isKnife ? 0x48f0ff : 0xc8e8ff;
    const count = isKnife ? 7 : 5;
    if (isKnife) {
      const m = ((attack % 3) + 3) % 3;
      if (m === 0) _dir.copy(right).multiplyScalar(-1).addScaledVector(camUp, -0.8);
      else if (m === 1) _dir.copy(right).addScaledVector(camUp, 0.85);
      else _dir.copy(forward).multiplyScalar(1.4);
    } else {
      const m = ((attack % 4) + 4) % 4;
      if (m === 2) _dir.copy(right).multiplyScalar(1.3);
      else if (m === 3) _dir.copy(camUp).multiplyScalar(1.4);
      else _dir.copy(forward).multiplyScalar(1.2);
    }
    _dir.normalize();
    for (let i = 0; i < count; i++) {
      const spread = (i / (count - 1) - 0.5) * 0.3;
      _p.copy(origin)
        .addScaledVector(_dir, spread)
        .addScaledVector(camUp, (Math.random() - 0.5) * 0.14);
      const f = this.spawn(
        shape.streak,
        _p,
        isKnife && i % 2 === 0 ? 0xa8f6ff : col,
        0.09 + Math.random() * 0.06,
        isKnife ? 0.01 : 0.007,
      );
      f.hasVel = true;
      f.velocity
        .copy(_dir)
        .multiplyScalar(2.4 + Math.random() * 2.2)
        .addScaledVector(forward, 1.1 + Math.random() * 1.4);
      f.gravity = 1.5;
      f.alpha = isKnife ? 0.68 : 0.48;
    }
  }

  laser(from, to, intensity = 1, showDot = true) {
    if (from.distanceToSquared(to) < 0.04) return;
    const b = this.spawn(shape.laser, from, 0xff1e3c, 0.001, 0.022 + 0.012 * intensity);
    b.hasTo = true;
    b.to.copy(to);
    b.beam = true;
    b.alpha = Math.min(1, 0.34 + 0.52 * intensity);
    if (showDot) {
      const dot = this.spawn(shape.glow, to, 0xff2846, 0.001, 0.14 + 0.08 * intensity);
      dot.alpha = Math.min(1, 0.45 + 0.55 * intensity);
    }
  }

  trail(from, to, blue, weapon, local) {
    const color = blue ? weaponColors[weapon] || ice : weapon === 'sniper' ? 0xff4672 : ember;
    const size = sizes[weapon] || 1.0;
    const sniper = weapon === 'sniper';
    const dmr = weapon === 'marksman';
    if (!local) this.spawn(shape.glow, from, color, 0.12, 0.56 * size);
    const distSq = from.distanceToSquared(to);
    if (distSq < 0.002) return;

    const bolt = this.spawn(
      shape.streak,
      from,
      color,
      sniper ? 0.38 : dmr ? 0.2 : 0.15,
      (sniper ? 0.042 : 0.028) * size,
    );
    bolt.hasTo = true;
    bolt.to.copy(to);
    bolt.local = !!local;

    if (!this.low) {
      const wake = this.spawn(
        shape.streak,
        from,
        sniper ? 0xe4ccff : 0xa0dcff,
        sniper ? 0.56 : 0.25,
        0.018 * size,
      );
      wake.hasTo = true;
      wake.to.copy(to);
      wake.local = !!local;
      wake.alpha = sniper ? 0.62 : 0.34;
    }

    const dist = Math.sqrt(distSq);
    if (sniper && dist > 2.2) {
      _dir.subVectors(to, from).normalize();
      const rings = this.low ? 3 : 5;
      for (let i = 1; i <= rings; i++) {
        const frac = i / (rings + 1);
        _p.lerpVectors(from, to, frac);
        const r = this.spawn(shape.ring, _p, blue ? violet : 0xff4668, 0.42 + i * 0.06, 0.56 + i * 0.12);
        r.hasNormal = true;
        r.normal.copy(_dir);
        if (!this.low) {
          const s = this.spawn(shape.smoke, _p, 0x9e92cc, 0.72, 0.18);
          s.hasVel = true;
          s.velocity.set((Math.random() - 0.5) * 0.8, 0.55, (Math.random() - 0.5) * 0.8);
          s.gravity = -0.35;
          s.drag = 2.0;
          s.grow = 2.4;
          s.alpha = 0.38;
          s.spin = i * 2.1;
        }
      }
    } else if (dmr && !this.low && dist > 3.0) {
      _dir.subVectors(to, from).normalize();
      _p.lerpVectors(from, to, 0.34);
      const r = this.spawn(shape.ring, _p, 0xffb848, 0.2, 0.3);
      r.hasNormal = true;
      r.normal.copy(_dir);
    }
  }

  impact(pos, normal, team, head = false) {
    const armor = !!team;
    const color = head ? gold : team === 'blue' ? ice : armor ? rose : 0xffad38;
    _p.copy(pos).addScaledVector(normal, 0.026);

    if (!armor) {
      const m = this.spawn(shape.mark, _p, 0x101828, 5.5, 0.165);
      m.hasNormal = true;
      m.normal.copy(normal);
    }

    this.spawn(shape.glow, _p, head ? 0xffe88c : color, head ? 0.24 : 0.18, head ? 0.92 : armor ? 0.64 : 0.56);
    const r1 = this.spawn(shape.ring, _p, color, head ? 0.32 : 0.24, head ? 0.74 : armor ? 0.5 : 0.44);
    if (!armor) {
      r1.hasNormal = true;
      r1.normal.copy(normal);
    }
    if (!this.low) {
      const r2 = this.spawn(shape.ring, _p, head ? 0xffffff : armor ? color : 0xffe4b0, 0.17, head ? 0.44 : 0.3);
      if (!armor) {
        r2.hasNormal = true;
        r2.normal.copy(normal);
      }
    }

    const count = (this.low ? 5 : 12) + (head ? 5 : armor ? 3 : 0);
    for (let i = 0; i < count; i++) {
      _v.randomDirection();
      if (_v.dot(normal) < 0) _v.reflect(normal);
      _v.addScaledVector(normal, 0.45).multiplyScalar(2.6 + Math.random() * 5.6);
      const f = this.spawn(
        i % 3 === 0 ? shape.shard : shape.streak,
        _p,
        i % 4 === 0 ? 0xfff6d8 : i % 3 ? color : armor ? color : 0x3b4d68,
        0.2 + Math.random() * 0.34,
        0.02 + Math.random() * 0.032,
      );
      f.hasVel = true;
      f.velocity.copy(_v);
      f.gravity = 12.2;
      f.spin = i * 2.4;
    }

    const puffs = this.low ? 1 : armor ? 2 : 3;
    _n.copy(_p).addScaledVector(normal, 0.05);
    for (let i = 0; i < puffs; i++) {
      const s = this.spawn(
        shape.smoke,
        _n,
        armor ? color : 0x8ea0b6,
        0.62 + Math.random() * 0.42,
        (armor ? 0.16 : 0.22) + Math.random() * 0.1,
      );
      s.hasVel = true;
      s.velocity
        .copy(normal)
        .multiplyScalar(0.95 + Math.random() * 1.6);
      s.velocity.x += (Math.random() - 0.5) * 1.35;
      s.velocity.y += 0.55 + Math.random() * 0.95;
      s.velocity.z += (Math.random() - 0.5) * 1.35;
      s.gravity = -0.75;
      s.drag = 3.1;
      s.grow = 2.5;
      s.alpha = armor ? 0.44 : 0.54;
      s.spin = i * 2.3;
    }
  }

  dissolve(model, actor, age, dt = 1 / 60) {
    const rig = model.userData;
    const scan = rig.scan.value;
    if (rig.hitOrigin && rig.hitTint) {
      if (rig.hitLife !== actor.life) {
        rig.hitLife = actor.life;
        rig.lastHitFx = actor.lastHit;
        rig.deathBurst = false;
        rig.hitOrigin.value.w = 1;
        rig.hitTint.value.w = 0;
      } else if (actor.lastHit !== rig.lastHitFx) {
        rig.lastHitFx = actor.lastHit;
        const hp = actor.hitPos;
        const px = hp ? hp.x : actor.pos.x;
        const py = hp ? hp.y : actor.pos.y + (actor.hitHead ? 1.62 : 1.15);
        const pz = hp ? hp.z : actor.pos.z;
        rig.hitOrigin.value.set(px, py, pz, 0);
        if (actor.hitHead) rig.hitTint.value.set(2.25, 1.6, 0.45, 1.0);
        else if (actor.team === 'blue') rig.hitTint.value.set(0.35, 1.85, 2.45, 0.92);
        else rig.hitTint.value.set(2.4, 0.62, 0.24, 0.95);
      } else if (rig.hitTint.value.w > 0) {
        const prog = Math.min(1, rig.hitOrigin.value.w + dt / 0.28);
        rig.hitOrigin.value.w = prog;
        rig.hitTint.value.w = prog >= 1 ? 0 : (1 - prog) ** 1.55;
      }
    }

    if (actor.health) {
      scan.w = 100;
      rig.sweep = 0;
      rig.deathBurst = false;
      return;
    }

    const blue = actor.team === 'blue';
    const color = blue ? ice : rose;
    if (!rig.deathBurst) {
      rig.deathBurst = true;
      if (actor.hitPos) _p.copy(actor.hitPos);
      else _p.copy(actor.pos).addScaledVector(up, actor.hitHead ? 1.55 : 1.1);
      this.spawn(shape.ring, _p, actor.hitHead ? gold : color, 0.34, 0.92);
      this.spawn(shape.glow, _p, actor.hitHead ? 0xfff0aa : color, 0.24, 1.05);
      const shards = this.low ? 6 : 18;
      for (let i = 0; i < shards; i++) {
        _v.randomDirection().multiplyScalar(2.4 + Math.random() * 4.2);
        _v.y = Math.abs(_v.y) + 0.8;
        const f = this.spawn(
          i % 2 ? shape.shard : shape.streak,
          _p,
          i % 4 === 0 ? 0xffffff : actor.hitHead && i % 3 === 0 ? gold : color,
          0.28 + Math.random() * 0.28,
          0.022 + Math.random() * 0.032,
        );
        f.hasVel = true;
        f.velocity.copy(_v);
        f.gravity = 9.5;
        f.spin = i * 1.9;
      }
    }

    const t = clamp((age - 0.17) / (FADE_TIME - 0.17), 0, 1);
    rig.sweep ??= 0;
    const height = actor.pos.y + 2.26 * (1 - t) - 0.22;
    scan.w = height;
    if (!t) return;
    if (!rig.sweep) {
      _p.copy(actor.pos).addScaledVector(up, 0.035);
      const r = this.spawn(shape.ring, _p, color, 0.65, 1.05);
      r.hasNormal = true;
      r.normal.copy(up);
      _p.copy(actor.pos).addScaledVector(up, 0.9);
      this.spawn(shape.glow, _p, color, 0.35, 1.15);
    }
    const count = Math.ceil(t * (this.low ? 18 : 48));
    while (rig.sweep < count) {
      const i = rig.sweep++;
      const angle = i * 2.4;
      const vx = Math.cos(angle),
        vy = 0.7 + Math.random() * 2,
        vz = Math.sin(angle);
      _p.set(vx * 0.19, Math.max(0.06, height - actor.pos.y), vz * 0.19).add(actor.pos);
      const f = this.spawn(
        i % 5 ? shape.shard : shape.streak,
        _p,
        i % 4 ? color : 0xfff7eb,
        0.34 + 0.36 * Math.random(),
        0.024 + Math.random() * 0.038,
      );
      f.hasVel = true;
      const sc = 0.45 + Math.random() * 0.78;
      f.velocity.set(vx * sc, vy * sc, vz * sc);
      f.gravity = 2.2;
      f.spin = angle;
      if (i % 5 === 0) this.spawn(shape.glow, _p, color, 0.19, 0.36);
    }
  }

  quad(p, u, v, f, opacity) {
    const a = this.stream.array;
    const r = f.r,
      g = f.g,
      b = f.b;
    for (let i = 0; i < 4; i++) {
      const x = i === 0 || i === 3 ? -1 : 1,
        y = i < 2 ? -1 : 1;
      let k = this.cursor;
      a[k++] = p.x + u.x * x + v.x * y;
      a[k++] = p.y + u.y * x + v.y * y;
      a[k++] = p.z + u.z * x + v.z * y;
      a[k++] = x;
      a[k++] = y;
      a[k++] = r;
      a[k++] = g;
      a[k++] = b;
      a[k++] = opacity;
      a[k++] = f.kind;
      this.cursor = k;
    }
  }

  quadBeam(p0, p1, w0, w1, side, f, opacity) {
    const a = this.stream.array;
    const r = f.r,
      g = f.g,
      b = f.b;
    const hw0 = Math.max(0.0001, w0);
    const hw1 = Math.max(0.0001, w1);
    let k = this.cursor;
    // i = 0: p0 - side * hw0, uv = (-1, -hw0)
    a[k++] = p0.x - side.x * hw0;
    a[k++] = p0.y - side.y * hw0;
    a[k++] = p0.z - side.z * hw0;
    a[k++] = -1;
    a[k++] = -hw0;
    a[k++] = r;
    a[k++] = g;
    a[k++] = b;
    a[k++] = opacity;
    a[k++] = f.kind;
    // i = 1: p1 - side * hw1, uv = (+1, -hw1)
    a[k++] = p1.x - side.x * hw1;
    a[k++] = p1.y - side.y * hw1;
    a[k++] = p1.z - side.z * hw1;
    a[k++] = 1;
    a[k++] = -hw1;
    a[k++] = r;
    a[k++] = g;
    a[k++] = b;
    a[k++] = opacity;
    a[k++] = f.kind;
    // i = 2: p1 + side * hw1, uv = (+1, +hw1)
    a[k++] = p1.x + side.x * hw1;
    a[k++] = p1.y + side.y * hw1;
    a[k++] = p1.z + side.z * hw1;
    a[k++] = 1;
    a[k++] = hw1;
    a[k++] = r;
    a[k++] = g;
    a[k++] = b;
    a[k++] = opacity;
    a[k++] = f.kind;
    // i = 3: p0 + side * hw0, uv = (-1, +hw0)
    a[k++] = p0.x + side.x * hw0;
    a[k++] = p0.y + side.y * hw0;
    a[k++] = p0.z + side.z * hw0;
    a[k++] = -1;
    a[k++] = hw0;
    a[k++] = r;
    a[k++] = g;
    a[k++] = b;
    a[k++] = opacity;
    a[k++] = f.kind;
    this.cursor = k;
  }

  draw(camera, dt) {
    if (this.live.length === 0) {
      if (this.mesh.visible) {
        this.mesh.visible = false;
        this.mesh.geometry.setDrawRange(0, 0);
      }
      return;
    }
    this.cursor = 0;
    xAxis.set(1, 0, 0).applyQuaternion(camera.quaternion);
    yAxis.set(0, 1, 0).applyQuaternion(camera.quaternion);
    zAxis.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const camX = camera.position.x,
      camY = camera.position.y,
      camZ = camera.position.z;
    let keep = 0;
    let emitted = 0;
    for (let i = 0; i < this.live.length; i++) {
      const f = this.live[i];
      const t = f.age / f.duration;
      if (t >= 1) {
        if (f.kind === shape.smoke) this.smokeCount = Math.max(0, this.smokeCount - 1);
        this.free.push(f);
        continue;
      }
      this.live[keep++] = f;
      const size = f.size;
      let fade = (1 - t) * f.alpha;
      center.copy(f.pos);
      if (f.beam) {
        _a.copy(f.pos);
        _b.copy(f.to);
        const nearCut = f.local ? 0.14 : 0.08;
        const d0 =
          (_a.x - camera.position.x) * zAxis.x +
          (_a.y - camera.position.y) * zAxis.y +
          (_a.z - camera.position.z) * zAxis.z;
        const d1 =
          (_b.x - camera.position.x) * zAxis.x +
          (_b.y - camera.position.y) * zAxis.y +
          (_b.z - camera.position.z) * zAxis.z;
        if (d0 < nearCut && d1 < nearCut) {
          f.age += dt;
          continue;
        }
        if (d0 < nearCut) _a.lerp(_b, (nearCut - d0) / (d1 - d0));
        else if (d1 < nearCut) _b.lerp(_a, (nearCut - d1) / (d0 - d1));
        _seg.subVectors(_b, _a);
        if (_seg.lengthSq() < 1e-6) {
          f.age += dt;
          continue;
        }
        _seg.normalize();
        view.subVectors(camera.position, _a);
        across.crossVectors(view, _seg);
        const perp = across.length();
        if (perp > 1e-4) across.multiplyScalar(1 / perp);
        else across.copy(xAxis);
        const dist0 = camera.position.distanceTo(_a);
        const dist1 = camera.position.distanceTo(_b);
        const scaleK = 0.14;
        const maxScale = 2.2;
        const maxAngular = f.local ? 0.065 : 0.018;
        const w0 = Math.min(size * clamp(dist0 * scaleK, 0.005, maxScale), dist0 * maxAngular);
        const w1 = Math.min(size * clamp(dist1 * scaleK, 0.005, maxScale), dist1 * maxAngular);
        fade = f.duration > 0.02 ? (1 - t * t) * f.alpha : f.alpha;
        this.quadBeam(_a, _b, w0, w1, across, f, fade);
        emitted++;
        f.age += dt;
        continue;
      } else if (f.hasTo) {
        const front = Math.min(1, 0.5 + t * 2.55);
        const tail = Math.min(0.999, t ** 1.38);
        _a.lerpVectors(f.pos, f.to, tail);
        _b.lerpVectors(f.pos, f.to, front);
        const nearCut = f.local ? 0.14 : 0.38;
        const d0 =
          (_a.x - camera.position.x) * zAxis.x +
          (_a.y - camera.position.y) * zAxis.y +
          (_a.z - camera.position.z) * zAxis.z;
        const d1 =
          (_b.x - camera.position.x) * zAxis.x +
          (_b.y - camera.position.y) * zAxis.y +
          (_b.z - camera.position.z) * zAxis.z;
        if (d0 < nearCut && d1 < nearCut) {
          f.age += dt;
          continue;
        }
        if (d0 < nearCut) _a.lerp(_b, (nearCut - d0) / (d1 - d0));
        else if (d1 < nearCut) _b.lerp(_a, (nearCut - d1) / (d0 - d1));
        if (_a.distanceToSquared(_b) < 1e-7) {
          f.age += dt;
          continue;
        }
        center.copy(_a).lerp(_b, 0.5);
        along.subVectors(_b, _a).multiplyScalar(0.5);
        view.subVectors(camera.position, center);
        across.crossVectors(view, along);
        const crossLen = across.length();
        if (crossLen > 1e-5) across.multiplyScalar(1 / crossLen);
        else across.copy(xAxis);
        const minDist = Math.min(camera.position.distanceTo(_a), camera.position.distanceTo(_b));
        const w = Math.min(size * clamp(minDist * 0.22, 0.08, 3.8), minDist * 0.045);
        across.multiplyScalar(w);
        fade *= 0.94;
      } else if (f.hasVel) {
        const age = f.age + 0.012;
        if (f.drag) {
          const damp = (1 - Math.exp(-f.drag * age)) / f.drag;
          center.addScaledVector(f.velocity, damp);
          center.y -= 0.5 * f.gravity * age * age;
        } else {
          center.addScaledVector(f.velocity, age);
          center.y -= 0.5 * f.gravity * age * age;
        }
        const dx = center.x - camX,
          dy = center.y - camY,
          dz = center.z - camZ;
        const depth = dx * zAxis.x + dy * zAxis.y + dz * zAxis.z;
        if (depth < (f.kind === shape.smoke ? 0.22 : 0.15)) {
          f.age += dt;
          continue;
        }
        const rx = dx * xAxis.x + dy * xAxis.y + dz * xAxis.z;
        const ry = dx * yAxis.x + dy * yAxis.y + dz * yAxis.z;
        const cullPad = size * 3.5;
        if (Math.abs(rx) > depth * 1.75 + cullPad || Math.abs(ry) > depth * 1.15 + cullPad) {
          f.age += dt;
          continue;
        }
        if (f.kind === shape.smoke) {
          const dist = Math.hypot(dx, dy, dz);
          const r = Math.min(size * (1 + (f.grow || 2.2) * Math.sqrt(t)), dist * 0.145);
          const a = f.spin + age * 1.1;
          const ca = Math.cos(a) * r,
            sa = Math.sin(a) * r;
          along.copy(xAxis).multiplyScalar(ca).addScaledVector(yAxis, sa);
          across.copy(yAxis).multiplyScalar(ca).addScaledVector(xAxis, -sa);
          fade =
            Math.sin(Math.min(1, t * 4.5) * Math.PI * 0.5) *
            (1 - t) *
            (1 - t) *
            f.alpha *
            clamp((dist - 0.35) / 0.55, 0, 1);
          if (fade < 0.005) {
            f.age += dt;
            continue;
          }
        } else if (f.kind === shape.streak) {
          const r = size * (1 - t * t);
          along.copy(f.velocity);
          along.y -= age * f.gravity;
          along.multiplyScalar(0.036 * (1 - t));
          across.crossVectors(view.subVectors(camera.position, center), along);
          const cl = across.length();
          if (cl > 1e-5) across.multiplyScalar(r / cl);
          else across.copy(xAxis).multiplyScalar(r);
        } else if (f.kind === shape.casing) {
          const r = size;
          const a = f.spin + age * 22;
          const ca = Math.cos(a),
            sa = Math.sin(a);
          along.copy(xAxis).multiplyScalar(ca * r * 1.55).addScaledVector(yAxis, sa * r * 1.55);
          across.copy(yAxis).multiplyScalar(ca * r * 0.75).addScaledVector(xAxis, -sa * r * 0.75);
          fade = Math.min(1, (1 - t) * 2.2);
        } else {
          const r = size * (1 - t * t);
          const a = f.spin + age * 8;
          const ca = Math.cos(a),
            sa = Math.sin(a);
          along.copy(xAxis).multiplyScalar(ca * r).addScaledVector(yAxis, sa * r);
          across.copy(yAxis).multiplyScalar(ca * r * 0.72).addScaledVector(xAxis, -sa * r * 0.72);
        }
      } else {
        const dx = center.x - camX,
          dy = center.y - camY,
          dz = center.z - camZ;
        const depth = dx * zAxis.x + dy * zAxis.y + dz * zAxis.z;
        if (depth < (f.kind === shape.mark ? -0.5 : 0.22)) {
          f.age += dt;
          continue;
        }
        if (f.kind !== shape.mark) {
          const rx = dx * xAxis.x + dy * xAxis.y + dz * xAxis.z;
          const ry = dx * yAxis.x + dy * yAxis.y + dz * yAxis.z;
          if (Math.abs(rx) > depth * 1.75 + size || Math.abs(ry) > depth * 1.15 + size) {
            f.age += dt;
            continue;
          }
        }
        let r = size;
        if (f.kind === shape.mark) {
          fade = Math.min(0.96, (1 - t) * 2.6);
        } else {
          const dist = Math.hypot(dx, dy, dz);
          if (f.kind === shape.ring) r = Math.min(r * (1 - 0.84 * fade * fade), dist * 0.4);
          if (f.kind === shape.glow) {
            r = Math.min(r * (1 - 0.38 * t), dist * 0.26);
            fade *= clamp((dist - 0.25) / 0.35, 0, 1);
          }
          if (f.kind === shape.smoke) {
            r = Math.min(r, dist * 0.145);
            fade *= clamp((dist - 0.35) / 0.55, 0, 1);
          }
        }
        if (fade < 0.005) {
          f.age += dt;
          continue;
        }
        if (f.hasNormal) {
          if (f.kind === shape.mark) {
            if (!f.hasBasis) {
              along.crossVectors(f.normal, Math.abs(f.normal.y) > 0.95 ? xAxis : up).normalize();
              across.crossVectors(f.normal, along);
              f.ax = along.x;
              f.ay = along.y;
              f.az = along.z;
              f.bx = across.x;
              f.by = across.y;
              f.bz = across.z;
              f.hasBasis = true;
            }
            along.set(f.ax * r, f.ay * r, f.az * r);
            across.set(f.bx * r, f.by * r, f.bz * r);
          } else {
            along
              .crossVectors(f.normal, Math.abs(f.normal.y) > 0.95 ? xAxis : up)
              .normalize()
              .multiplyScalar(r);
            across.crossVectors(f.normal, along);
          }
        } else {
          along.copy(xAxis).multiplyScalar(r);
          across.copy(yAxis).multiplyScalar(r);
        }
      }
      this.quad(center, along, across, f, fade);
      emitted++;
      f.age += dt;
    }
    this.live.length = keep;
    if (emitted > 0) {
      if (this.stream.clearUpdateRanges) {
        this.stream.clearUpdateRanges();
        this.stream.addUpdateRange(0, this.cursor);
      }
      this.stream.needsUpdate = true;
    }
    this.mesh.geometry.setDrawRange(0, emitted * 6);
    this.mesh.visible = emitted > 0;
  }
}
