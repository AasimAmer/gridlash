// Original mono effects, rendered once into short samples. All offsets and
// lengths are milliseconds. Keep spatialization separate from the source.
export const RATE = 32000;
const tau = 2 * Math.PI;
const frames = (ms) => Math.round((ms * RATE) / 1000);

function generator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

class Sample {
  constructor(seed) {
    this.rand = generator(seed);
    this.wave = new Float32Array(RATE);
    this.end = 0;
  }

  // Exponential pitch bend, with the transient independent of the tail.
  note(at, ms, hz, endHz, amp, attack = 0.65, bend = 0.19) {
    const start = frames(at),
      n = Math.min(frames(ms), this.wave.length - start),
      rise = Math.max(1, frames(attack));
    if (n <= 0) return;
    const slope = Math.exp(-1 / (bend * n)),
      fall = Math.exp(-5.4 / n);
    let phase = 0,
      inc = (tau * (hz - endHz)) / RATE;
    const base = (tau * endHz) / RATE;
    for (let i = 0; i < n; i++) {
      phase += base + inc;
      this.wave[start + i] += Math.sin(phase) * amp * Math.min(1, i / rise);
      inc *= slope;
      if (i >= rise) amp *= fall;
    }
    this.end = Math.max(this.end, start + n);
  }

  // Heavy sub-bass chest thump with subtle 2nd-harmonic saturation for tactile firearm & KO weight.
  thump(at, ms, hz, endHz, amp, attack = 0.45, bend = 0.11) {
    const start = frames(at),
      n = Math.min(frames(ms), this.wave.length - start),
      rise = Math.max(1, frames(attack));
    if (n <= 0) return;
    const slope = Math.exp(-1 / (bend * n)),
      fall = Math.exp(-4.8 / n);
    let phase = 0,
      inc = (tau * (hz - endHz)) / RATE;
    const base = (tau * endHz) / RATE;
    for (let i = 0; i < n; i++) {
      phase += base + inc;
      const body = Math.sin(phase) + 0.24 * Math.sin(phase * 2.0);
      this.wave[start + i] += body * amp * Math.min(1, i / rise);
      inc *= slope;
      if (i >= rise) amp *= fall;
    }
    this.end = Math.max(this.end, start + n);
  }

  // Crisp inharmonic metallic ping cluster (spent shell casings, forged blade sing, visor crack).
  ping(at, ms, freqs, amp, attack = 0.35) {
    const start = frames(at),
      n = Math.min(frames(ms), this.wave.length - start),
      rise = Math.max(1, frames(attack));
    if (n <= 0) return;
    const phases = new Float64Array(freqs.length);
    const incs = freqs.map((f) => (tau * f) / RATE);
    const falls = freqs.map((_, idx) => Math.exp(-(5.2 + idx * 1.45) / n));
    const amps = freqs.map((_, idx) => amp / (1 + idx * 0.65));
    for (let i = 0; i < n; i++) {
      const env = Math.min(1, i / rise);
      let sum = 0;
      for (let j = 0; j < freqs.length; j++) {
        phases[j] += incs[j];
        sum += Math.sin(phases[j]) * amps[j];
        if (i >= rise) amps[j] *= falls[j];
      }
      this.wave[start + i] += sum * env;
    }
    this.end = Math.max(this.end, start + n);
  }

  // Constant bandwidth per octave. A short noise burst excites the filter,
  // making impacts and grains less periodic than pitched oscillators.
  grain(at, ms, hz, q, amp, attack = 0.38) {
    const start = frames(at),
      n = Math.min(frames(ms), this.wave.length - start),
      rise = Math.max(1, frames(attack));
    if (n <= 0) return;
    const w = (tau * Math.min(hz, RATE * 0.43)) / RATE;
    const alpha = Math.sin(w) / (2 * q);
    const b = alpha / (1 + alpha),
      a1 = (2 * Math.cos(w)) / (1 + alpha),
      a2 = (alpha - 1) / (alpha + 1);
    const fall = Math.exp(-5.2 / Math.max(1, n - rise));
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0;
    amp *= Math.sqrt(0.78 / b);
    for (let i = 0; i < n; i++) {
      const x = this.rand() * 2 - 1;
      const y = b * (x - x2) + a1 * y1 + a2 * y2;
      this.wave[start + i] += y * amp * Math.min(1, i / rise);
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      if (i >= rise) amp *= fall;
    }
    this.end = Math.max(this.end, start + n);
  }

