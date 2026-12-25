import { MathUtils } from 'three';
import { travel } from './motion.js';
import { poseFingers, alignCuff } from './gloves.js';

const { smoothstep, lerp } = MathUtils;
const rest = [1, 0, 0, 0, 0, 0, 0];
// Each track uses local translation XYZ followed by pitch, yaw and roll.
// Move the mass first, leaving time for the wrist to relax after the catch.
const draws = {
  // P-12 comes up on one wrist. The free hand folds in underneath.
  pistol: [
    [0, 0.16, -0.48, 0.041, -0.41, -0.18, -0.96],
    [0.135, 0.079, -0.157, -0.025, 0.091, 0.36, -0.651],
    [0.31, -0.054, 0.024, -0.066, 0.199, 0.327, -0.312],
    [0.53, -0.024, 0.032, -0.029, 0.043, 0.048, -0.096],
    [0.73, 0.008, -0.008, 0.009, -0.033, -0.023, 0.033],
    rest,
  ],
  // AR-30 swings across the body with a late shoulder settle.
  rifle: [
    [0, 0.19, -0.495, 0.027, -0.48, 0.31, -0.65],
    [0.134, 0.066, -0.154, -0.09, -0.063, 0.617, -0.583],
    [0.32, -0.065, 0.006, -0.112, 0.059, 0.415, -0.343],
    [0.51, -0.031, 0.019, -0.033, 0.037, 0.096, -0.071],
    [0.71, 0.009, -0.012, 0.009, -0.023, -0.019, 0.026],
    rest,
  ],
  // DMR-14 rotates the amber side disc into view before leveling.
  marksman: [
    [0, -0.08, -0.49, 0.025, -0.56, 0.62, 0.86],
    [0.135, -0.112, -0.135, -0.053, -0.08, 0.651, 0.777],
    [0.303, -0.052, 0.027, -0.064, -0.015, 0.444, 0.504],
    [0.49, 0.008, 0.003, -0.017, 0.024, 0.09, 0.149],
    [0.665, 0.012, -0.008, 0.004, -0.022, -0.027, -0.055],
    [0.842, -0.004, 0.004, -0.006, 0.006, 0.007, 0.009],
    rest,
  ],
  // SR-1 is carried on the forward hand. The back end arcs in last.
  sniper: [
    [0, 0.08, -0.59, -0.034, -0.63, -0.24, 0.49],
    [0.123, -0.052, -0.153, -0.099, -0.19, -0.287, 0.434],
    [0.266, -0.131, -0.021, -0.115, 0.012, -0.248, 0.299],
    [0.454, -0.047, 0.031, -0.079, 0.054, -0.119, 0.079],
    [0.655, 0.008, -0.014, 0.009, -0.016, 0.025, -0.032],
    [0.826, -0.004, 0.003, -0.011, 0.004, -0.006, 0.008],
    rest,
  ],
  // SG-9 pumps up from the hip with a wide muscular sweep.
  shotgun: [
    [0, -0.04, -0.54, 0.06, -0.78, -0.45, -0.74],
    [0.16, -0.09, -0.12, -0.03, -0.24, -0.22, -0.46],
    [0.34, -0.06, 0.04, -0.08, 0.08, -0.06, -0.21],
    [0.54, -0.01, 0.02, -0.03, 0.03, 0.02, -0.05],
    [0.74, 0.006, -0.006, 0.006, -0.012, -0.01, 0.016],
    rest,
  ],
  // RG-7 glides in level along the twin rails with an angled charge cant.
  railgun: [
    [0, 0.22, -0.52, -0.05, 0.42, 0.72, 0.56],
    [0.15, 0.09, -0.18, -0.08, 0.16, 0.48, 0.36],
    [0.32, -0.04, 0.02, -0.09, -0.04, 0.22, 0.18],
    [0.52, -0.02, 0.015, -0.035, 0.02, 0.05, 0.04],
    [0.74, 0.005, -0.005, 0.005, -0.01, -0.01, -0.01],
    rest,
  ],
  knife: [
    [0, 0.15, -0.58, 0, -0.4, 0.28, -0.55],
    [0.19, 0.07, -0.157, -0.02, -0.05, -0.076, -0.486],
    [0.382, -0.04, 0.03, -0.029, 0.037, -0.142, 0.17],
    [0.62, 0.012, -0.008, 0.004, -0.043, 0.036, -0.046],
    rest,
  ],
  hands: [
    [0, 0, -0.31, 0, -0.28, 0, 0.01],
    [0.36, 0, 0.013, -0.022, 0.025, 0, 0.04],
    [0.615, 0, -0.012, 0.006, -0.018, 0, -0.015],
    rest,
  ],
};
const catches = {
  pistol: [
    [0, -0.271, -0.176, -0.073, -0.51, 0.497, 0.625],
    [0.28, -0.162, -0.043, -0.081, -0.26, 0.405, 0.38],
    [0.57, -0.019, 0.011, -0.019, 0.056, 0.068, 0.04],
    [0.73, 0.004, -0.002, 0, -0.014, -0.024, -0.04],
    rest,
  ],
  rifle: [
    [0, -0.118, -0.147, 0.253, -0.28, 0.61, -0.32],
    [0.23, -0.071, -0.025, 0.132, -0.098, 0.22, -0.155],
    [0.495, 0.005, 0.006, -0.018, 0.04, -0.046, 0.041],
    [0.724, -0.005, -0.002, 0.006, -0.013, 0.03, -0.014],
    rest,
  ],
  marksman: [
    [0, -0.163, -0.066, -0.121, -0.451, 0.413, -0.314],
    [0.275, -0.063, 0.021, -0.037, 0.087, 0.165, 0.314],
    [0.57, -0.003, 0.005, 0.009, 0.034, 0.034, 0.067],
    rest,
  ],
  sniper: [
    [0, 0.201, -0.142, 0.062, -0.501, 0.207, -0.45],
    [0.223, 0.084, -0.055, 0.085, -0.176, 0.096, -0.268],
    [0.497, 0.002, 0.005, -0.009, 0.031, -0.063, 0.032],
    [0.683, -0.005, -0.003, 0.003, -0.026, 0.012, -0.018],
    rest,
  ],
  shotgun: [
    [0, -0.08, -0.12, 0.14, -0.34, 0.42, -0.28],
    [0.26, -0.05, -0.02, 0.08, -0.12, 0.18, -0.11],
    [0.54, 0.004, 0.004, -0.01, 0.03, -0.03, 0.02],
    rest,
  ],
  railgun: [
    [0, -0.14, -0.09, -0.08, -0.4, 0.36, -0.34],
    [0.26, -0.05, 0.01, -0.02, -0.1, 0.14, -0.1],
    [0.55, 0.003, 0.003, 0.004, 0.02, -0.02, 0.02],
    rest,
  ],
};
export function animateDraw(root, t, aim, reload, shotAge) {
  if (t >= 1) return;
  const { id, leftHand, rightHand } = root.userData;
  // A buffered shot can interrupt follow-through, but keep a continuous
  // hand pose across that first frame and let recoil take over.
  const weight =
    (1 - smoothstep(aim, 0.08, 0.64)) *
    (1 - smoothstep(reload, 0, 0.083)) *
    (shotAge === Infinity ? 1 : 1 - smoothstep(shotAge, 0, 0.031));
  travel(root, draws[id], t, weight);
  const track = catches[id];
  if (!track) {
    leftHand.position.y -= 0.127 * (1 - smoothstep(t, 0.08, 0.55));
    leftHand.rotation.z += 0.39 * (1 - smoothstep(t, 0.1, 0.61));
    return;
  }
  const active = id === 'sniper' ? rightHand : leftHand;
  travel(active, track, t, weight);
  const release = weight * (1 - smoothstep(t, 0.19, id === 'pistol' ? 0.67 : 0.537));
  if (release > 0) {
    const grip = active.userData.digits;
    poseFingers(
      active,
      lerp(grip.open, 0.68, release),
      lerp(grip.spread, 0.62, release),
      lerp(grip.point, 0.37, release),
      lerp(grip.flex, 0.85, release),
    );
  }
}

