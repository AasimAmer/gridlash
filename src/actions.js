import * as T from 'three';
import { bladeRun } from './sway.js';
import { poseFingers } from './gloves.js';
import { clamp } from './physics.js';
const smooth = (u) => {
  const c = clamp(u, 0, 1);
  return c * c * (3 - 2 * c);
};

// Timing is shared with the simulation. The hand or blade reaches the
// reticle on the same tick that resolves a melee hit.
export const CONTACT = 0.31;

// Sleek Kali / tactical blade-forward combat guard.
const guard = [0.238, -0.172, -0.494, -0.64, -0.56, 0.32];

// Action-movie / Filipino Kali-Eskrima 3-move martial-arts knife combo:
// 0) Kali Angle-1 Wide High-Right -> Low-Left Diagonal Cleave + Tactical Wrist-Whip Recovery
// 1) Kali Angle-2 Deep Low-Left -> High-Right Backhand Reverse Rip + Snap Chamber
// 2) John Wick / The Raid Angled Center-Line Lunge Thrust + 110-deg Violent Rip-Twist Extraction
const cuts = [
  [
    [0, ...guard],
    [0.11, 0.39, 0.015, -0.445, -0.18, -0.14, -1.04],
    [0.19, 0.36, 0.055, -0.535, -0.46, -0.54, -0.48],
    [CONTACT, 0.105, -0.092, -0.715, -1.02, -0.96, 1.24],
    [0.44, -0.255, -0.232, -0.618, -1.18, -1.28, 2.52],
    [0.57, -0.215, -0.244, -0.545, -1.24, -0.94, 2.66],
    [0.74, 0.092, -0.258, -0.482, -0.9, -0.58, 1.02],
    [0.89, 0.258, -0.16, -0.498, -0.52, -0.46, 0.12],
    [1, ...guard],
  ],
  [
    [0, ...guard],
    [0.12, 0.04, -0.295, -0.455, -1.16, -0.98, 2.02],
    [0.21, -0.095, -0.258, -0.582, -0.98, -1.1, 1.66],
    [CONTACT, 0.11, -0.102, -0.722, -0.74, -0.76, 0.38],
    [0.44, 0.425, 0.018, -0.575, -0.42, -0.28, -1.36],
    [0.58, 0.428, -0.048, -0.502, -0.66, -0.42, -1.42],
    [0.78, 0.288, -0.198, -0.484, -0.78, -0.66, 0.02],
    [0.91, 0.232, -0.178, -0.496, -0.62, -0.54, 0.38],
    [1, ...guard],
  ],
  [
    [0, ...guard],
    [0.13, 0.31, -0.228, -0.355, -0.86, -0.58, 0.52],
    [0.21, 0.215, -0.168, -0.465, -0.96, -0.54, 0.68],
    [CONTACT, 0.055, -0.115, -0.765, -1.0, -0.52, 0.88],
    [0.44, 0.028, -0.112, -0.715, -0.96, -0.74, 2.24],
    [0.58, 0.162, -0.186, -0.555, -0.88, -0.72, 1.62],
    [0.78, 0.284, -0.145, -0.478, -0.56, -0.42, -0.06],
    [0.91, 0.244, -0.176, -0.496, -0.66, -0.58, 0.36],
    [1, ...guard],
  ],
];

