import * as T from 'three';

// Per-arena AAA sci-fi color grading & HDR bloom profiles (applied in perceptual sRGB display space
// AFTER ACES Filmic tone mapping — preserves rich dark detail with zero black crush!).
export const GRADES = {
  grid: {
    // High-tech Orbital Aerospace Lab (Mirror's Edge / Halo Forerunner):
    // bright arctic-cobalt shadows + clean luminous ivory-white sunlight + sharp cyan neon bloom.
    exposure: 1.14,
    contrast: 1.05,
    shadowLift: 0.028,
    saturation: 1.06,
    vibrance: 0.1,
    shadowTint: [-0.012, 0.005, 0.024],
    highlightTint: [0.016, 0.008, -0.006],
    bloomThreshold: 1.12,
    bloomStrength: 0.34,
    vignette: 0.1,
    chroma: 0,
  },
  relay: {
    // Refined Quantum Twilight Reactor: lifted cool-slate twilight concrete, tasteful soft reactor bloom,
    // and restrained twilight split-toning without dark crush.
    exposure: 1.16,
    contrast: 1.04,
    shadowLift: 0.032,
    saturation: 1.02,
    vibrance: 0.06,
    shadowTint: [-0.004, 0.0, 0.012],
    highlightTint: [0.006, 0.005, 0.008],
    bloomThreshold: 1.16,
    bloomStrength: 0.27,
    vignette: 0.1,
    chroma: 0,
  },
  foundry: {
    // Orbital Industrial Forge (Titanfall / Blade Runner Teal & Orange):
    // lifted cool petrol-teal shadows contrasting against blazing golden-amber forge lights & sunset.
    exposure: 1.17,
    contrast: 1.05,
    shadowLift: 0.028,
    saturation: 1.05,
    vibrance: 0.1,
    shadowTint: [-0.018, 0.008, 0.02],
    highlightTint: [0.026, 0.009, -0.014],
    bloomThreshold: 1.06,
    bloomStrength: 0.38,
    vignette: 0.12,
    chroma: 0,
  },
  citadel: {
    // Cryo-Obsidian Orbital Telemetry Spire: luminous glacial sapphire shadows + crisp golden-white arctic light.
    exposure: 1.15,
    contrast: 1.05,
    shadowLift: 0.028,
    saturation: 1.06,
    vibrance: 0.1,
    shadowTint: [-0.014, 0.006, 0.024],
    highlightTint: [0.018, 0.012, -0.004],
    bloomThreshold: 1.1,
    bloomStrength: 0.35,
    vignette: 0.11,
    chroma: 0,
  },
};

const FULLSCREEN_VERT = `
varying highp vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Firefly-safe Karis-weighted HDR bright-pass prefilter with soft threshold knee.
const PREFILTER_FRAG = `
precision mediump float;
uniform sampler2D tDiffuse;
uniform highp vec2 uTexel;
uniform highp vec2 uUvScale;
uniform highp vec2 uUvMax;
uniform float uThreshold;
varying highp vec2 vUv;