  // A cluster of noisy mechanical resonances with a tight rebound.
  latch(at, f, a) {
    this.grain(at, 29, 4600, 0.66, a * 0.84);
    this.grain(at + 1, 43, f * 1.6, 1.9, a);
    this.note(at, 55, f, f * 0.71, a * 0.58);
    this.note(at + 1, 78, f * 2.73, f * 2.67, a * 0.25);
    this.grain(at + 5 + this.rand() * 5, 21, 2130, 1, a * 0.37);
  }
  brush(at, ms, f, amp) {
    this.grain(at, ms, f, 0.58, amp, ms * 0.29);
    this.grain(at + ms * 0.17, ms * 0.8, f * 2.4, 0.88, amp * 0.52, ms * 0.22);
    for (let j = 0; j < 7; j++)
      this.grain(at + ms * (0.1 + j * 0.084), ms * 0.22, f * (1 + this.rand()), 1.2, amp * 0.26, 1.6);
  }
  finish(drive = 1.35) {
    const len = Math.min(this.end, this.wave.length - 1);
    const data = this.wave.subarray(0, len);
    let dc = 0;
    for (let i = 0; i < data.length; i++) {
      const x = Math.tanh(data[i] * drive);
      dc += (x - dc) * 0.004;
      data[i] = (x - dc) * Math.min(1, (data.length - 1 - i) / 100);
    }
    return data;
  }
}