// Authentic 4-move Championship Orthodox Boxing Combo:
// 0) Snapping Lead Left Jab (straight extension + 90-deg corkscrew pronation)
// 1) Heavy Right Power Cross (hip/shoulder load -> full corkscrew straight through center)
// 2) Ripping Left Boxing Hook (flared high-left elbow -> horizontal forearm whip across viewport!)
// 3) Explosive Right Boxing Uppercut (low tucked elbow -> palm-up vertical explosion through chin!)
const punches = [
  // 0: Lead Left Jab (active = leftHand; base rot = [-0.38, -0.42, -0.28])
  {
    hand: 'left',
    keys: [
      [0, 0, 0, 0, 0, 0, 0],
      [0.09, -0.024, -0.012, 0.048, 0.08, 0.05, -0.1],
      [CONTACT, 0.214, 0.098, -0.345, -0.96, 0.34, -1.16],
      [0.37, 0.222, 0.102, -0.355, -1.0, 0.36, -1.24],
      [0.54, 0.145, 0.058, -0.19, -0.62, 0.24, -0.78],
      [0.82, -0.012, -0.014, 0.016, 0.04, -0.02, -0.08],
      [1, 0, 0, 0, 0, 0, 0],
    ],
    guardShift: [0.048, 0.052, 0.058, 0.12, -0.22, -0.36],
    elbowPeak: [0, 0, 0],
  },
  // 1: Heavy Right Power Cross (active = rightHand; base rot = [-0.46, 0.44, 0.30])
  {
    hand: 'right',
    keys: [
      [0, 0, 0, 0, 0, 0, 0],
      [0.115, 0.042, -0.028, 0.072, 0.14, -0.08, 0.16],
      [CONTACT, -0.22, 0.132, -0.465, -0.94, -0.32, 1.32],
      [0.39, -0.242, 0.13, -0.485, -1.02, -0.36, 1.44],
      [0.59, -0.148, 0.055, -0.245, -0.62, -0.18, 0.88],
      [0.86, 0.014, -0.018, 0.02, 0.06, 0.04, 0.09],
      [1, 0, 0, 0, 0, 0, 0],
    ],
    guardShift: [-0.044, 0.056, 0.064, 0.14, 0.24, 0.38],
    elbowPeak: [0, 0, 0],
  },
  // 2: Ripping Left Boxing Hook (active = leftHand; sweeps horizontally across screen with thumb up & palm in!)
  {
    hand: 'left',
    keys: [
      [0, 0, 0, 0, 0, 0, 0],
      [0.12, -0.24, 0.02, 0.06, 0.12, -0.78, 0.62],
      [0.21, -0.12, 0.052, -0.15, 0.18, -1.62, 1.38],
      [CONTACT, 0.25, 0.055, -0.23, 0.22, -2.28, 1.66],
      [0.44, 0.44, 0.042, -0.11, 0.25, -2.52, 1.72],
      [0.64, 0.22, 0.018, -0.06, 0.14, -1.25, 0.88],
      [0.86, -0.02, -0.01, 0.018, 0.02, -0.1, 0.08],
      [1, 0, 0, 0, 0, 0, 0],
    ],
    guardShift: [0.062, 0.068, 0.058, 0.18, -0.3, -0.46],
    // Flare left elbow HIGH AND WIDE so forearm lies horizontally across viewport!
    elbowPeak: [-0.46, 0.39, -0.46],
  },
  // 3: Explosive Right Boxing Uppercut (active = rightHand; drops low -> drives straight UP palm-in!)
  {
    hand: 'right',
    keys: [
      [0, 0, 0, 0, 0, 0, 0],
      [0.135, 0.04, -0.255, 0.045, 0.64, -1.65, -0.42],
      [0.22, -0.085, -0.165, -0.16, 0.88, -2.75, -0.48],
      [CONTACT, -0.195, 0.145, -0.31, 0.96, -3.18, -0.42],
      [0.43, -0.205, 0.265, -0.27, 0.72, -3.26, -0.38],
      [0.64, -0.105, 0.115, -0.14, 0.38, -1.72, -0.2],
      [0.86, 0.016, -0.016, 0.018, 0.05, -0.14, -0.02],
      [1, 0, 0, 0, 0, 0, 0],
    ],
    guardShift: [-0.055, 0.065, 0.062, 0.16, 0.28, 0.44],
    // Tuck right elbow DEEP & FORWARD directly under the rising uppercut fist!
    elbowPeak: [-0.32, -0.12, -0.56],
  },
];