// Start the exit from the last rendered pose, even midway through another
// draw, melee action or reload. No duplicate hands or jump back to idle.
export function lowerPose(root, origin, t) {
  const { id, leftHand, rightHand, trail, flash } = root.userData;
  const blade = id === 'knife';
  const fall = smoothstep(t, 0, 1);
  root.position.copy(origin.position);
  root.rotation.copy(origin.rotation);
  const side = id === 'marksman' || id === 'sniper' ? -1 : 1;
  root.position.x += fall * (blade ? 0.206 : id === 'hands' ? 0 : 0.122 * side);
  root.position.y -= fall * (blade ? 0.765 : 0.69);
  root.rotation.x -= fall * (blade ? 0.22 : 0.61);
  root.rotation.z -= fall * (blade ? 0.76 : id === 'hands' ? 0.09 : 0.39 * side);
  flash.visible = false;
  if (trail) trail.visible = false;
  alignCuff(root, leftHand);
  alignCuff(root, rightHand);
}

// The hand and camera use the same continuous aim signal. Curvature and
// cant vanish at the endpoints, so the final reticle stays exactly centered.
const arcs = {
  pistol: [-0.037, 0.031, 0.035, 0.106, 0.047, -0.198],
  rifle: [0.018, -0.019, -0.024, -0.048, 0.112, -0.142],
  marksman: [-0.018, 0.024, -0.048, 0.046, 0.073, 0.184],
  sniper: [0.025, -0.032, -0.038, -0.055, -0.058, 0.091],
  shotgun: [-0.024, -0.014, 0.022, 0.062, -0.064, -0.165],
  railgun: [0.022, 0.022, -0.036, -0.042, 0.088, 0.148],
};
export function aimPose(root, aim, time, motion) {
  const { id, aimY } = root.userData;
  const small = id === 'pistol';
  // Center the lens before the circular aperture opens.
  const a = id === 'sniper' ? smoothstep(aim, 0, 0.58) : aim;
  const curve = 4 * a * (1 - a);
  const [x, y, z, pitch, yaw, roll] = arcs[id];
  const bob = motion * (1 - a);
  root.position.set(
    lerp(0.26, 0, a) + x * curve + Math.sin(time * 9.5) * 0.009 * bob,
    lerp(small ? -0.178 : -0.212, aimY, a) + y * curve + Math.abs(Math.cos(time * 9.5)) * 0.012 * bob,
    lerp(small ? -0.715 : -0.68, small ? -0.55 : -0.56, a) + z * curve,
  );
  root.rotation.set(
    Math.sin(time * 1.5) * 0.0015 * (1 - a) + pitch * curve,
    Math.sin(time * 4.75) * 0.003 * bob + yaw * curve,
    Math.cos(time * 9.5) * 0.012 * bob + roll * curve,
    'YXZ',
  );
}