// Heavy AAA firearm acoustics: supersonic muzzle crack + sub-bass chest thump +
// tactile mechanical bolt/slide snap + distinct futuristic plasma/rail harmonics + room slapback.
function report(s, id) {
  const r = 0.96 + s.rand() * 0.08;
  switch (id) {
    case 'pistol':
      // P-12: Razor-sharp high-pressure snap + tight punch + snappy steel slide return!
      s.grain(0, 28, 5750 * r, 0.58, 1.24);
      s.grain(1, 78, 1620 * r, 0.96, 0.92);
      s.thump(0, 96, 178 * r, 54, 1.05, 0.45, 0.11);
      s.grain(3, 128, 520, 0.82, 0.76);
      s.note(2, 92, 1240 * r, 640, 0.34, 0.7, 0.18);
      s.latch(36, 1140, 0.3);
      s.ping(40, 68, [2640 * r, 4120 * r], 0.11);
      s.grain(42, 265, 940, 0.42, 0.24, 6);
      break;
    case 'rifle':
      // AR-30: Heavy tactical carbine roar + deep sub-kick + subtle plasma crack + crisp bolt clack!
      s.grain(0, 26, 3950 * r, 0.56, 1.32);
      s.grain(1, 68, 890 * r, 0.58, 1.12);
      s.thump(0, 124, 162 * r, 45, 1.24, 0.4, 0.095);
      s.grain(3, 110, 225 * r, 0.82, 0.78);
      s.note(1, 56, 1340 * r, 390, 0.28, 0.5, 0.16);
      s.grain(13, 42, 2320 * r, 1.38, 0.54);
      s.latch(29, 610, 0.29);
      s.ping(32, 54, [1890 * r, 3180 * r], 0.085);
      s.grain(26, 224, 580, 0.55, 0.26, 6);
      break;
    case 'marksman':
      // DMR-14: Thunderous battle-rifle cannon blast + metallic chamber ring + heavy recoil bolt!
      s.grain(0, 44, 3450 * r, 0.52, 1.28);
      s.thump(0, 196, 152 * r, 38, 1.32, 0.55, 0.088);
      s.grain(4, 178, 340, 0.68, 0.96);
      s.grain(16, 86, 1840 * r, 1.12, 0.96);
      s.note(14, 240, 1780 * r, 510, 0.36, 1.8, 0.22);
      s.ping(20, 195, [1960 * r, 3290 * r, 4820 * r], 0.14, 2.5);
      s.grain(30, 355, 860, 0.62, 0.29, 9);
      s.latch(82, 780, 0.28);
      s.note(86, 170, 2420 * r, 2180, 0.12);
      break;
    case 'sniper':
      // SR-1 Railgun: Earth-shaking sonic whip + massive sub-bass drop + electromagnetic discharge + vent hiss!
      s.grain(0, 62, 5150 * r, 0.52, 1.48);
      s.grain(2, 165, 1180, 0.62, 1.18);
      s.thump(1, 385, 144 * r, 29, 1.44, 0.9, 0.075);
      s.note(0, 145, 2580 * r, 290, 0.38, 0.6, 0.19);
      s.grain(6, 335, 168, 0.64, 1.18, 6);
      s.grain(32, 250, 385 * r, 1.12, 0.68, 11);
      // Pressurized rail-vent hiss + booming arena tail.
      s.grain(72, 595, 510, 0.42, 0.44, 6);
      s.grain(110, 380, 2850 * r, 1.45, 0.18, 28);
      s.grain(148, 590, 188, 0.68, 0.38, 18);
      s.ping(12, 260, [1420 * r, 2380 * r, 3920 * r], 0.16, 2.0);
      s.latch(232, 320, 0.27);
      s.grain(296, 430, 810, 0.52, 0.13, 12);
      break;
    case 'bot':
      // Distinct hostile carbine bark so incoming enemy gunfire reads immediately in combat.
      s.grain(0, 56, 2540 * r, 0.78, 0.98);
      s.grain(5, 134, 610, 0.64, 0.84);
      s.thump(1, 128, 195 * r, 62, 0.84, 0.6, 0.12);
      s.note(0, 104, 1520 * r, 465, 0.25, 1);
      s.grain(26, 275, 850, 0.54, 0.31, 6);
      break;
    case 'shotgun':
      // SG-9 Heavy 12-Gauge Breaching Shotgun: thunderous cannon boom + pellet crack + chunky two-stroke pump CH-CHK!!
      s.grain(0, 62, 3400 * r, 0.42, 1.56);
      s.grain(2, 178, 560 * r, 0.46, 1.38);
      s.thump(0, 290, 142 * r, 24, 1.62, 0.45, 0.085);
      s.grain(8, 300, 175, 0.56, 1.24, 4);
      s.note(2, 98, 1120 * r, 210, 0.38, 0.5, 0.14);
      // Chunky steel pump-action rack rearward CH- (220ms) & slam forward -CHK! (370ms)
      s.latch(216, 780, 0.62);
      s.brush(228, 92, 1560, 0.54);
      s.grain(260, 56, 980, 0.9, 0.24);
      s.latch(366, 1180, 0.72);
      s.thump(372, 68, 220, 92, 0.42, 0.4, 0.12);
      s.grain(26, 420, 520, 0.52, 0.34, 8);
      break;
    case 'railgun':
      // RG-7 Arc Railgun: blistering hyper-velocity EM thunderclap + tungsten ring + rail blow-open + cryo-steam purge!
      s.grain(0, 56, 6500 * r, 0.46, 1.58);
      s.thump(0, 380, 168 * r, 22, 1.58, 0.6, 0.075);
      s.note(0, 210, 3600 * r, 195, 0.52, 0.5, 0.16);
      s.ping(6, 320, [1860 * r, 2980 * r, 4760 * r], 0.28, 0.8);
      s.grain(18, 380, 920 * r, 0.62, 0.72, 6);
      // Hydraulic rail blow-open slam (110ms) + pressurized cryo-steam vent hiss!
      s.latch(108, 420, 0.56);
      s.thump(112, 82, 195, 58, 0.58, 0.4, 0.12);
      s.grain(124, 520, 3450, 1.15, 0.28, 34);
      s.brush(132, 340, 2900, 0.32);
      // Subtle capacitor recharge hum starting late
      s.note(220, 420, 290, 1480, 0.18, 46, 0.44);
      break;
  }
}

// Metallic hot spent casing bouncing on arena concrete or upper metal walkways!
function casing(s, metal, heavy) {
  const r = 0.94 + s.rand() * 0.12;
  const scale = heavy ? 0.76 : 1.0;
  const base = (metal ? 4150 : 3520) * scale * r;
  const partials = [base, base * 1.47, base * 2.13, base * 2.86];
  const tail = metal ? 125 : 74;
  // First crisp bounce -> shorter second hop -> delicate third settle!
  s.ping(0, tail, partials, metal ? 0.48 : 0.42, 0.25);
  s.grain(0, 14, base * 0.9, 2.2, 0.18, 0.2);
  const b2 = 72 + s.rand() * 28;
  s.ping(b2, tail * 0.72, partials.map((f) => f * 1.02), metal ? 0.28 : 0.22, 0.25);
  const b3 = b2 + 48 + s.rand() * 22;
  s.ping(b3, tail * 0.5, partials.map((f) => f * 0.98), metal ? 0.14 : 0.1, 0.25);
}