const channels = new Float64Array(6);
function sample(keys, t) {
  let i = 1;
  while (i < keys.length - 1 && t > keys[i][0]) i++;
  const a = keys[i - 1],
    b = keys[i],
    prev = keys[Math.max(0, i - 2)],
    next = keys[Math.min(keys.length - 1, i + 1)];
  const length = b[0] - a[0],
    u = clamp((t - a[0]) / length, 0, 1);
  // Hermite tangents are time-weighted, with a resting velocity on both ends.
  const blend = u * u * (3 - 2 * u),
    left = u * (u - 1) ** 2 * length,
    right = u * u * (u - 1) * length;
  for (let j = 1; j <= 6; j++) {
    const incoming = prev === a ? 0 : (b[j] - prev[j]) / (b[0] - prev[0]);
    const outgoing = next === b ? 0 : (next[j] - a[j]) / (next[0] - a[0]);
    channels[j - 1] = a[j] + (b[j] - a[j]) * blend + left * incoming + right * outgoing;
  }
  return channels;
}

// Upgraded vivid HDR plasma-blade slash arc ribbon (blooms crisply through PostFX!).
const sections = 24;
export function edgeTrail() {
  const geometry = new T.BufferGeometry();
  const colors = [],
    index = [];
  for (let i = 0; i <= sections; i++) {
    const falloff = (1 - i / sections) ** 1.15;
    // Inner edge: electric blue plasma wake -> Outer razor cutting edge: white-hot ionized cyan!
    colors.push(0.18, 0.78, 1.8, 0.08 * falloff, 1.25, 2.15, 2.6, 0.96 * falloff);
    const k = 2 * i;
    if (i > 0) index.push(k - 2, k - 1, k, k, k - 1, k + 1);
  }
  geometry.setIndex(index);
  geometry.setAttribute(
    'position',
    new T.BufferAttribute(new Float32Array((sections + 1) * 6), 3).setUsage(T.DynamicDrawUsage),
  );
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 4));
  const mesh = new T.Mesh(
    geometry,
    new T.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      toneMapped: false,
    }),
  );
  mesh.visible = false;
  mesh.frustumCulled = false;
  return mesh;
}

const bladeTurn = new T.Euler(0, 0, 0, 'ZXY');
const axis = new T.Vector3(),
  point = new T.Vector3();
function trail(mesh, keys, t) {
  mesh.visible = t > 0.17 && t < 0.6;
  if (!mesh.visible) return;
  const attr = mesh.geometry.attributes.position;
  mesh.material.opacity = clamp((0.6 - t) / 0.14, 0, 1);
  for (let i = 0; i <= sections; i++) {
    const pose = sample(keys, Math.max(0.17, t - (i * 0.2) / sections));
    bladeTurn.set(pose[3], pose[4], pose[5], 'ZXY');
    axis.set(0, 1, 0).applyEuler(bladeTurn);
    for (let j = 0; j < 2; j++) {
      point.fromArray(pose).addScaledVector(axis, j ? 0.42 : 0.185);
      attr.setXYZ(2 * i + j, point.x, point.y, point.z);
    }
  }
  attr.needsUpdate = true;
}

