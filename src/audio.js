import { Vector3, Quaternion } from 'three';
import { visible, clamp } from './physics.js';
import { RATE, synthesize, reflections } from './soundDesign.js';

// Trigger the current gesture only. A swap stops future reload cues.
export const RELOAD_CUES = {
  pistol: [0, 0.18, 0.45, 0.64, 0.78],
  rifle: [0, 0.21, 0.35, 0.52, 0.665, 0.81],
  marksman: [0, 0.2, 0.34, 0.57, 0.72, 0.835],
  sniper: [0, 0.2, 0.38, 0.57, 0.72, 0.855],
  shotgun: [0, 0.17, 0.34, 0.52, 0.69, 0.82],
  railgun: [0, 0.2, 0.38, 0.58, 0.74, 0.87],
};
const reports = {
  pistol: 0.82,
  rifle: 0.82,
  marksman: 0.83,
  sniper: 0.88,
  shotgun: 0.9,
  railgun: 0.92,
  bot: 0.69,
};
const localRoom = { pistol: 0.3, rifle: 0.25, marksman: 0.38, sniper: 0.5, shotgun: 0.42, railgun: 0.52 };
const air = (id) => id === 'knife' || id === 'hands';
const ground = (height) => (height > 0.06 ? 'metal' : 'ground');
const unit = new Vector3();

// The camera faces local -Z. Keep the Web Audio listener at its default
// origin and rotate world sounds into that frame, including pitch.
export function spatialMix(relative, range, blocked) {
  const d = relative.length(),
    t = Math.min(1, d / range);
  const behind = Math.max(0, relative.z / Math.max(d, 0.1));
  const gain = (1 - t * t) / (1 + (d / (range * 0.32)) ** 1.55);
  return {
    gain: gain * (blocked ? 0.51 : 1) * (1 - 0.14 * behind),
    pan: clamp(relative.x / Math.max(0.4, Math.hypot(relative.x, relative.z)), -1, 1),
    cutoff: (blocked ? 1400 : 16300) * (1 - 0.59 * t) * (1 - 0.64 * behind),
  };
}
function set(param, value, now, first) {
  if (first) param.value = value;
  else param.setTargetAtTime(value, now, 0.012);
}

const MAX_VOICES = 14;
const MAX_HRTF = 4;
const WARM_ENTRIES = [
  ['shot/rifle', 4],
  ['shot/pistol', 4],
  ['shot/shotgun', 4],
  ['shot/railgun', 4],
  ['shot/marksman', 4],
  ['shot/sniper', 4],
  ['shot/bot', 4],
  ['grenade/boom', 2],
  ['impact/wall', 4],
  ['impact/metal', 4],
  ['step/ground/local', 4],
  ['step/metal/local', 4],
  ['step/ground/remote', 4],
  ['step/metal/remote', 4],
  ['casing/ground/light', 4],
  ['casing/metal/light', 4],
  ['casing/ground/heavy', 4],
  ['casing/metal/heavy', 4],
  ['hit', 3],
  ['head', 3],
  ['kill', 1],
  ['hurt', 3],
  ['slide', 2],
  ['jump', 2],
  ['land', 3],
];