// Crisp world bullet impact crack, concrete debris crumble, or metallic ricochet zing!
function bulletImpact(s, metal) {
  const r = 0.9 + s.rand() * 0.2;
  s.grain(0, 34, (metal ? 4600 : 2800) * r, 0.72, 0.88);
  s.thump(0, 74, (metal ? 220 : 145) * r, 48, 0.72, 0.4, 0.12);
  if (metal) {
    s.ping(2, 165, [2150 * r, 3420 * r, 5180 * r], 0.32, 0.3);
    s.note(4, 115, 3200 * r, 1450 * r, 0.18, 0.5, 0.22);
  } else {
    s.grain(6, 125, 920 * r, 0.8, 0.52, 2);
    for (let i = 0; i < 6; i++)
      s.grain(18 + i * 16 + s.rand() * 12, 18, 1800 + s.rand() * 3400, 1.1, 0.18, 0.8);
  }
}

function foot(s, metal, remote) {
  const p = 0.87 + s.rand() * 0.26;
  s.grain(0, 48, metal ? 3200 : 1650, 0.63, 0.28, 1.2);
  s.note(1, 119, remote ? 179 : 124, metal ? 82 : 61, 0.53, 2, 0.115);
  s.grain(2, 134, 271 * p, 0.89, 0.64, 3);
  s.grain(24, 108, 720 * p, 0.72, 0.32, 5);
  s.brush(29, 100, remote ? 1860 : 1090, 0.175);
  // The heel and toe have separate attacks, with a little gear movement.
  const toe = 40 + s.rand() * 16;
  s.grain(toe, 72, 385 * p, 1.3, 0.44, 2);
  s.grain(toe, 45, 2380 * p, 0.78, 0.23);
  if (remote) s.latch(13, 938 * p, 0.36);
  if (metal) {
    s.note(2, 212, 493 * p, 481 * p, 0.245);
    s.note(8, 209, 1127 * p, 1120 * p, 0.186);
    s.note(toe, 152, 2140, 2072, 0.122);
    s.latch(toe, 734 * p, 0.39);
    s.grain(5, 141, 1930 * p, 3.1, 0.2);
  } else {
    for (let j = 0; j < 11; j++)
      s.grain(28 + s.rand() * 67, 12, 2000 + 3500 * s.rand(), 0.75, s.rand() * 0.136);
  }
}

const material = {
  pistol: 1010,
  rifle: 476,
  marksman: 708,
  sniper: 283,
  shotgun: 360,
  railgun: 620,
  knife: 1540,
  hands: 235,
};
function equip(s, id, ready) {
  const f = material[id];
  if (!ready) {
    s.brush(0, 93, 335 + f * 0.49, 0.41);
    s.grain(0, 48, 205, 0.94, 0.31);
    return;
  }
  if (id === 'hands') {
    // Crisp knuckle-tap boxing glove pop + forearm armor clack!
    s.brush(0, 112, 560, 0.42);
    s.thump(108, 98, 165, 58, 0.68, 0.5, 0.13);
    s.latch(110, 420, 0.62);
  } else if (id === 'knife') {
    // Cinematic forged vibro-blade SHING!! + crisp spin-catch lock!
    s.brush(0, 96, 2180, 0.44);
    s.ping(6, 285, [3180, 4840, 6920], 0.28, 3.5);
    s.note(8, 225, 2940, 3680, 0.15, 14, 0.42);
    s.latch(18, 1480, 0.42);
  } else {
    s.latch(0, f, 0.68);
    s.latch(id === 'pistol' ? 16 : id === 'sniper' ? 54 : 31, f * 0.61, 0.36);
    s.note(0, 102, f * 0.37, 90, 0.35);
    if (id === 'marksman') s.note(13, 137, 792, 1410, 0.143);
  }
}