const gripTurn = new T.Quaternion().setFromEuler(new T.Euler(0.22, 0.98, -0.61, 'YXZ'));
export function animateMelee(data, time, move, t, attack, gait, draw, age = Infinity, from) {
  const { rightHand, leftHand, assembly, id } = data;
  const moving = Math.sin(time * 10.6) * move;
  const breathing = Math.sin(time * 2.8) * 0.005;
  const force = Math.sin(Math.PI * clamp(t / 0.76, 0, 1)) ** 2;

  if (id === 'knife') {
    const idx = ((attack % 3) + 3) % 3;
    const keys = cuts[idx];
    const pose = sample(keys, t);
    // Subtle poised martial-arts guard breath & movement sway.
    leftHand.position.y += breathing - moving * 0.015;
    leftHand.position.z += -moving * 0.036;
    leftHand.rotation.x += -moving * 0.072 + breathing * 2;
    leftHand.rotation.z -= 0.03 * Math.sin(time * 2.48);

    assembly.rotation.set(pose[3] + 0.048 * moving, pose[4], pose[5] + breathing * 2.1, 'ZXY');
    assembly.position.set(pose[0], pose[1] + breathing + 0.016 * moving, pose[2] + 0.04 * moving);
    bladeRun(assembly, gait, t, draw);

    // Slick movie-style tactical wrist spin-catch flourish on knife equip!
    if (age < 0.39) {
      const ease = T.MathUtils.smoothstep;
      const weight = (1 - ease(t, 0, 0.11)) * (1 - (gait?.sprint || 0));
      const arc = weight * ease(age, 0.018, 0.11) * (1 - ease(age, 0.11, 0.285));
      const settle = weight * ease(age, 0.18, 0.265) * (1 - ease(age, 0.265, 0.39));
      const side = from === 'hands' ? -1 : 1;
      assembly.rotation.z += side * (1.35 * arc - 0.22 * settle);
      assembly.rotation.y -= 0.36 * arc;
      assembly.rotation.x += 0.56 * arc;
      assembly.position.x += side * (0.045 * arc - 0.024 * settle);
      assembly.position.y += 0.062 * arc;
    }

    // Lock rightHand firmly onto knife handle at exact 0.014 m offset.
    rightHand.quaternion.copy(assembly.quaternion).multiply(gripTurn);
    rightHand.position.set(0, 0, 0.014).applyQuaternion(rightHand.quaternion).add(assembly.position);

    // Left support hand executes an authentic martial-arts open-palm check/parry counter-sweep!
    const parry = force;
    if (idx === 2) {
      leftHand.position.x -= parry * 0.065;
      leftHand.position.z += parry * 0.095;
      leftHand.position.y += parry * 0.042;
      leftHand.rotation.z += parry * 0.58;
    } else {
      leftHand.position.x -= parry * (idx === 0 ? 0.105 : 0.075);
      leftHand.position.z += parry * (idx === 0 ? 0.055 : 0.088);
      leftHand.position.y -= parry * (idx === 0 ? 0.068 : 0.042);
      leftHand.rotation.z += parry * 0.56;
      leftHand.rotation.x -= parry * 0.22;
    }
    if (parry > 0.02) poseFingers(leftHand, 0.82 * parry, 0.34 * parry, 0, 0.64 * parry);

    trail(data.trail, keys, t);
    data.trail.position.set(0, breathing + 0.016 * moving, 0.04 * moving);
    return;
  }

  // --- ORTHODOX BOXING GUARD & 4-MOVE COMBO (JAB, CROSS, LEFT HOOK, RIGHT UPPERCUT) ---
  // Subtle rhythmic boxing bob-and-weave weight shift when idle or footworking (zero at time=0 & during strikes!).
  const idleRhythm = 1 - Math.min(1, force * 2.5);
  const weaveX = Math.sin(time * 3.6) * 0.009 * idleRhythm;
  const weaveY = (1 - Math.cos(time * 7.2)) * 0.0045 * idleRhythm;
  for (const hand of [leftHand, rightHand]) {
    const sign = hand === leftHand ? -1 : 1;
    hand.position.x += weaveX;
    hand.position.y += breathing + weaveY + sign * moving * 0.016;
    hand.position.z += sign * moving * 0.042;
    hand.rotation.x += sign * moving * 0.08 + breathing * 2;
    hand.rotation.z += sign * 0.035 * Math.sin(time * 2.8);
  }

  const moveSpec = punches[((attack % 4) + 4) % 4];
  const pose = sample(moveSpec.keys, t);
  const active = moveSpec.hand === 'right' ? rightHand : leftHand;
  const guardHand = moveSpec.hand === 'right' ? leftHand : rightHand;
  active.position.add(point.fromArray(pose));
  active.rotation.x += pose[3];
  active.rotation.y += pose[4];
  active.rotation.z += pose[5];

  // Dynamic boxing elbow articulation: flares wide & high for the Left Hook, tucks deep under for the Right Uppercut!
  const ep = moveSpec.elbowPeak;
  if (ep[0] || ep[1] || ep[2]) {
    active.userData.elbowOffset ??= new T.Vector3();
    const elbowWeight = Math.sin(Math.PI * clamp(t / 0.84, 0, 1)) ** 1.4;
    active.userData.elbowOffset.set(ep[0] * elbowWeight, ep[1] * elbowWeight, ep[2] * elbowWeight);
  }

  // Authentic boxing high-guard defense: non-punching glove tucks tight up to chin/temple!
  const gs = moveSpec.guardShift;
  guardHand.position.x += gs[0] * force;
  guardHand.position.y += gs[1] * force;
  guardHand.position.z += gs[2] * force;
  guardHand.rotation.x += gs[3] * force;
  guardHand.rotation.y += gs[4] * force;
  guardHand.rotation.z += gs[5] * force;
}