export class GameAudio {
  constructor(context = null) {
    this.context = context;
    this.level = 0.5;
    this.footsteps = 1;
    this.mobile = false;
    this.quality = 'low';
    this.samples = new Map();
    this.variants = new Map();
    this.active = new Set();
    this.hrtfCount = 0;
    this.lastImpactAt = 0;
    this.nextListenAt = 0;
    this.warmed = false;
    this.vecPool = [];
    this.contacts = new WeakMap();
    this.eye = new Vector3();
    this.inverse = new Quaternion();
    this.roomLevel = 1;
    this.colliders = [];
  }
  setMobile(isMobile, quality = 'low') {
    this.mobile = !!isMobile;
    this.quality = quality;
  }
  get volume() {
    return this.level;
  }
  set volume(value) {
    this.level = clamp(value, 0, 1);
    if (this.master) set(this.master.gain, this.level, this.context.currentTime, false);
  }
  start() {
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        this.context = new Audio({ latencyHint: 'interactive' });
      } catch {
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    if (!this.master) this.setup();
    this.warmCombat();
  }
  buildWarmQueue() {
    if (this._warmQueue) return this._warmQueue;
    const queue = [];
    for (const [key, variants] of WARM_ENTRIES) {
      for (let v = 0; v < variants; v++) queue.push([key, v]);
    }
    this._warmQueue = queue;
    this._warmIdx = 0;
    return queue;
  }
  prewarmBatch(maxCount = 14) {
    if (typeof window === 'undefined' || !this.context || this.context.state === 'closed') {
      this.warmed = true;
      return true;
    }
    if (!this.master) this.setup();
    const queue = this.buildWarmQueue();
    let done = 0;
    while (this._warmIdx < queue.length && done < maxCount) {
      const [key, v] = queue[this._warmIdx++];
      const id = key + ':' + v;
      if (!this.samples.has(id)) {
        try {
          const samples = synthesize(key, v);
          const buf = this.context.createBuffer(1, samples.length, RATE);
          buf.getChannelData(0).set(samples);
          this.samples.set(id, buf);
        } catch {}
        done++;
      }
    }
    if (this._warmIdx >= queue.length) {
      this.warmed = true;
      return true;
    }
    return false;
  }
  warmCombat() {
    if (this.warmed || typeof window === 'undefined' || !this.context) return;
    this.warmed = true;
    const queue = this.buildWarmQueue();
    const schedule = (fn) => {
      if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 250 });
      else setTimeout(fn, 28);
    };
    const step = () => {
      if (!this.context || this.context.state === 'closed' || this._warmIdx >= queue.length) return;
      this.prewarmBatch(1);
      if (this._warmIdx < queue.length) schedule(step);
    };
    schedule(step);
  }
  setup() {
    const c = this.context;
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(c.destination);
    // One compressor and soft ceiling handle overlapping voices. Master
    // volume comes last, so muting also silences reverb already in flight.
    const bus = (this.bus = c.createDynamicsCompressor());
    bus.threshold.value = -8;
    bus.knee.value = 6;
    bus.ratio.value = 5;
    bus.attack.value = 0.002;
    bus.release.value = 0.105;
    const limiter = c.createWaveShaper();
    limiter.curve = Float32Array.from({ length: 2049 }, (_, i) => {
      const v = (i - 1024) / 1024;
      return Math.abs(v) < 0.73 ? v : Math.sign(v) * (0.73 + 0.24 * Math.tanh((Math.abs(v) - 0.73) / 0.24));
    });
    bus.connect(limiter);
    limiter.connect(this.master);
    this.room = c.createConvolver();
    this.room.normalize = false;
    this.room.buffer = reflections(c);
    this.room.connect(bus);
  }
  buffer(key, count) {
    const variation = (this.variants.get(key) ?? 0) % count;
    this.variants.set(key, variation + 1);
    const id = key + ':' + variation;
    if (!this.samples.has(id)) {
      const samples = synthesize(key, variation);
      const buffer = this.context.createBuffer(1, samples.length, RATE);
      buffer.getChannelData(0).set(samples);
      this.samples.set(id, buffer);
    }
    return this.samples.get(id);
  }
  listen(camera, arena, map) {
    this.eye.copy(camera.position);
    this.inverse.copy(camera.quaternion).invert();
    this.colliders = arena?.colliders ?? [];
    this.roomLevel = map === 'relay' ? 1.25 : map === 'foundry' ? 1.08 : map === 'citadel' ? 1.18 : 0.86;
    if (!this.active.size || !this.context) return;
    // Throttle spatial voice updates to 30 Hz (prevents 120Hz WebAudio setTargetAtTime churn).
    const now = this.context.currentTime;
    if (now < this.nextListenAt) return;
    this.nextListenAt = now + 0.033;
    for (const v of this.active) if (v.position) this.locate(v, false);
  }
  locate(v, first) {
    const now = this.context.currentTime;
    const offset = unit.subVectors(v.position, this.eye).applyQuaternion(this.inverse);
    if (first || now >= v.check) {
      v.blocked = !visible(this.colliders, this.eye, v.position);
      v.check = now + (this.mobile ? 0.16 : 0.085);
    }
    const mix = spatialMix(offset, v.range, v.blocked);
    set(v.gain.gain, v.level * mix.gain, now, first);
    set(v.filter.frequency, mix.cutoff, now, first);
    const p = v.pan;
    if (p?.positionX) {
      set(p.positionX, offset.x, now, first);
      set(p.positionY, offset.y, now, first);
      set(p.positionZ, offset.z, now, first);
    } else if (p?.pan) set(p.pan, mix.pan, now, first);
  }
  play(
    key,
    level,
    { variants = 1, rate = 1, pan = 0, wet = 0, delay = 0, position, range = 45, group = 'game' } = {},
  ) {
    const c = this.context;
    if (!c || !this.volume || !level || c.state === 'closed') return;
    if (position && position.distanceToSquared(this.eye) >= range * range) return;
    if (!this.master) this.setup();
    // Enforce active voice cap so explosions/shotguns never starve main thread or AudioContext.
    const maxVoices = this.mobile ? 10 : MAX_VOICES;
    if (this.active.size >= maxVoices) {
      const lowPrio = key.startsWith('step/') || key.startsWith('impact/') || key.startsWith('casing/');
      if (lowPrio) return;
      for (const old of this.active) {
        if (old.group !== 'ui' && !old.stopping) {
          old.stopping = true;
          old.position = null;
          old.gain.gain.cancelScheduledValues(c.currentTime);
          old.gain.gain.setTargetAtTime(0, c.currentTime, 0.004);
          try {
            old.source.stop(c.currentTime + 0.015);
          } catch {}
          break;
        }
      }
    }
    const source = c.createBufferSource(),
      gain = c.createGain();
    source.buffer = this.buffer(key, variants);
    source.playbackRate.value = rate;
    gain.gain.value = level;
    const voice = { source, gain, group, isHrtf: false };
    source.connect(gain);
    let output = gain;
    if (position) {
      const filter = c.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = -2;
      gain.connect(filter);
      output = filter;
      let p = null;
      const maxHrtf = this.mobile ? 0 : MAX_HRTF;
      if (this.hrtfCount < maxHrtf) {
        p = c.createPanner?.();
        if (p?.positionX) {
          p.panningModel = 'HRTF';
          p.rolloffFactor = 0; // Our distance curve also handles obstruction and range.
          voice.isHrtf = true;
          this.hrtfCount++;
        } else {
          p = c.createStereoPanner?.();
        }
      } else {
        p = c.createStereoPanner?.();
      }
      if (p) {
        filter.connect(p);
        output = p;
      }
      const pooledPos = this.vecPool.length ? this.vecPool.pop().copy(position) : position.clone();
      Object.assign(voice, { position: pooledPos, range, level, pan: p, filter });
      this.locate(voice, true);
    } else if (pan && c.createStereoPanner) {
      output = c.createStereoPanner();
      output.pan.value = pan;
      gain.connect(output);
    }
    output.connect(this.bus);
    const wetScale = this.mobile ? (this.quality === 'ultralow' ? 0 : this.quality === 'low' ? 0.5 : 1) : 1;
    if (wet && wetScale > 0) {
      const send = c.createGain();
      send.gain.value = wet * wetScale * this.roomLevel;
      output.connect(send);
      send.connect(this.room);
      voice.send = send;
    }
    this.active.add(voice);
    source.onended = () => {
      if (voice.position) {
        if (this.vecPool.length < 24) this.vecPool.push(voice.position);
        voice.position = null;
      }
      if (voice.isHrtf) this.hrtfCount = Math.max(0, this.hrtfCount - 1);
      this.active.delete(voice);
      source.disconnect();
      output.disconnect();
      voice.send?.disconnect();
    };
    source.start(c.currentTime + delay);
  }
  cut(group) {
    if (!this.context) return;
    const now = this.context.currentTime;
    for (const v of this.active) {
      if ((group && v.group !== group) || v.group === 'ui' || v.stopping) continue;
      v.stopping = true;
      v.position = null;
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setTargetAtTime(0, now, 0.004);
      v.source.stop(now + 0.021);
    }
  }
  shot(id, attack = 0, height = 0) {
    if (air(id)) {
      const heavyBox = id === 'hands' && ((attack % 4) + 4) % 4 >= 2;
      const thrust = id === 'knife' && ((attack % 3) + 3) % 3 === 2;
      const key = heavyBox ? 'hands/heavy' : thrust ? 'knife/thrust' : id;
      const side = id === 'hands' ? (attack % 2 === 0 ? -0.18 : 0.18) : 0.15;
      return this.play(key, heavyBox ? 0.52 : 0.46, {
        pan: side,
        variants: 3,
        wet: 0.1,
        rate: 0.96 + Math.random() * 0.08,
      });
    }
    if (!reports[id]) return;
    this.play('shot/' + id, reports[id], {
      wet: localRoom[id],
      rate: 0.972 + Math.random() * 0.056,
      variants: 4,
    });
    // Delayed metallic spent-casing bounce clinking to the right of the player!
    const heavy = id === 'sniper' || id === 'marksman';
    const surf = ground(height);
    this.play('casing/' + surf + (heavy ? '/heavy' : '/light'), heavy ? 0.19 : 0.15, {
      pan: 0.34 + Math.random() * 0.16,
      wet: 0.16,
      delay: (heavy ? 0.46 : 0.36) + Math.random() * 0.12,
      rate: 0.93 + Math.random() * 0.14,
      variants: 4,
    });
  }
  enemy(position, id = 'bot') {
    if (air(id)) return this.play(id, 0.47, { position, range: 9, wet: 0.12 });
    if (!reports[id]) return;
    this.play('shot/' + id, 0.73 * reports[id], {
      position,
      range: 49,
      wet: 0.27,
      variants: 4,
      rate: 0.96 + Math.random() * 0.08,
    });
  }
  contact(id, attack = 0) {
    if (!air(id)) return;
    const heavyBox = id === 'hands' && ((attack % 4) + 4) % 4 >= 2;
    const thrust = id === 'knife' && ((attack % 3) + 3) % 3 === 2;
    const key =
      id === 'knife' ? (thrust ? 'slash/thrust' : 'slash') : heavyBox ? 'punch/heavy' : 'punch';
    this.play(key, heavyBox ? 0.64 : 0.57, {
      variants: 3,
      wet: 0.16,
      rate: 0.96 + Math.random() * 0.08,
    });
  }
  impact(position, metal = false) {
    if (!position) return;
    const now = this.context?.currentTime ?? 0;
    if (now - this.lastImpactAt < 0.028) return;
    this.lastImpactAt = now;
    this.play('impact/' + (metal ? 'metal' : 'wall'), metal ? 0.34 : 0.29, {
      position,
      range: 34,
      wet: 0.18,
      variants: 4,
      rate: 0.92 + Math.random() * 0.16,
    });
  }
  hit(head = false) {
    this.play(head ? 'head' : 'hit', head ? 0.58 : 0.48, { variants: 3, delay: 0.024 });
  }
  countdown(seconds) {
    this.play('click', 0.19, { rate: 1.75 - seconds * 0.14, wet: 0.12 });
  }
  kill(chain = 1) {
    this.play('kill', 0.48, { rate: 1 + 0.09 * (chain - 1), wet: 0.18, delay: 0.064 });
  }
  streak(tier = 2) {
    this.play('streak', 0.42, { rate: 0.94 + Math.min(tier, 5) * 0.08, wet: 0.26, delay: 0.11 });
  }
  grenadeThrow() {
    this.play('grenade/throw', 0.46, { pan: -0.22, wet: 0.12 });
  }
  grenadeBounce(position) {
    this.play('casing/metal/heavy', 0.44, {
      position,
      range: 28,
      wet: 0.22,
      rate: 0.68 + Math.random() * 0.14,
      variants: 4,
    });
  }
  grenadeBeep(position, urgency = 0) {
    this.play('grenade/beep', 0.34, { position, range: 26, wet: 0.15, rate: 0.92 + urgency * 0.45 });
  }
  explosion(position) {
    this.play('grenade/boom', 0.96, { position, range: 64, wet: 0.56, variants: 2 });
  }
  dash() {
    this.play('dash', 0.46, { wet: 0.12 });
  }
  airJump() {
    this.play('airjump', 0.4, { wet: 0.12 });
  }
  sonar() {
    this.play('sonar', 0.48, { wet: 0.3 });
  }
  overcharge() {
    this.play('overcharge', 0.5, { wet: 0.32 });
  }
  railCharge() {
    this.cut('charge');
    this.play('charge/railgun', 0.42, { group: 'charge', wet: 0.18 });
  }
  railReady() {
    this.play('ready/railgun', 0.32, { group: 'charge', wet: 0.16 });
  }
  chokeCharge() {
    this.cut('charge');
    this.play('charge/shotgun', 0.3, { group: 'charge', wet: 0.14 });
  }
  chokeReady() {
    this.play('ready/shotgun', 0.28, { group: 'charge', wet: 0.14 });
  }
  zoneCue(lost = false) {
    this.play(lost ? 'zone/lost' : 'zone/capture', 0.44, { wet: 0.28 });
  }
  bossSpawn() {
    this.play('boss', 0.58, { wet: 0.36 });
  }
  medal() {
    this.play('medal', 0.36, { wet: 0.24, delay: 0.14, group: 'ui' });
  }
  hurt() {
    this.play('hurt', 0.34, { variants: 3 });
  }
  step(speed = 0.7, duck = 0, side = 1, height = 0) {
    const weight = clamp(speed, 0, 1.25);
    this.play('step/' + ground(height) + '/local', (0.11 + weight * 0.105) * (1 - 0.67 * duck), {
      variants: 4,
      rate: 0.94 + 0.07 * weight + 0.026 * side,
      pan: 0.14 * side,
      wet: 0.15,
    });
  }
  slide() {
    this.play('slide', 0.31, { group: 'slide', wet: 0.14, variants: 2 });
  }
  pickup(type) {
    this.play(type, 0.28, { wet: 0.25 });
  }
  jump() {
    this.play('jump', 0.21, { variants: 2 });
  }
  land(impact, duck, height = 0) {
    const force = impact * (1 - 0.32 * duck);
    this.play('land', 0.38 * force, { variants: 3, wet: 0.2 });
    if (height > 0.06) this.play('step/metal/local', 0.22 * force, { rate: 0.78, wet: 0.14, variants: 4 });
  }
  botStep(actor, point, speed, side) {
    const c = this.context;
    if (!c || !this.volume || !this.footsteps || speed < 0.35 || point.distanceToSquared(this.eye) >= 26 ** 2)
      return;
    // De-bounce the same pair of feet, never silence another approaching actor.
    const last = this.contacts.get(actor);
    if (last && last.life === actor.life && c.currentTime - last.time < 0.11) return;
    this.contacts.set(actor, { life: actor.life, time: c.currentTime });
    const weight = Math.min(1, speed / 4.3);
    const volume = this.footsteps * (0.29 + 0.18 * weight) * (actor.crouch ? 0.41 : 1);
    this.play('step/' + ground(actor.pos.y) + '/remote', volume, {
      position: point,
      range: 26,
      wet: 0.14,
      variants: 4,
      rate: 0.91 + 0.09 * weight + side * 0.028,
    });
  }
  equipCue(id, ready) {
    if (!ready) {
      this.cut('reload');
      this.cut('equip');
    }
    this.play('equip/' + id + '/' + (ready ? 'ready' : 'out'), ready ? 0.31 : 0.23, {
      group: 'equip',
      pan: ready ? 0.18 : -0.09,
      wet: 0.08,
      variants: 2,
    });
  }
  reloadCue(id, i) {
    if (RELOAD_CUES[id]?.[i] == null) return;
    if (i === 0) this.cut('equip');
    const reach = i === 2 || i === 3;
    this.play('reload/' + id + '/' + i, 0.365, {
      group: 'reload',
      pan: reach ? (id === 'sniper' ? 0.23 : -0.23) : 0.09,
      wet: 0.13,
      rate: 0.986 + Math.random() * 0.028,
    });
  }
  click() {
    this.play('click', 0.123, { group: 'ui' });
  }
  defeat() {
    this.play('defeat', 0.27, { wet: 0.27, group: 'ui' });
  }
  win() {
    this.play('win', 0.29, { wet: 0.24, group: 'ui' });
  }
}