// Cues run on the animation timeline. The six sets differ in mass,
// surface texture, rhythm and the signature electronic confirmation.
function reload(s, id, i) {
  const f = material[id],
    heavy = id === 'sniper',
    disc = id === 'marksman';
  if (id === 'shotgun') {
    if (i === 0) {
      s.brush(0, 145, 420, 0.42);
      s.latch(18, 480, 0.44);
    } else if (i === 1) {
      // Shell pair #1 thumb-load into tubular mag gate!
      s.latch(0, 920, 0.68);
      s.grain(16, 62, 1620, 0.85, 0.46);
      s.latch(78, 1280, 0.58);
      s.note(80, 92, 340, 180, 0.34);
    } else if (i === 2) {
      // Shell pair #2 slightly higher-pitched tube load!
      s.latch(0, 1040, 0.72);
      s.grain(16, 62, 1860, 0.85, 0.48);
      s.latch(78, 1440, 0.62);
      s.note(80, 96, 420, 220, 0.36);
    } else if (i === 3) {
      s.brush(0, 118, 620, 0.44);
      s.latch(22, 520, 0.4);
    } else if (i === 4) {
      // Heavy rearward pump rack CH-!
      s.latch(0, 820, 0.76);
      s.brush(8, 112, 1520, 0.58);
      s.grain(30, 68, 920, 0.85, 0.34);
    } else {
      // Hard forward pump slam -CHK!
      s.latch(0, 1190, 0.82);
      s.thump(4, 92, 235, 86, 0.56, 0.4, 0.12);
      s.grain(14, 72, 1880, 1.15, 0.28);
    }
    return;
  }
  if (id === 'railgun') {
    if (i === 0) {
      // Split-rail spread + cryo-steam vent hiss!
      s.latch(0, 440, 0.62);
      s.grain(12, 320, 3200, 1.25, 0.32, 28);
      s.brush(18, 220, 2400, 0.38);
    } else if (i === 1) {
      // Twist-unlatch cylindrical Cryo-Capacitor Core!
      s.latch(0, 740, 0.74);
      s.ping(14, 150, [1420, 2180], 0.26, 2);
      s.brush(24, 110, 860, 0.44);
    } else if (i === 2) {
      s.brush(0, 150, 520, 0.46);
      s.note(12, 145, 780, 310, 0.22, 14);
    } else if (i === 3) {
      // Seat & 90° twist-lock fresh glowing core!
      s.latch(0, 680, 0.78);
      s.thump(8, 115, 195, 72, 0.62, 0.5, 0.12);
      s.latch(72, 1340, 0.62);
      s.note(76, 130, 440, 880, 0.24, 14, 0.38);
    } else if (i === 4) {
      // Palm-slap housing — split rails & cowls SNAP SHUT!
      s.latch(0, 960, 0.86);
      s.thump(4, 145, 220, 58, 0.76, 0.4, 0.12);
      s.latch(36, 1520, 0.54);
    } else {
      // Ascending electromagnetic capacitor readiness chime!
      s.note(0, 220, 420, 1680, 0.26, 20, 0.46);
      s.ping(95, 180, [1680, 2520], 0.18, 2);
    }
    return;
  }
  const last = id === 'pistol' ? 4 : 5;
  if (i === 0) {
    s.latch(0, f, 0.42);
    s.brush(6, 154, 398 + f * 0.5, 0.37);
  } else if (i === 1) {
    s.latch(0, f * 1.45, 0.75);
    s.grain(3, 113, 258, 0.68, 0.39);
    s.latch(heavy ? 76 : disc ? 51 : 29, f * 0.69, 0.51);
    s.brush(14, 154, f, 0.29);
  } else if (i === last - 1) {
    s.latch(0, f * 0.73, 0.86);
    s.note(1, heavy ? 181 : 114, heavy ? 142 : 211, heavy ? 52 : 76, 0.69);
    s.latch(heavy ? 42 : 21, f * 1.8, 0.46);
    s.grain(3, 149, 418, 0.84, 0.47);
  } else if (i === last) {
    s.latch(0, f * 1.19, 0.6);
    s.latch(heavy ? 84 : 39, f * 0.68, 0.46);
    if (heavy) {
      s.note(8, 247, 89, 212, 0.43, 36);
      s.note(82, 158, 619, 597, 0.13);
    } else if (disc) {
      s.note(6, 198, 282, 1120, 0.211, 16, 0.48);
      s.note(92, 157, 1671, 1671, 0.09);
    } else if (id === 'pistol') s.note(9, 129, 1070, 1504, 0.15, 12);
    else s.grain(26, 86, 1050, 1.76, 0.37);
  } else {
    s.brush(0, heavy ? 221 : 166, i === 2 ? 712 : 1330, 0.42);
    if (disc || heavy) {
      s.note(0, 201, i === 2 ? 1188 : 413, i === 2 ? 323 : 1062, disc ? 0.179 : 0.094, 24, 0.44);
      for (let j = 0; j < 5; j++) s.grain(15 + 8 * j + j * j * 2, 25, 1604, 1.6, 0.26);
    } else s.latch(78, f * 0.85, 0.27);
  }
}