// Heavy, visceral visual recoil response for each weapon (snappy rearward slam + crisp barrel rise
// + metallic high-frequency receiver rattle + fast slide blowback + dramatic 3D muzzle blast!).
const feedback = {
  pistol: { lift: 0.248, push: 0.082, roll: 0.068, speed: 1.06, rattle: 0.0065 },
  rifle: { lift: 0.095, push: 0.064, roll: 0.042, speed: 1.56, rattle: 0.0055 },
  marksman: { lift: 0.148, push: 0.088, roll: 0.056, speed: 1.15, rattle: 0.0075 },
  sniper: { lift: 0.215, push: 0.124, roll: 0.086, speed: 0.82, rattle: 0.011 },
  shotgun: { lift: 0.315, push: 0.154, roll: 0.102, speed: 0.94, rattle: 0.015 },
  railgun: { lift: 0.188, push: 0.168, roll: 0.068, speed: 0.86, rattle: 0.018 },
};

export function animateKick(root, age, count, ads, shotCharge = 1) {
  const { id, flash, slide, bolt, railLeft, railRight, ventLeft, ventRight, leftHand } = root.userData;
  const f = feedback[id];
  if (!f) return;

  const pwr = id === 'railgun' ? clamp(shotCharge, 0.85, 1.3) : 1;
  const t = age * f.speed;
  const impulse =
    t > 0.58
      ? 0
      : (1.48 * (1 - Math.exp(-115 * t)) * Math.exp(-11.2 * t) -
          0.19 * Math.exp(-(((t - 0.182) / 0.06) ** 2))) *
        pwr;
  const side = Math.sin(2.414 * count + 0.62);
  const kick = impulse * (1 - ads * 0.56);
  // Subtle high-frequency metallic bolt/receiver vibration right on firing impact!
  const buzz =
    age < 0.095 ? Math.sin(age * 165) * (1 - age / 0.095) * f.rattle * pwr * (1 - ads * 0.55) : 0;

  root.rotation.x += f.lift * kick;
  root.rotation.y += side * kick * 0.022 + buzz * 1.4;
  root.rotation.z += side * kick * f.roll + buzz * 2.2;
  root.position.z += kick * f.push;
  root.position.x += side * 0.018 * kick + buzz * 0.4;
  root.position.y += f.lift * 0.145 * kick + Math.abs(buzz) * 0.25;

  if (id === 'shotgun') {
    // Immediate firing recoil snap (0..0.13s) followed by physical 2-hand asymmetric pump rack (0.14..0.54s):
    // crisp pull-back -> brief open-breech shell eject hold -> hard forward slam into battery!
    const blast = age > 0.14 ? 0 : Math.sin(Math.PI * (age / 0.14) ** 0.55) ** 2 * 0.026;
    let pump = 0;
    if (age >= 0.14 && age < 0.52) {
      if (age < 0.29) pump = smooth((age - 0.14) / 0.15);
      else if (age < 0.35) pump = 1.0;
      else pump = 1.0 - smooth((age - 0.35) / 0.17);
    }
    const cant =
      age >= 0.14 && age < 0.54 ? Math.sin(Math.PI * clamp((age - 0.14) / 0.4, 0, 1)) ** 1.15 : 0;
    const slam = age >= 0.44 && age < 0.55 ? Math.sin(Math.PI * ((age - 0.44) / 0.11)) : 0;
    const zTravel = blast + pump * 0.105;
    slide.position.z += zTravel;
    if (bolt) bolt.position.z += zTravel * 0.92;
    if (leftHand) {
      leftHand.position.z += zTravel * 0.96;
      leftHand.position.y -= pump * 0.01;
      leftHand.rotation.x -= pump * 0.16;
      leftHand.rotation.z += pump * 0.09;
    }
    root.rotation.z += cant * (0.21 * (1 - ads * 0.52));
    root.rotation.x -= slam * 0.036 * (1 - ads * 0.55);
    root.position.y += cant * 0.016 * (1 - ads * 0.6) - slam * 0.008;
  } else if (id === 'railgun') {
    // Immediate violent rear blowback (0.0..0.62s): louver carriage slides back, BOTH split rails
    // blow outward/rearward, then pull hydraulically back into battery as side radiator cowls flare!
    const cycle =
      age > 0.62
        ? 0
        : age < 0.09
          ? Math.sin((Math.PI * 0.5 * age) / 0.09)
          : 1 - smooth((age - 0.09) / 0.53);
    slide.position.z += cycle * 0.078 * pwr;
    const railBlow =
      age > 0.64
        ? 0
        : age < 0.065
          ? Math.sin((Math.PI * 0.5 * age) / 0.065)
          : 1 - smooth((age - 0.065) / 0.575);
    if (railLeft && railRight) {
      railLeft.position.z += railBlow * 0.076 * pwr;
      railRight.position.z += railBlow * 0.076 * pwr;
      railLeft.position.x -= railBlow * 0.018 * pwr;
      railRight.position.x += railBlow * 0.018 * pwr;
      railLeft.rotation.y += railBlow * 0.024 * pwr;
      railRight.rotation.y -= railBlow * 0.024 * pwr;
    }
    const ventFlare =
      age > 0.66
        ? 0
        : age < 0.08
          ? Math.sin((Math.PI * 0.5 * age) / 0.08)
          : 1 - smooth((age - 0.08) / 0.58);
    if (ventLeft && ventRight) {
      ventLeft.rotation.y -= ventFlare * 0.44 * pwr;
      ventRight.rotation.y += ventFlare * 0.44 * pwr;
    }
  } else {
    const cycle = age > 0.115 ? 0 : Math.sin(Math.PI * (age / 0.115) ** 0.62) ** 2;
    slide.position.z += cycle * (id === 'pistol' ? 0.068 : 0.036);
  }

  const duration =
    id === 'railgun'
      ? 0.13
      : id === 'sniper'
        ? 0.115
        : id === 'shotgun'
          ? 0.105
          : id === 'marksman'
            ? 0.086
            : id === 'rifle'
              ? 0.072
              : 0.08;
  flash.visible = age < duration;
  flash.scale.setScalar(
    Math.max(0, 1 - age / duration) ** 0.72 * (1.12 - ads * 0.42) * (id === 'railgun' ? pwr : 1),
  );
  // Subtle brake rotation jitter (keeps horizontal compensator ports aligned with the muzzle brake!)
  flash.rotation.z = Math.sin(count * 3.17) * 0.28;
}