vec3 softClamp(vec3 c) {
  float m = max(max(c.r, c.g), c.b);
  return c / (1.0 + max(0.0, m - 4.0) * 0.25);
}
float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}
vec3 thresholdColor(vec3 c) {
  c = softClamp(c);
  float br = max(max(c.r, c.g), c.b);
  float knee = uThreshold * 0.45 + 1e-4;
  float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / (4.0 * knee);
  float contrib = max(soft, br - uThreshold) / max(br, 1e-4);
  return c * max(0.0, contrib);
}
void main() {
  vec2 base = vUv * uUvScale;
  vec2 d = uTexel * 0.75;
  vec3 c0 = thresholdColor(texture2D(tDiffuse, clamp(base + vec2(-d.x, -d.y), vec2(0.0), uUvMax)).rgb);
  vec3 c1 = thresholdColor(texture2D(tDiffuse, clamp(base + vec2( d.x, -d.y), vec2(0.0), uUvMax)).rgb);
  vec3 c2 = thresholdColor(texture2D(tDiffuse, clamp(base + vec2(-d.x,  d.y), vec2(0.0), uUvMax)).rgb);
  vec3 c3 = thresholdColor(texture2D(tDiffuse, clamp(base + vec2( d.x,  d.y), vec2(0.0), uUvMax)).rgb);
  float w0 = 1.0 / (1.0 + luma(c0));
  float w1 = 1.0 / (1.0 + luma(c1));
  float w2 = 1.0 / (1.0 + luma(c2));
  float w3 = 1.0 / (1.0 + luma(c3));
  vec3 sum = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3) / max(w0 + w1 + w2 + w3, 1e-4);
  gl_FragColor = vec4(sum, 1.0);
}
`;

// Progressive Dual-Kawase tent downsample with subtle sci-fi horizontal anamorphic spread.
const DOWNSAMPLE_FRAG = `
precision mediump float;
uniform sampler2D tDiffuse;
uniform highp vec2 uTexel;
varying highp vec2 vUv;
void main() {
  vec2 dx = vec2(uTexel.x * 1.45, 0.0);
  vec2 dy = vec2(0.0, uTexel.y * 1.05);
  vec3 c = texture2D(tDiffuse, vUv).rgb * 0.28;
  c += texture2D(tDiffuse, vUv + dx + dy).rgb * 0.12;
  c += texture2D(tDiffuse, vUv - dx + dy).rgb * 0.12;
  c += texture2D(tDiffuse, vUv + dx - dy).rgb * 0.12;
  c += texture2D(tDiffuse, vUv - dx - dy).rgb * 0.12;
  c += texture2D(tDiffuse, vUv + dx * 1.6).rgb * 0.07;
  c += texture2D(tDiffuse, vUv - dx * 1.6).rgb * 0.07;
  c += texture2D(tDiffuse, vUv + dy * 1.3).rgb * 0.05;
  c += texture2D(tDiffuse, vUv - dy * 1.3).rgb * 0.05;
  gl_FragColor = vec4(c, 1.0);
}
`;

// Silky 9-tap tent upsample combining lower bloom mip with higher mip.
const UPSAMPLE_FRAG = `
precision mediump float;
uniform sampler2D tLow;
uniform sampler2D tHigh;
uniform highp vec2 uTexel;
uniform float uWeight;
varying highp vec2 vUv;
void main() {
  vec2 d = uTexel * vec2(1.42, 1.12);
  vec3 blur = texture2D(tLow, vUv).rgb * 4.0;
  blur += (texture2D(tLow, vUv + vec2(d.x, 0.0)).rgb + texture2D(tLow, vUv - vec2(d.x, 0.0)).rgb) * 2.0;
  blur += (texture2D(tLow, vUv + vec2(0.0, d.y)).rgb + texture2D(tLow, vUv - vec2(0.0, d.y)).rgb) * 2.0;
  blur += texture2D(tLow, vUv + vec2( d.x,  d.y)).rgb;
  blur += texture2D(tLow, vUv + vec2(-d.x,  d.y)).rgb;
  blur += texture2D(tLow, vUv + vec2( d.x, -d.y)).rgb;
  blur += texture2D(tLow, vUv + vec2(-d.x, -d.y)).rgb;
  blur /= 16.0;
  vec3 base = texture2D(tHigh, vUv).rgb;
  gl_FragColor = vec4(base + blur * uWeight, 1.0);
}
`;

// Single-pass AAA sci-fi composite: optional inline FXAA (zero extra pass on Android) ->
// HDR Bloom -> ACES Filmic -> sRGB Display-Space Color Grade
// (Shadow Toe Lift, Split-Tone Shadows/Highlights, Filmic Contrast, Vibrance, Optical Vignette & IGN Dither).
const COMPOSITE_FRAG = `
precision mediump float;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform highp vec2 uUvScale;
uniform highp vec2 uUvMax;
uniform highp vec2 uInvRes;
uniform float uFxaa;
uniform float uExposure;
uniform float uContrast;
uniform float uShadowLift;
uniform float uSaturation;
uniform float uVibrance;
uniform float uBloomStrength;
uniform float uVignette;
uniform float uChroma;
uniform float uShotPulse;
uniform float uTime;
uniform float uLowPulse;
uniform float uSpeedLines;
uniform vec2 uShockCenter;
uniform float uShockRadius;
uniform float uShockStrength;
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
varying highp vec2 vUv;