// Follow-through has its own clock. These accents may outlast the quick
// draw, but never hold up the next input or move the gameplay camera.
function pulse(age, start, peak, end) {
  return smoothstep(age, start, peak) * (1 - smoothstep(age, peak, end));
}
const settles = {
  pistol: [0.035, -0.19, 0.19, 0.26],
  rifle: [-0.026, 0.115, -0.138, 0.32],
  marksman: [0.024, -0.105, 0.204, 0.36],
  sniper: [-0.034, 0.15, -0.095, 0.4],
  shotgun: [-0.038, -0.14, 0.17, 0.34],
  railgun: [0.03, 0.14, -0.165, 0.38],
};
export function equipGesture(root, age, from, aim, reload, shotAge, melee, gait) {
  if (!Number.isFinite(age) || age <= 0) return;
  const { id, leftHand: left, rightHand: right } = root.userData;
  const free =
    (1 - smoothstep(aim, 0, 0.36)) *
    (1 - smoothstep(reload, 0, 0.07)) *
    (shotAge === Infinity ? 1 : 1 - smoothstep(shotAge, 0, 0.05)) *
    (1 - smoothstep(melee, 0, 0.12)) *
    (1 - (gait?.sprint || 0));
  if (free <= 0) return;
  const quicker = from === 'knife';
  if (settles[id]) {
    const [slide, yaw, roll, duration] = settles[id];
    const t = age / (duration * (quicker ? 0.79 : 1));
    if (t >= 1) return;
    const sweep = (pulse(t, 0.06, 0.35, 0.72) - 0.15 * pulse(t, 0.54, 0.74, 1)) * free;
    root.position.x += slide * sweep;
    root.position.y += 0.018 * sweep;
    root.rotation.y += yaw * sweep;
    root.rotation.z += roll * sweep;
    const hand = id === 'sniper' ? right : left;
    const rollIn = pulse(t, 0.01, 0.24, 0.68) * free;
    hand.rotation.z += (quicker ? -0.41 : 0.32) * rollIn;
    hand.rotation.x -= 0.166 * rollIn;
    hand.position.y -= 0.023 * rollIn;
    return;
  }
  if (id === 'knife') {
    const lift = pulse(age, 0.04, 0.145, 0.32) * free;
    left.rotation.z += 0.51 * lift;
    left.position.y += 0.037 * lift;
    poseFingers(left, 0.47 * lift, 0.65 * lift, 0.16 * lift, 0.61 * lift);
    return;
  }
  // Bring the knuckles together, then let each wrist spring back to
  // guard on a separate beat. With empty hands a quiet idle flex follows.
  const beat = pulse(age, 0.035, 0.165, 0.355) * free;
  const idle = age > 2 ? (age - 2) % 6.6 : -1;
  for (const hand of [left, right]) {
    const sign = hand === left ? -1 : 1;
    const t = age - (sign === 1 ? 0.035 : 0);
    const settle = pulse(t, 0.185, 0.32, 0.46) * free;
    const flex =
      (pulse(t, 0.025, 0.084, 0.159) * 0.6 +
        pulse(idle, sign < 0 ? 0.15 : 0.46, sign < 0 ? 0.46 : 0.76, sign < 0 ? 0.83 : 1.15) *
          0.44 *
          (1 - (gait?.stride || 0))) *
      free;
    hand.position.x -= sign * (0.151 * beat - 0.022 * settle);
    hand.position.y += 0.041 * beat - 0.015 * settle + 0.055 * flex;
    hand.position.z += sign * (-0.035 * beat);
    hand.rotation.z += sign * (0.86 * beat - 0.16 * settle - 0.46 * flex);
    hand.rotation.x += 0.26 * beat + 0.42 * flex;
    poseFingers(hand, flex, flex * 0.9, 0.19 * flex, flex);
  }
}