// Live weapon charging, magnetic rail clamping, inter-rail plasma buildup & barrel cooling animation!
export function animateCharge(root, charge, charging, overhold, heat, time, ads) {
  const {
    id,
    railLeft,
    railRight,
    ventLeft,
    ventRight,
    heatMat,
    railCoreMat,
    railArcMat,
    muzzleCoreMat,
    muzzleCore,
  } = root.userData;
  const ch = clamp(charge || 0, 0, 1);
  const ht = clamp(heat || 0, 0, 1);

  if (heatMat) {
    heatMat.uniforms.uHeat.value = ht;
    heatMat.uniforms.uCharge.value = ch;
    heatMat.uniforms.uTime.value = time;
  }
  if (railCoreMat) {
    railCoreMat.uniforms.uCharge.value = ch;
    railCoreMat.uniforms.uHeat.value = ht;
    railCoreMat.uniforms.uTime.value = time;
  }
  if (railArcMat) {
    railArcMat.uniforms.uCharge.value = ch;
    railArcMat.uniforms.uHeat.value = ht;
    railArcMat.uniforms.uTime.value = time;
  }
  if (muzzleCoreMat && muzzleCore) {
    muzzleCoreMat.uniforms.uCharge.value = ch;
    muzzleCoreMat.uniforms.uTime.value = time;
    const sc = ch > 0.04 ? (0.35 + ch * 1.0 + Math.min(0.35, (overhold || 0) * 0.6)) : 0.001;
    muzzleCore.scale.setScalar(sc);
  }

  if (id === 'railgun') {
    if (ch > 0.01) {
      // Split rails clamp INWARD & compress slightly rearward under electromagnetic tension!
      if (railLeft && railRight) {
        railLeft.position.x += ch * 0.0075;
        railRight.position.x -= ch * 0.0075;
        railLeft.position.z += ch * 0.016;
        railRight.position.z += ch * 0.016;
      }
      const vibAmp = (0.0014 * ch * ch + Math.min(0.0028, (overhold || 0) * 0.005)) * (1 - ads * 0.55);
      root.position.x += Math.sin(time * 92) * vibAmp;
      root.position.y += Math.cos(time * 108) * vibAmp * 0.7;
      root.position.z += (charging ? 0.022 : 0.008) * ch * (1 - ads * 0.6);
      root.rotation.x += 0.018 * ch * (1 - ads * 0.55);
    }
    // Keep radiator cowls cracked open while cooling after a shot!
    if (ht > 0.04 && !charging && ventLeft && ventRight) {
      ventLeft.rotation.y -= ht * 0.16;
      ventRight.rotation.y += ht * 0.16;
    }
  } else if (id === 'shotgun' && ch > 0.02) {
    const hum = 0.0008 * ch;
    root.position.x += Math.sin(time * 74) * hum;
    root.position.y += Math.cos(time * 88) * hum;
  }
}