float fxaaLuma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

// Fast 5-tap sub-pixel edge-aware FXAA lite (runs inline with zero extra FBO pass).
vec3 sampleSceneAA(highp vec2 uv) {
  highp vec2 cUv = clamp(uv * uUvScale, vec2(0.0), uUvMax);
  vec3 cM = texture2D(tScene, cUv).rgb;
  if (uFxaa < 0.5) return cM;
  highp vec2 px = uInvRes * uUvScale;
  vec3 cN = texture2D(tScene, clamp(cUv + vec2(0.0, -px.y), vec2(0.0), uUvMax)).rgb;
  vec3 cS = texture2D(tScene, clamp(cUv + vec2(0.0,  px.y), vec2(0.0), uUvMax)).rgb;
  vec3 cW = texture2D(tScene, clamp(cUv + vec2(-px.x, 0.0), vec2(0.0), uUvMax)).rgb;
  vec3 cE = texture2D(tScene, clamp(cUv + vec2( px.x, 0.0), vec2(0.0), uUvMax)).rgb;
  float lM = fxaaLuma(cM);
  float lN = fxaaLuma(cN);
  float lS = fxaaLuma(cS);
  float lW = fxaaLuma(cW);
  float lE = fxaaLuma(cE);
  float lMin = min(lM, min(min(lN, lS), min(lW, lE)));
  float lMax = max(lM, max(max(lN, lS), max(lW, lE)));
  float range = lMax - lMin;
  if (range < max(0.04, lMax * 0.125)) return cM;
  vec2 dir = vec2(abs(lW + lE - 2.0 * lM), abs(lN + lS - 2.0 * lM));
  bool horz = dir.y >= dir.x;
  vec3 blend = horz ? (cN + cS) * 0.5 : (cW + cE) * 0.5;
  float k = clamp(range / max(lMax, 0.08), 0.0, 0.72) * 0.55;
  return mix(cM, blend, k);
}

// Calibrated ACES Filmic fit (Stephen Hill / Three.js RRT+ODT).
vec3 acesFilmic(vec3 x) {
  const mat3 m1 = mat3(
    0.59719, 0.07600, 0.02840,
    0.35458, 0.90834, 0.13383,
    0.04823, 0.01566, 0.83777
  );
  const mat3 m2 = mat3(
     1.60475, -0.10208, -0.00327,
    -0.53108,  1.10813, -0.07276,
    -0.07367, -0.00605,  1.07602
  );
  vec3 v = m1 * x;
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(m2 * (a / b), 0.0, 1.0);
}

vec3 linearToSRGB(vec3 c) {
  vec3 s1 = sqrt(max(c, 0.0));
  vec3 s2 = sqrt(s1);
  vec3 hi = 1.055 * (s1 * mix(vec3(1.0), s2, 0.167)) - 0.055;
  vec3 lo = c * 12.92;
  return mix(hi, lo, step(c, vec3(0.0031308)));
}

