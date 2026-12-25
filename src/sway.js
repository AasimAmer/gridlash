import { MathUtils } from 'three';
import { poseFingers } from './gloves.js';
import { reloadWeight } from './reloads.js';

const { smoothstep } = MathUtils;
// Each carry pose offsets the hip pose in camera space. The stride lags
// behind the feet by a different amount for each loadout.
const carries = {
  pistol: { pose: [0.048, 0.041, -0.034, 0.35, 0.18, -0.34], weight: 0.88, lag: 0.08, swing: 0.044, adsSway: 0.36 },
  rifle: { pose: [-0.034, -0.026, -0.082, -0.075, 0.53, -0.41], weight: 1.15, lag: 0.34, swing: 0.036, adsSway: 0.34 },
  marksman: { pose: [-0.075, -0.064, -0.06, -0.111, 0.44, 0.326], weight: 1.1, lag: 0.25, swing: 0.04, adsSway: 0.3 },
  sniper: { pose: [0.036, -0.069, -0.114, -0.12, 0.32, -0.238], weight: 1.38, lag: 0.53, swing: 0.028, adsSway: 0.16 },
  shotgun: { pose: [-0.058, -0.044, -0.096, -0.14, 0.62, -0.52], weight: 1.24, lag: 0.41, swing: 0.034, adsSway: 0.32 },
  railgun: { pose: [0.064, -0.052, -0.122, -0.09, -0.44, 0.38], weight: 1.32, lag: 0.47, swing: 0.031, adsSway: 0.24 },
  knife: { weight: 0.92, lag: 0.09, swing: 0.026, adsSway: 0 },
  hands: { weight: 0.86, lag: 0, swing: 0.028, adsSway: 0 },
};