// Bespoke AAA Weapon Inspect Flourish (triggered by F, cancelled immediately on combat input):
// - Firearms: smooth two-beat profile & top-rail showcase highlighting CNC receiver, holo sight & live ammo bars.
// - Knife: slick 360-deg tactical vertical wrist-spin twirl + gleaming vibro-edge admire.
// - Hands: championship boxer glove-tap & knuckle-crack flex.
export function animateInspect(root, inspect, time) {
  if (!(inspect > 0 && inspect < 1)) return;
  const { id, assembly, rightHand, leftHand } = root.userData;
  const ease = T.MathUtils.smoothstep;
  const env = ease(inspect, 0, 0.14) * (1 - ease(inspect, 0.84, 1));
  if (env <= 0) return;

  if (id === 'knife') {
    // Beat 1 (0.08..0.52): 360-degree vertical tactical blade spin; Beat 2 (0.45..0.85): side edge-glint admire!
    const lift = ease(inspect, 0.04, 0.2) * (1 - ease(inspect, 0.8, 0.98));
    const spin = ease(inspect, 0.1, 0.54);
    const admire = ease(inspect, 0.46, 0.62) * (1 - ease(inspect, 0.78, 0.96));
    assembly.position.x -= 0.11 * lift;
    assembly.position.y += 0.085 * lift;
    assembly.position.z += 0.035 * lift;
    assembly.rotation.x += spin * Math.PI * 2 + 0.18 * admire;
    assembly.rotation.y += 0.92 * admire;
    assembly.rotation.z -= 0.48 * admire;
    rightHand.quaternion.copy(assembly.quaternion).multiply(gripTurn);
    rightHand.position.set(0, 0, 0.014).applyQuaternion(rightHand.quaternion).add(assembly.position);
    leftHand.position.y -= 0.045 * lift;
    leftHand.position.x -= 0.04 * lift;
    poseFingers(leftHand, 0.65 * lift, 0.25 * lift, 0, 0.5 * lift);
    return;
  }

  if (id === 'hands') {
    // Crisp boxer glove-tap + rhythmic knuckle-crack finger ripple!
    const tap = ease(inspect, 0.08, 0.26) * (1 - ease(inspect, 0.34, 0.54));
    const flex = ease(inspect, 0.44, 0.6) * (1 - ease(inspect, 0.8, 0.96));
    for (const hand of [leftHand, rightHand]) {
      const sign = hand === leftHand ? -1 : 1;
      hand.position.x -= sign * (0.14 * tap + 0.025 * flex);
      hand.position.y += 0.045 * tap + 0.03 * flex;
      hand.position.z -= 0.04 * tap;
      hand.rotation.y -= sign * 0.35 * tap;
      hand.rotation.z += sign * (0.48 * tap - 0.32 * flex);
      hand.rotation.x += 0.24 * flex;
      if (flex > 0.02) {
        const ripple = 0.5 + 0.5 * Math.sin(time * 14 + sign);
        poseFingers(hand, 0.78 * flex * ripple, 0.38 * flex, 0, 0.52 * flex);
      }
    }
    return;
  }

  // Firearms: smooth Call-of-Duty / Valorant two-beat receiver & optic showcase!
  const beat1 = ease(inspect, 0.04, 0.26) * (1 - ease(inspect, 0.52, 0.72));
  const beat2 = ease(inspect, 0.46, 0.64) * (1 - ease(inspect, 0.82, 0.98));
  const sway = Math.sin(inspect * Math.PI * 3) * 0.012 * env;
  const heavy = id === 'sniper' ? 0.78 : id === 'pistol' ? 1.15 : 1.0;

  root.position.x += (-0.115 * beat1 - 0.06 * beat2) * heavy;
  root.position.y += (0.052 * beat1 + 0.038 * beat2 + sway) * heavy;
  root.position.z += (0.055 * beat1 + 0.045 * beat2) * heavy;
  root.rotation.y += (0.86 * beat1 - 0.48 * beat2) * heavy;
  root.rotation.z += (-0.34 * beat1 + 0.46 * beat2) * heavy;
  root.rotation.x += (0.12 * beat1 - 0.14 * beat2) * heavy;
}