void main() {
  vec2 centered = vUv - 0.5;
  float r2 = dot(centered, centered);

  // Precomputed on CPU once per frame (zero per-pixel exp/pow heartbeat cost!).
  float lowPulse = uLowPulse;
  vec2 uvBase = vUv;
  // Dormant-fast-path optical refractive shockwave ring (NaN-safe, zero extra render pass!).
  if (uShockStrength > 0.001) {
    vec2 sd = uvBase - uShockCenter;
    float sDist = max(0.0001, length(sd * vec2(1.45, 1.0)));
    float ringBand = exp(-pow((sDist - uShockRadius) * 16.0, 2.0));
    uvBase -= (sd / max(0.0001, length(sd))) * ringBand * uShockStrength * 0.028;
  }
  vec2 punchUv = uvBase - (uvBase - 0.5) * (uShotPulse * 0.012);
  float caAmt = uChroma + uShotPulse * 0.0028 + lowPulse * 0.0022;
  vec3 hdr;
  if (caAmt > 0.0001) {
    vec2 shift = centered * (r2 * caAmt * 4.0);
    if (uFxaa > 0.5) {
      vec3 aaBase = sampleSceneAA(punchUv);
      hdr.r = texture2D(tScene, clamp((punchUv + shift) * uUvScale, vec2(0.0), uUvMax)).r;
      hdr.g = aaBase.g;
      hdr.b = texture2D(tScene, clamp((punchUv - shift) * uUvScale, vec2(0.0), uUvMax)).b;
      hdr = mix(aaBase, hdr, 0.72);
    } else {
      hdr.r = texture2D(tScene, clamp((punchUv + shift) * uUvScale, vec2(0.0), uUvMax)).r;
      hdr.g = texture2D(tScene, clamp(punchUv * uUvScale, vec2(0.0), uUvMax)).g;
      hdr.b = texture2D(tScene, clamp((punchUv - shift) * uUvScale, vec2(0.0), uUvMax)).b;
    }
  } else {
    hdr = sampleSceneAA(punchUv);
  }

  // Add multi-mip HDR sci-fi bloom + subtle brief blast halation boost on shot impulse.
  vec3 bloom = texture2D(tBloom, vUv).rgb;
  hdr = max(hdr + bloom * (uBloomStrength + uShotPulse * 0.14), 0.0) * (uExposure + uShotPulse * 0.04);

  // ACES Filmic tone mapping -> perceptual sRGB display space (mid-grey is now properly 0.50!).
  vec3 col = linearToSRGB(acesFilmic(hdr));

  // Gentle shadow toe lift keeps dark steel, gun receivers & shadowed armor legible and dimensional (never pitch black!).
  col = col * (1.0 - uShadowLift) + uShadowLift;

  // Perceptual display-space split-toning (cool shadows + subtle arena-themed highlights, zero per-pixel pow!).
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float shRaw = 1.0 - smoothstep(0.0, 0.62, lum);
  float shMask = shRaw * (0.68 + 0.32 * shRaw);
  float hiMask = smoothstep(0.45, 0.96, lum);
  col = clamp(col + uShadowTint * shMask + uHighlightTint * hiMask, 0.0, 1.0);

  // Smooth filmic contrast centered around perceptual mid-grey (0.50) — crisp depth without crushing darks.
  col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);

  // Perceptual vibrance + saturation (enriches midtones cleanly without over-saturating primary reds/blues/oranges).
  float postLum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float maxC = max(max(col.r, col.g), col.b);
  float minC = min(min(col.r, col.g), col.b);
  float curSat = maxC - minC;
  float satBoost = uSaturation + uVibrance * (1.0 - curSat);
  col = clamp(mix(vec3(postLum), col, satBoost), 0.0, 1.0);

  // Subtle sci-fi optical vignette framing corners while keeping combat sightlines bright.
  float vig = 1.0 - smoothstep(0.26, 0.96, r2 * 2.05) * uVignette;
  col *= vig;

  // Low-HP crimson heartbeat peripheral vignette (strictly outer rim so center aim stays 100% clear!).
  if (lowPulse > 0.005) {
    float edgeMask = smoothstep(0.24, 0.78, r2 * 1.95) * lowPulse;
    float edgeLum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(col, vec3(edgeLum), edgeMask * 0.34);
    col = mix(col, vec3(0.68, 0.04, 0.09), edgeMask * 0.44);
  }

  // Sleek peripheral radial sprint / slide / boost speed-lines exclusively along the outer screen rim!
  if (uSpeedLines > 0.01) {
    vec2 sc = centered * vec2(1.45, 1.0);
    float rad = length(sc);
    vec2 dir = sc / max(rad, 0.0001);
    float a1 = sin(dir.x * 18.0 + dir.y * 22.0);
    float a2 = cos(dir.x * 28.0 - dir.y * 24.0 + uTime * 3.5);
    float r1a = a1 * a1; r1a *= r1a; r1a *= r1a;
    float r2a = a2 * a2; r2a *= r2a; r2a *= r2a;
    float streakAnim = 0.58 + 0.42 * sin(rad * 16.0 - uTime * 26.0);
    float rimMask = smoothstep(0.42, 0.88, rad) * (r1a * 0.65 + r2a * 0.55) * streakAnim * uSpeedLines;
    col = clamp(col + vec3(0.55, 0.86, 1.0) * rimMask * 0.24, 0.0, 1.0);
  }

  // Interleaved Gradient Noise micro-dither eliminates 8-bit sky/fog gradient banding cleanly.
  highp float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  col = clamp(col + (ign - 0.5) / 255.0, 0.0, 1.0);

  gl_FragColor = vec4(col, 1.0);
}
`;

export class PostFX {
  constructor(gl, initialMode = 'high', perf = null) {
    this.gl = gl;
    this.fboSamples = perf?.fboSamples ?? (perf ? (perf.useFboMsaa ? 2 : 0) : 2);
    this.useMsaa = this.fboSamples > 0;
    // Verify HalfFloat render targets are supported (standard in WebGL 2 Safari & Chrome).
    this.supported =
      gl.capabilities.isWebGL2 &&
      (gl.extensions.has('EXT_color_buffer_half_float') || gl.extensions.has('EXT_color_buffer_float'));
    this.mode = initialMode;
    this.renderScale = 1;
    this.enabled = this.supported && initialMode !== 'off';
    this.lastPassCount = 0;
    if (!this.supported) return;

    this.scene = new T.Scene();
    this.camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const tri = new T.BufferGeometry();
    tri.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    tri.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new T.Mesh(tri, null);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);

    const makeMat = (fragmentShader, uniforms) =>
      new T.ShaderMaterial({
        vertexShader: FULLSCREEN_VERT,
        fragmentShader,
        uniforms,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });

    this.prefilterMat = makeMat(PREFILTER_FRAG, {
      tDiffuse: { value: null },
      uTexel: { value: new T.Vector2() },
      uUvScale: { value: new T.Vector2(1, 1) },
      uUvMax: { value: new T.Vector2(1, 1) },
      uThreshold: { value: 1.08 },
    });
    this.downMat = makeMat(DOWNSAMPLE_FRAG, {
      tDiffuse: { value: null },
      uTexel: { value: new T.Vector2() },
    });
    this.upMat = makeMat(UPSAMPLE_FRAG, {
      tLow: { value: null },
      tHigh: { value: null },
      uTexel: { value: new T.Vector2() },
      uWeight: { value: 0.72 },
    });
    this.compMat = makeMat(COMPOSITE_FRAG, {
      tScene: { value: null },
      tBloom: { value: null },
      uUvScale: { value: new T.Vector2(1, 1) },
      uUvMax: { value: new T.Vector2(1, 1) },
      uInvRes: { value: new T.Vector2(1 / 1280, 1 / 720) },
      uFxaa: { value: this.useMsaa ? 0 : 1 },
      uExposure: { value: 1.04 },
      uContrast: { value: 1.06 },
      uShadowLift: { value: 0.014 },
      uSaturation: { value: 1.06 },
      uVibrance: { value: 0.1 },
      uBloomStrength: { value: 0.36 },
      uVignette: { value: 0.16 },
      uChroma: { value: 0.00055 },
      uShotPulse: { value: 0 },
      uTime: { value: 0 },
      uLowPulse: { value: 0 },
      uSpeedLines: { value: 0 },
      uShockCenter: { value: new T.Vector2(0.5, 0.5) },
      uShockRadius: { value: 0 },
      uShockStrength: { value: 0 },
      uShadowTint: { value: new T.Vector3(-0.014, 0.004, 0.028) },
      uHighlightTint: { value: new T.Vector3(0.016, 0.008, -0.008) },
    });

    this.size = new T.Vector2();
    this.sceneRT = null;
    this.downRTs = [];
    this.upRTs = [];
    this.builtMode = null;
    this.curSw = 0;
    this.curSh = 0;
    this.activeGrade = 'grid';
    this.setGrade('grid');
    if (this.enabled) this.ensureTargets();
  }

  setMode(mode = 'high') {
    if (!this.supported) return;
    if (this.mode === mode) return;
    this.mode = mode;
    this.enabled = mode !== 'off';
    if (this.enabled) {
      this.setGrade(this.activeGrade);
      this.ensureTargets();
    } else {
      this.lastPassCount = 0;
      this.disposeTargets();
    }
  }

  setRenderScale(scale) {
    this.renderScale = Math.max(0.55, Math.min(1, scale || 1));
  }

  setGrade(id) {
    this.activeGrade = id;
    if (!this.supported) return;
    const g = GRADES[id] || GRADES.grid;
    const u = this.compMat.uniforms;
    const lite = this.mode === 'lite';
    u.uExposure.value = lite ? g.exposure * 1.04 : g.exposure;
    u.uContrast.value = lite ? 1 + (g.contrast - 1) * 0.35 : g.contrast;
    u.uShadowLift.value = lite ? g.shadowLift + 0.008 : g.shadowLift;
    u.uSaturation.value = lite ? 1 + (g.saturation - 1) * 0.35 : g.saturation;
    u.uVibrance.value = lite ? g.vibrance * 0.35 : g.vibrance;
    u.uBloomStrength.value = lite ? g.bloomStrength * 0.68 : g.bloomStrength;
    u.uVignette.value = lite ? g.vignette * 0.45 : g.vignette;
    u.uChroma.value = lite ? 0 : g.chroma;
    const tintScale = lite ? 0.25 : 1;
    u.uShadowTint.value.set(
      g.shadowTint[0] * tintScale,
      g.shadowTint[1] * tintScale,
      g.shadowTint[2] * tintScale,
    );
    u.uHighlightTint.value.set(
      g.highlightTint[0] * tintScale,
      g.highlightTint[1] * tintScale,
      g.highlightTint[2] * tintScale,
    );
    this.prefilterMat.uniforms.uThreshold.value = lite ? g.bloomThreshold + 0.08 : g.bloomThreshold;
  }

  setShotPulse(v) {
    if (this.supported) this.compMat.uniforms.uShotPulse.value = v;
  }

  setCombatFX(time, lowHealth, speedLines) {
    if (!this.supported) return;
    const u = this.compMat.uniforms;
    u.uTime.value = time;
    let lowPulse = 0;
    if (lowHealth > 0.001) {
      const hbPhase = (time * 1.18) % 1;
      const a = (hbPhase - 0.12) * 14.0;
      const b = (hbPhase - 0.31) * 16.0;
      const heartbeat = Math.exp(-a * a) + 0.58 * Math.exp(-b * b);
      lowPulse = lowHealth * (0.45 + 0.55 * heartbeat);
    }
    u.uLowPulse.value = lowPulse;
    u.uSpeedLines.value = speedLines;
  }

  setShockwave(cx, cy, radius, strength) {
    if (!this.supported) return;
    const u = this.compMat.uniforms;
    u.uShockCenter.value.set(cx, cy);
    u.uShockRadius.value = radius;
    u.uShockStrength.value = strength;
  }

  ensureTargets() {
    if (!this.supported || !this.enabled) return;
    this.gl.getDrawingBufferSize(this.size);
    const w = Math.max(2, this.size.x | 0);
    const h = Math.max(2, this.size.y | 0);
    if (this.sceneRT && this.builtMode === this.mode && this.sceneRT.width === w && this.sceneRT.height === h)
      return;

    this.disposeTargets();
    this.builtMode = this.mode;
    const opts = {
      type: T.HalfFloatType,
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    const isLite = this.mode === 'lite';
    this.sceneRT = new T.WebGLRenderTarget(w, h, {
      ...opts,
      depthBuffer: true,
      samples: this.fboSamples,
    });
    this.compMat.uniforms.uFxaa.value = this.useMsaa ? 0 : 1;

    // Smart lean bloom mip pyramid cuts post-processing passes by 50%:
    // Balanced (lite) = 2 passes total (prefilter -> composite), High = 4 passes total.
    const levels = isLite ? 1 : 2;
    const maxBloomW = isLite ? 320 : 448;
    let bw = Math.min(maxBloomW, Math.max(2, isLite ? w >> 2 : w >> 1));
    let bh = Math.max(2, Math.round(bw * (h / w)));
    for (let i = 0; i < levels; i++) {
      this.downRTs.push(new T.WebGLRenderTarget(bw, bh, opts));
      if (i < levels - 1) this.upRTs.push(new T.WebGLRenderTarget(bw, bh, opts));
      bw = Math.max(2, bw >> 1);
      bh = Math.max(2, bh >> 1);
    }
  }

  warm() {
    if (!this.supported || !this.enabled || !this.gl?.compile) return;
    try {
      this.ensureTargets();
      const prev = this.quad.material;
      for (const mat of [this.prefilterMat, this.downMat, this.upMat, this.compMat]) {
        this.quad.material = mat;
        this.gl.compile(this.scene, this.camera);
      }
      this.quad.material = prev;
    } catch {}
  }

  disposeTargets() {
    this.sceneRT?.dispose();
    this.sceneRT = null;
    for (const rt of this.downRTs) rt.dispose();
    for (const rt of this.upRTs) rt.dispose();
    this.downRTs.length = 0;
    this.upRTs.length = 0;
    this.builtMode = null;
  }

  begin() {
    if (!this.enabled) return false;
    this.ensureTargets();
    const gl = this.gl;
    const w = this.sceneRT.width;
    const h = this.sceneRT.height;
    const sw = Math.max(2, Math.min(w, Math.round(w * this.renderScale)));
    const sh = Math.max(2, Math.min(h, Math.round(h * this.renderScale)));
    this.curSw = sw;
    this.curSh = sh;
    const scaled = sw < w || sh < h;
    this.sceneRT.viewport.set(0, 0, sw, sh);
    this.sceneRT.scissor.set(0, 0, sw, sh);
    this.sceneRT.scissorTest = scaled;
    gl.setRenderTarget(this.sceneRT);
    gl.clear();
    return true;
  }

  end() {
    if (!this.enabled) return;
    const gl = this.gl;
    const quad = this.quad;
    const w = this.sceneRT.width;
    const h = this.sceneRT.height;
    const sw = this.curSw || w;
    const sh = this.curSh || h;
    const uvSx = sw / w;
    const uvSy = sh / h;
    const uvMx = (sw - 0.5) / w;
    const uvMy = (sh - 0.5) / h;
    this.sceneRT.scissorTest = false;
    gl.setScissorTest(false);

    const levels = this.downRTs.length;
    let passes = 0;

    // 1) Extract HDR emissives/highlights -> downRTs[0].
    quad.material = this.prefilterMat;
    this.prefilterMat.uniforms.tDiffuse.value = this.sceneRT.texture;
    this.prefilterMat.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.prefilterMat.uniforms.uUvScale.value.set(uvSx, uvSy);
    this.prefilterMat.uniforms.uUvMax.value.set(uvMx, uvMy);
    gl.setRenderTarget(this.downRTs[0]);
    gl.render(this.scene, this.camera);
    passes++;

    // 2) Progressive tent downsample.
    quad.material = this.downMat;
    for (let i = 1; i < levels; i++) {
      const src = this.downRTs[i - 1];
      this.downMat.uniforms.tDiffuse.value = src.texture;
      this.downMat.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      gl.setRenderTarget(this.downRTs[i]);
      gl.render(this.scene, this.camera);
      passes++;
    }

    // 3) Progressive tent upsample (skipped completely on 1-level lite bloom!).
    let low = this.downRTs[levels - 1];
    if (levels > 1) {
      quad.material = this.upMat;
      const weights = levels === 2 ? [0.76] : [0.76, 0.7];
      for (let i = levels - 2; i >= 0; i--) {
        const high = this.downRTs[i];
        const dst = this.upRTs[i];
        this.upMat.uniforms.tLow.value = low.texture;
        this.upMat.uniforms.tHigh.value = high.texture;
        this.upMat.uniforms.uTexel.value.set(1 / low.width, 1 / low.height);
        this.upMat.uniforms.uWeight.value = weights[i];
        gl.setRenderTarget(dst);
        gl.render(this.scene, this.camera);
        low = dst;
        passes++;
      }
    }

    // 4) Final sci-fi cinematic color grade + optional inline FXAA + ACES composite directly to screen.
    quad.material = this.compMat;
    this.compMat.uniforms.tScene.value = this.sceneRT.texture;
    this.compMat.uniforms.tBloom.value = low.texture;
    this.compMat.uniforms.uUvScale.value.set(uvSx, uvSy);
    this.compMat.uniforms.uUvMax.value.set(uvMx, uvMy);
    this.compMat.uniforms.uInvRes.value.set(1 / sw, 1 / sh);
    gl.setRenderTarget(null);
    gl.render(this.scene, this.camera);
    passes++;
    this.lastPassCount = passes;
  }
}