function feedback(s, id, variantStyle) {
  switch (id) {
    case 'hit':
    case 'head': {
      const high = id === 'head';
      // Crisp tactile hitmarker pop; headshots add an unmistakable metallic-visor dink + skull crunch!
      s.grain(0, 32, high ? 5600 : 2720, 0.64, high ? 0.84 : 0.72);
      s.thump(0, high ? 92 : 68, high ? 280 : 320, high ? 95 : 132, high ? 0.82 : 0.68, 0.4, 0.14);
      s.grain(6, 58, 1180, 1.38, 0.52);
      s.note(3, high ? 168 : 88, high ? 2240 : 980, high ? 2760 : 1220, high ? 0.34 : 0.28);
      if (high) {
        s.ping(3, 92, [3080, 4860, 6920], 0.31, 0.25);
        s.grain(10, 64, 6250, 1.8, 0.28);
      }
      break;
    }
    case 'kill':
      // Deep ionized armor-shatter implosion + razor-clean ascending harmonic sci-fi triad chime!
      s.grain(0, 134, 1140, 0.56, 0.64);
      s.thump(0, 220, 168, 42, 0.96, 0.6, 0.12);
      s.ping(14, 210, [1480, 2220, 3330], 0.14, 2.0);
      for (const [i, f] of [740, 1109, 1480].entries()) {
        s.note(8 + 42 * i, 195, f * 0.94, f, 0.28, 1.8, 0.038);
        s.note(8 + 42 * i, 135, 2 * f, 2 * f, 0.085);
      }
      break;
    case 'hurt':
      s.grain(0, 141, 543, 0.61, 0.86);
      s.grain(16, 188, 168, 0.5, 0.64);
      s.thump(1, 185, 118, 40, 0.72);
      break;
    case 'knife': {
      // Kali diagonal slash vs focused center-line lunge thrust air-whip + vibro-steel sing!
      const thrust = variantStyle === 'thrust';
      if (thrust) {
        s.brush(0, 152, 2180, 0.74);
        s.grain(18, 92, 4200, 1.25, 0.38, 12);
        s.note(12, 135, 2920, 1180, 0.18, 12, 0.32);
        s.ping(16, 165, [3680, 5420], 0.14, 4);
      } else {
        s.brush(0, 182, 1680, 0.78);
        s.grain(42, 96, 4150, 1.28, 0.36, 16);
        s.note(16, 164, 1380, 3780, 0.16, 36, 0.62);
        s.ping(22, 190, [3320, 5140], 0.13, 8);
      }
      break;
    }
    case 'hands': {
      // Crisp boxing jab/cross snap vs roaring heavyweight hook/uppercut air-displacement whip!
      const heavy = variantStyle === 'heavy';
      if (heavy) {
        s.brush(0, 186, 430, 0.96);
        s.grain(18, 132, 920, 0.85, 0.56, 16);
        s.note(12, 145, 360, 140, 0.26, 22, 0.45);
        s.thump(22, 118, 142, 54, 0.38, 22, 0.35);
      } else {
        s.brush(0, 128, 580, 0.78);
        s.grain(26, 84, 1320, 1.28, 0.38, 14);
      }
      break;
    }
    case 'slash': {
      // Razor vibro-blade armor slice (crisp fast high-frequency steel tear, zero bell-like ringing!)
      const thrust = variantStyle === 'thrust';
      s.grain(0, thrust ? 124 : 98, thrust ? 3850 : 5450, 0.68, 1.05);
      s.grain(4, 72, 7400, 0.95, 0.52, 0.4);
      s.ping(0, 58, thrust ? [2580, 4120] : [3380, 5240], 0.16, 0.25);
      s.note(0, 122, thrust ? 1920 : 2540, thrust ? 820 : 1480, 0.22);
      s.thump(2, 138, thrust ? 195 : 225, thrust ? 44 : 56, thrust ? 1.02 : 0.82, 0.4, 0.11);
      if (thrust) s.latch(36, 1180, 0.36);
      break;
    }
    case 'punch': {
      // Visceral heavyweight boxing contact (crisp leather snap on jab/cross, jaw-rattling boom on hook/uppercut)!
      const heavy = variantStyle === 'heavy';
      s.grain(0, heavy ? 94 : 68, heavy ? 1480 : 1320, 0.5, heavy ? 1.06 : 0.9);
      s.thump(0, heavy ? 225 : 162, heavy ? 164 : 184, heavy ? 31 : 42, heavy ? 1.48 : 1.24, 0.35, 0.1);
      s.grain(12, heavy ? 165 : 132, heavy ? 275 : 325, 0.56, heavy ? 0.86 : 0.68);
      if (heavy) s.latch(6, 540, 0.42);
      break;
    }
    case 'slide':
      s.brush(0, 670, 570, 0.51);
      s.grain(0, 556, 154, 0.79, 0.44, 17);
      s.grain(27, 584, 2380, 0.86, 0.3, 43);
      break;
    case 'pad':
      s.note(1, 348, 100, 930, 0.42, 21, 0.6);
      s.brush(0, 340, 1410, 0.53);
      break;
    case 'speed':
      s.note(0, 250, 430, 1430, 0.41, 8, 0.42);
      s.note(81, 254, 880, 2200, 0.26, 5, 0.36);
      break;
    case 'health':
      [659, 988, 1318].forEach((f, i) => s.note(60 * i, 287, f, f, 0.38, 6));
      break;
    case 'jump':
      s.brush(0, 139, 737, 0.52);
      s.note(1, 92, 84, 169, 0.4);
      break;
    case 'land':
      s.thump(0, 180, 165, 42, 1.02);
      s.grain(0, 163, 372, 0.5, 0.72);
      s.grain(34, 134, 1590, 0.76, 0.45);
      s.latch(61, 488, 0.34);
      break;
    case 'click':
      s.grain(0, 24, 2860, 1, 0.55);
      s.note(0, 48, 992, 515, 0.39);
      break;
    case 'defeat':
      [330, 247, 165].forEach((f, i) => s.note(i * 154, 510, f, f * 0.985, 0.39, 10));
      s.grain(6, 340, 174, 0.9, 0.23, 20);
      break;
    case 'win':
      [440, 554, 659, 880].forEach((f, i) => s.note(i * 120, 397, f, f, 0.43, 6));
      break;
    case 'grenade':
      if (variantStyle === 'throw') {
        // Tactical pin-pull click + brisk overhand arm whip!
        s.latch(0, 1620, 0.46);
        s.brush(18, 165, 820, 0.72);
        s.note(22, 130, 540, 210, 0.24, 18, 0.4);
      } else if (variantStyle === 'beep') {
        s.ping(0, 88, [2240, 4480], 0.36, 0.35);
      } else {
        // Cataclysmic AAA sci-fi plasma frag detonation!
        s.grain(0, 75, 4200, 0.48, 1.55);
        s.thump(0, 560, 128, 22, 1.65, 0.6, 0.09);
        s.grain(4, 420, 260, 0.55, 1.38, 4);
        s.note(2, 240, 1850, 140, 0.42, 1.0, 0.18);
        s.grain(28, 720, 540, 0.42, 0.76, 12);
        s.grain(95, 760, 165, 0.65, 0.62, 24);
        for (let i = 0; i < 8; i++)
          s.grain(40 + i * 48 + s.rand() * 25, 28, 1600 + s.rand() * 3200, 1.2, 0.26, 1);
      }
      break;
    case 'streak':
      // Escalating AAA multi-kill harmonic synth chord!
      [587.3, 880, 1174.6, 1760].forEach((f, i) => {
        s.note(i * 38, 260, f * 0.96, f, 0.28 / (1 + i * 0.14), 3, 0.08);
      });
      s.thump(0, 190, 135, 44, 0.74, 0.8, 0.14);
      break;
    case 'dash':
      // High-energy pneumatic Exo Phase-Dash thruster whoosh!
      s.brush(0, 210, 1650, 0.84);
      s.note(0, 185, 420, 1380, 0.36, 8, 0.32);
      s.thump(0, 140, 185, 58, 0.68, 0.6, 0.14);
      break;
    case 'airjump':
      // Crisp vertical exo-thruster double-jump burst!
      s.brush(0, 165, 1120, 0.72);
      s.note(0, 150, 220, 880, 0.34, 6, 0.28);
      s.thump(0, 110, 140, 52, 0.48, 0.5, 0.15);
      break;
    case 'sonar':
      // Deep resonant sci-fi tactical Recon Sonar radar ping sweep!
      s.ping(0, 420, [980, 1960, 2940], 0.44, 2.0);
      s.note(0, 580, 1680, 480, 0.32, 12, 0.42);
      s.brush(20, 460, 2400, 0.34);
      break;
    case 'overcharge':
      // Heroic ascending power-core surge chord!
      [392, 587.3, 784, 1174.6, 1568].forEach((f, i) => {
        s.note(i * 42, 340, f * 0.92, f, 0.3 / (1 + i * 0.12), 4, 0.1);
      });
      s.thump(0, 280, 160, 40, 0.95, 0.8, 0.12);
      break;
    case 'zone':
      if (variantStyle === 'lost') {
        [392, 293.6].forEach((f, i) => s.note(i * 110, 280, f, f * 0.96, 0.34, 8));
      } else {
        [523.2, 659.2, 1046.5].forEach((f, i) => s.note(i * 55, 290, f, f, 0.34, 5));
        s.thump(0, 140, 140, 52, 0.52, 0.6, 0.14);
      }
      break;
    case 'boss':
      // Menacing horn drop announcing Juggernaut deployment!
      s.thump(0, 620, 96, 36, 1.25, 16, 0.18);
      s.note(0, 540, 110, 82.4, 0.55, 18, 0.25);
      s.note(40, 520, 164.8, 123.5, 0.38, 22, 0.25);
      s.grain(0, 480, 320, 0.62, 0.42, 35);
      break;
    case 'charge':
      if (variantStyle === 'railgun') {
        // Ascending electromagnetic turbine whine + crackling voltage build (cancellable on release!).
        s.note(0, 460, 180, 1920, 0.34, 42, 0.58);
        s.note(0, 440, 360, 2880, 0.16, 36, 0.52);
        s.grain(0, 450, 1480, 1.35, 0.24, 80);
        s.brush(120, 320, 2850, 0.26);
      } else {
        // SG-9 Plasma Choke warm magnetic constriction hum!
        s.note(0, 520, 140, 560, 0.28, 48, 0.42);
        s.grain(0, 500, 680, 1.6, 0.18, 70);
      }
      break;
    case 'ready':
      if (variantStyle === 'railgun') {
        s.ping(0, 150, [1760, 2640, 3520], 0.24, 1.2);
        s.latch(0, 1420, 0.36);
      } else {
        s.ping(0, 120, [1180, 1770], 0.22, 1.5);
        s.latch(0, 1080, 0.32);
      }
      break;
    case 'medal':
      [880, 1318.5, 1760].forEach((f, i) => s.note(i * 48, 280, f, f, 0.26, 3, 0.08));
      s.ping(10, 240, [2637, 3520], 0.16, 2.0);
      break;
  }
}