// Fast, punchy left-hand tactical grenade throw flourish (0..0.34s, blends cleanly with gun hold!).
export function animateThrow(root, age) {
  if (!(age >= 0 && age < 0.36)) return;
  const t = age / 0.36;
  const { leftHand, magazine } = root.userData;
  const ease = T.MathUtils.smoothstep;
  const pull = ease(t, 0, 0.22) * (1 - ease(t, 0.22, 0.45));
  const toss = ease(t, 0.18, 0.42) * (1 - ease(t, 0.52, 0.96));
  const env = ease(t, 0, 0.14) * (1 - ease(t, 0.72, 1));
  if (magazine) {
    // Tilt weapon slightly right to clear the left-hand tactical toss!
    root.rotation.z -= 0.16 * env;
    root.position.x += 0.032 * env;
  }
  leftHand.position.x += -0.14 * pull + 0.08 * toss;
  leftHand.position.y += -0.11 * pull + 0.12 * toss;
  leftHand.position.z += 0.12 * pull - 0.34 * toss;
  leftHand.rotation.x += 0.55 * pull - 1.15 * toss;
  leftHand.rotation.z += 0.42 * env;
  if (toss > 0.05) poseFingers(leftHand, 0.92 * toss, 0.45 * toss, 0, 0.7 * toss);
}