export function animateSway(root, g, aim, reload, draw, shotAge, melee) {
  if (!g) return;
  const { id, leftHand: left, rightHand: right } = root.userData;
  const { pose, weight, lag, swing, adsSway } = carries[id];
  const focus = id === 'sniper' ? smoothstep(aim, 0, 0.58) : aim;
  const activeGate = (1 - reloadWeight(reload)) * smoothstep(draw, 0.14, 0.87);
  if (activeGate <= 0) return;

  const free = (1 - focus) * activeGate;
  // Tactile ADS movement & look-inertia sway: stays controlled around the reticle while walking/strafing
  // in ADS, and smoothly returns to exact center when standing still!
  const swayGain = (1 - focus + focus * adsSway) * activeGate;
  const attack = melee > 0 ? smoothstep(melee, 0, 0.14) : 0;
  const idle = swayGain * (1 - attack);
  const travel = g.stride * idle;
  const phase = g.phase - lag;
  const side = Math.cos(phase),
    sweep = Math.sin(phase),
    bounce = -Math.cos(2 * phase - 0.46);
  const drift = weight * idle;

  // Weighty hipfire + controlled ADS movement bob, strafe cant, and turn-lag inertia.
  const lateral = g.swayX * 1.48 - 0.034 * g.lagX - 0.022 * g.lateral;
  const vertical = g.swayY * 1.42 + 0.0024 * g.duckSpeed - 0.044 * g.lift + 0.96 * g.dip;
  root.position.x += lateral * drift + 0.023 * side * travel;
  root.position.y += vertical * drift + 0.018 * bounce * travel + 0.016 * g.duck * free * (1 - attack);
  root.position.z +=
    (0.072 * g.lagZ + 0.022 * g.drive - 0.032 * g.air + 0.024 * g.duck * (1 - focus)) * drift -
    0.015 * sweep * travel;
  root.rotation.x += (vertical * 1.18 - 0.078 * g.air - 0.038 * g.lagZ) * drift + 0.025 * bounce * travel;
  root.rotation.y += (-g.swayX * 2.15 + 0.088 * g.lagX + 0.056 * g.lateral) * drift + 0.042 * sweep * travel;
  root.rotation.z +=
    (g.swayX * 2.75 - 0.118 * g.lateral - 0.115 * g.lagX + 0.054 * g.duck * (1 - focus)) * drift -
    0.054 * side * travel;

  const slide = (g.slide || 0) * free * (1 - attack);
  root.position.y -= 0.048 * slide;
  root.rotation.z -= 0.28 * slide;
  root.rotation.y += 0.13 * slide;

  if (free <= 0) return;
  const ready = 1 - smoothstep(shotAge, 0, 0.036) + smoothstep(shotAge, 0.095, 0.16);
  const sprint = g.sprint * free * ready * (1 - attack);
  if (sprint <= 0) return;

  const pump = sweep * sprint,
    beat = bounce * sprint;
  root.position.x += swing * side * sprint;
  root.position.y += 0.022 * beat;
  root.position.z += 0.022 * pump;
  root.rotation.x += 0.038 * beat;
  root.rotation.y -= 0.056 * pump;
  root.rotation.z += 0.072 * pump;
  if (pose) {
    root.position.x += pose[0] * sprint;
    root.position.y += pose[1] * sprint;
    root.position.z += pose[2] * sprint;
    root.rotation.x += pose[3] * sprint;
    root.rotation.y += pose[4] * sprint;
    root.rotation.z += pose[5] * sprint;
  }
  if (id === 'pistol') {
    // The free glove separates and pumps opposite the raised wrist.
    left.position.x -= 0.36 * sprint;
    left.position.y -= 0.27 * sprint + 0.051 * pump;
    left.position.z -= 0.09 * sprint - 0.073 * pump;
    left.rotation.z += 0.64 * sprint;
    left.rotation.y += 0.38 * sprint;
    const grip = left.userData.digits;
    poseFingers(
      left,
      grip.open + (0.28 - grip.open) * sprint,
      grip.spread + (0.39 - grip.spread) * sprint,
      grip.point * (1 - sprint),
      grip.flex + (0.43 - grip.flex) * sprint,
    );
    root.rotation.x += 0.098 * pump;
    root.position.z -= 0.05 * pump;
  } else if (id === 'knife') {
    left.position.y -= 0.037 * sprint + 0.055 * pump;
    left.position.z += 0.123 * pump;
    left.rotation.x -= 0.286 * pump;
    left.rotation.z += 0.33 * sprint;
    poseFingers(left, 0.41 * sprint, 0.28 * sprint, 0.18 * sprint, 0.29 * sprint);
  } else if (id === 'hands') {
    for (const hand of [left, right]) {
      const sign = hand === left ? -1 : 1;
      hand.position.y += -0.058 * sprint + 0.066 * sign * pump;
      hand.position.z -= 0.121 * sign * pump;
      hand.position.x -= 0.032 * sign * sprint + 0.024 * pump;
      hand.rotation.x += 0.32 * sign * pump;
      hand.rotation.z += sign * 0.24 * sprint;
      poseFingers(hand, 0.17 * sprint, 0.15 * sprint, 0, 0.11 * sprint);
    }
  } else if (id === 'rifle') {
    left.position.z += 0.048 * sprint;
    left.rotation.z += 0.14 * sprint;
  } else if (id === 'marksman') {
    left.position.z -= 0.043 * sprint;
    left.rotation.y += 0.22 * sprint;
  } else if (id === 'sniper') {
    left.position.z += 0.079 * sprint;
    left.rotation.z -= 0.225 * sprint;
    root.rotation.z -= 0.048 * beat;
  } else if (id === 'shotgun') {
    left.position.z += 0.062 * sprint;
    left.position.y -= 0.024 * sprint;
    left.rotation.z += 0.18 * sprint;
  } else if (id === 'railgun') {
    left.position.z -= 0.036 * sprint;
    left.rotation.y -= 0.18 * sprint;
  }
}

// Move the knife pivot before solving the hand, keeping their grip intact.
export function bladeRun(assembly, g, t, draw) {
  if (!g) return;
  const run = g.sprint * (1 - smoothstep(t, 0, 0.14)) * smoothstep(draw, 0.14, 0.87);
  const reach = run * Math.sin(g.phase - 0.09);
  assembly.position.x += 0.052 * run - 0.034 * reach;
  assembly.position.y += -0.054 * run + 0.044 * reach;
  assembly.position.z -= 0.13 * reach;
  assembly.rotation.x += -0.48 * run + 0.19 * reach;
  assembly.rotation.z += 0.62 * run + 0.26 * reach;
}