export function synthesize(key, variant = 0) {
  let seed = variant * 7919 + 1;
  for (const ch of key) seed = Math.imul(seed, 31) + ch.charCodeAt(0);
  const s = new Sample(seed);
  const [type, id, stage] = key.split('/');
  switch (type) {
    case 'shot':
      report(s, id);
      break;
    case 'casing':
      casing(s, id === 'metal', stage === 'heavy');
      break;
    case 'impact':
      bulletImpact(s, id === 'metal');
      break;
    case 'step':
      foot(s, id === 'metal', stage === 'remote');
      break;
    case 'equip':
      equip(s, id, stage === 'ready');
      break;
    case 'reload':
      reload(s, id, Number(stage));
      break;
    default:
      feedback(s, type, id);
  }
  if (!s.end) throw new Error('Unknown sound ' + key);
  return s.finish(
    type === 'shot' || (type === 'grenade' && id === 'boom')
      ? 1.92
      : type === 'punch' || type === 'slash'
        ? 1.52
        : 1.35,
  );
}

// Richer stereo early wall reflections followed by a smooth arena diffuse decay.
export function reflections(context) {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(2, Math.floor(rate * 0.54), rate);
  const rand = generator(14021);
  for (let ch = 0; ch < 2; ch++) {
    const samples = buffer.getChannelData(ch);
    let low = 0,
      slow = 0;
    for (let i = Math.floor(rate * 0.025); i < samples.length; i++) {
      low += (rand() * 2 - 1 - low) * 0.47;
      slow += (low - slow) * 0.024;
      samples[i] = (low - slow) * Math.exp(-11.5 * (i / rate - 0.025)) * 0.032;
    }
    for (const [i, ms] of [18, 33, 49, 74, 104, 138].entries()) {
      samples[Math.round(((ms + ch * (i % 2 ? -4 : 3)) * rate) / 1000)] +=
        ((i % 2 ? -1 : 1) * 0.34) / (1 + i * 0.46);
    }
  }
  return buffer;
}
