import { Euler, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { clamp } from './physics.js';
import { travel } from './motion.js';
import { poseFingers } from './gloves.js';

// All tracks use the same normalized clock as game ammo and sound. Angles
// are unwrapped, so a full revolution of the DMR disc is never interpolated
// backwards. Each row is time, translation XYZ, and rotation XYZ.
const rest = [0, 0, 0, 0, 0, 0, 0],
  finish = [1, 0, 0, 0, 0, 0, 0];

const rotation = new Euler(0, 0, 0, 'YXZ'),
  grip = new Quaternion(),
  offset = new Vector3();
const depleted = new MeshStandardMaterial({ color: 0x234151, roughness: 0.5, metalness: 0.4 });
function ramp(t, start, end) {
  const u = clamp((t - start) / (end - start), 0, 1);
  return u * u * (3 - 2 * u);
}
const windowed = (t, a, b, c, d) => ramp(t, a, b) * (1 - ramp(t, c, d));

function grasp(hand, part, local, weight) {
  if (!weight) return;
  offset.fromArray(local).applyQuaternion(part.quaternion).add(part.position);
  rotation.set(local[3], local[4], local[5], 'YXZ');
  grip.setFromEuler(rotation).premultiply(part.quaternion);
  hand.position.lerp(offset, weight);
  hand.quaternion.slerp(grip, weight);
}

// A separate dimmed mesh can fall out of frame while the hand brings up a
// fresh illuminated cell. Share all baked geometry and allocate once.
function exchange(root, t, outPath, inPath, dim = true) {
  const d = root.userData,
    cell = d.magazine;
  if (!d.spent) {
    const spent = (d.spent = cell.clone());
    spent.name = d.id + '-depleted';
    if (dim) {
      spent.traverse((m) => {
        if (m.isMesh && m.material.emissive?.getHex()) m.material = depleted;
      });
    }
    root.add(spent);
  }
  const old = d.spent;
  old.visible = t >= outPath[0][0] && t < outPath.at(-1)[0];
  old.position.copy(cell.userData.basePosition);
  old.rotation.set(0, 0, 0);
  if (old.visible) travel(old, outPath, t);
  cell.visible = t < outPath[0][0] || t >= inPath[0][0];
  if (t >= inPath[0][0]) travel(cell, inPath, t);
  return old;
}

// P-12. One-handed flick with a separate falling piece. The returning
// palm cups the base, rebounds and folds back onto the other glove.
const pistolBody = [
  rest,
  [0.09, -0.029, 0.036, 0.019, 0.025, 0.13, -0.07],
  [0.18, -0.124, 0.203, 0.067, 0.253, 0.77, -0.71],
  [0.29, -0.108, 0.217, 0.046, 0.159, 0.69, -0.56],
  [0.465, -0.105, 0.204, 0.048, 0.147, 0.75, -0.62],
  [0.6, -0.121, 0.192, 0.067, 0.118, 0.82, -0.61],
  [0.66, -0.102, 0.227, 0.084, 0.162, 0.79, -0.51],
  [0.736, -0.114, 0.186, 0.083, 0.086, 0.707, -0.48],
  [0.789, -0.121, 0.169, 0.084, 0.177, 0.54, -0.31],
  [0.922, 0.002, -0.009, -0.017, -0.034, -0.026, 0.023],
  finish,
];
const pistolOut = [
  [0.18, 0, 0, 0, 0, 0, 0],
  [0.235, -0.005, -0.085, 0.018, 0.065, 0, -0.03],
  [0.33, -0.036, -0.284, 0.024, 0.68, -0.37, -0.27],
  [0.5, -0.087, -0.98, 0.037, 2.63, -0.93, -1.14],
];
const pistolIn = [
  [0.29, -0.356, -0.62, -0.115, -0.61, 0.31, -0.29],
  [0.409, -0.183, -0.256, -0.101, -0.34, 0.22, -0.35],
  [0.537, -0.019, -0.126, -0.004, -0.09, 0, -0.04],
  [0.64, 0, 0, 0, 0, 0, 0],
];
const pistolHand = [
  rest,
  [0.145, -0.102, -0.085, 0.055, -0.22, 0.24, -0.42],
  [0.244, -0.244, -0.328, 0.005, -0.34, 0.56, -0.98],
  [0.301, -0.374, -0.589, -0.042, -0.24, 0.62, -1.22],
  [0.49, -0.121, -0.27, 0.12, 0.05, 0.58, -1.16],
  [0.64, 0.002, -0.128, 0.048, 0.05, 0.62, -1.12],
  [0.73, -0.086, -0.124, 0.06, -0.04, 0.44, -0.78],
  [0.82, -0.048, -0.058, 0.022, -0.1, 0.2, -0.36],
  [0.949, 0.006, 0.003, 0, 0.03, 0.035, -0.04],
  finish,
];
const pistolGrip = [-0.044, -0.046, 0.022, -0.035, -0.733, 0.2];
function sidearm(root, t) {
  const { leftHand: left, rightHand: right, magazine: cell, slide } = root.userData;
  travel(root, pistolBody, t);
  exchange(root, t, pistolOut, pistolIn);
  travel(left, pistolHand, t);
  grasp(left, cell, pistolGrip, windowed(t, 0.291, 0.36, 0.65, 0.738));
  const release = windowed(t, 0.012, 0.119, 0.18, 0.32);
  const press = windowed(t, 0.65, 0.725, 0.798, 0.94);
  poseFingers(
    left,
    release * 0.82 + press * 0.52,
    release * 0.65 + press * 0.45,
    0.18 * press,
    release + 0.68 * press,
  );
  poseFingers(
    right,
    0,
    0,
    0.41 * windowed(t, 0.07, 0.19, 0.713, 0.873),
    0.57 * windowed(t, 0.093, 0.162, 0.22, 0.395),
  );
  slide.position.z += 0.046 * windowed(t, 0.13, 0.214, 0.747, 0.797);
}

// AR-30. Follow the longer cell with a closed grip. Let it tumble away,
// turn the wrist over the new block, then reach forward with the index.
const rifleBody = [
  rest,
  [0.073, -0.023, -0.012, -0.036, -0.031, 0.068, -0.07],
  [0.184, -0.113, 0.119, -0.114, 0.129, 0.526, -0.676],
  [0.237, -0.118, 0.137, -0.118, 0.15, 0.57, -0.74],
  [0.37, -0.076, 0.112, -0.075, 0.084, 0.696, -0.67],
  [0.515, -0.123, 0.132, -0.066, 0.033, 0.57, -0.576],
  [0.619, -0.117, 0.114, -0.097, 0.063, 0.624, -0.643],
  [0.68, -0.085, 0.149, -0.067, 0.105, 0.629, -0.597],
  [0.743, -0.097, 0.115, -0.074, 0.066, 0.653, -0.56],
  [0.82, -0.083, 0.088, -0.098, 0.071, 0.504, -0.352],
  [0.938, 0.006, -0.01, -0.017, -0.022, 0.045, 0.038],
  finish,
];
const rifleOut = [
  [0.21, 0, 0, 0, 0, 0, 0],
  [0.291, 0, -0.13, 0.01, -0.11, 0, 0],
  [0.35, -0.085, -0.242, -0.01, -0.34, -0.236, -0.35],
  [0.44, -0.295, -0.458, -0.21, -0.98, -1.84, -1.73],
  [0.62, -0.592, -1.64, -0.27, -2.73, -4.14, -3.14],
];
const rifleIn = [
  [0.412, -0.11, -0.924, 0.272, -0.65, 0.5, -0.62],
  [0.51, -0.077, -0.362, 0.133, -0.46, 0.33, -0.215],
  [0.597, -0.013, -0.168, 0.025, -0.162, 0.022, -0.031],
  [0.665, 0, 0, 0, 0, 0, 0],
];
const rifleHand = [
  rest,
  [0.094, -0.095, -0.032, 0.068, -0.88, 1.24, -0.46],
  [0.191, -0.049, -0.088, 0.21, -0.91, 1.7, -0.86],
  [0.325, -0.069, -0.214, 0.206, -1.195, 1.62, -1.19],
  [0.4, -0.164, -0.383, 0.306, -1.645, 1.91, -1.714],
  [0.448, -0.137, -0.619, 0.386, -1.724, 2.017, -1.444],
  [0.596, -0.027, -0.206, 0.241, -1.022, 1.638, -1.42],
  [0.692, -0.041, -0.084, 0.241, -1.059, 1.66, -1.08],
  [0.76, -0.135, -0.022, 0.345, -0.87, 1.83, -0.98],
  [0.813, -0.102, 0.04, 0.402, -1.12, 1.32, -0.72],
  [0.857, -0.115, 0.0, 0.339, -0.85, 1.15, -0.62],
  [0.954, -0.02, -0.022, 0.046, -0.12, 0.28, -0.14],
  finish,
];
const rifleGrip = [-0.057, -0.073, 0.024, 0.037, -1.05, -0.21];
function automatic(root, t) {
  const { leftHand: left, rightHand: right, magazine: cell, slide } = root.userData;
  travel(root, rifleBody, t);
  const old = exchange(root, t, rifleOut, rifleIn);
  travel(left, rifleHand, t);
  grasp(left, old, rifleGrip, windowed(t, 0.096, 0.193, 0.337, 0.393));
  grasp(left, cell, rifleGrip, windowed(t, 0.423, 0.5, 0.678, 0.758));
  const release = windowed(t, 0.007, 0.091, 0.105, 0.18) + windowed(t, 0.32, 0.37, 0.406, 0.47);
  const tap = windowed(t, 0.694, 0.797, 0.829, 0.922);
  poseFingers(
    left,
    0.72 * release + 0.34 * tap,
    0.67 * release + 0.46 * tap,
    tap,
    0.88 * release + 0.62 * tap,
  );
  poseFingers(
    right,
    0,
    0,
    0.28 * windowed(t, 0.1, 0.24, 0.726, 0.862),
    0.33 * windowed(t, 0.15, 0.223, 0.27, 0.416),
  );
  slide.position.x += 0.017 * windowed(t, 0.778, 0.811, 0.818, 0.856);
}

// DMR-14. An outward quarter-turn releases the disc. It spins freely
// between two open-hand poses, then docks under the returning palm.
const discBody = [
  rest,
  [0.103, -0.119, 0.079, -0.046, -0.075, 0.455, 0.27],
  [0.182, -0.103, 0.129, -0.062, -0.071, 0.739, 0.398],
  [0.255, -0.088, 0.073, -0.034, -0.108, 0.788, 0.327],
  [0.365, -0.033, 0.057, -0.046, -0.06, 0.715, 0.183],
  [0.504, -0.04, 0.09, -0.076, 0.037, 0.652, 0.129],
  [0.606, -0.063, 0.093, -0.046, -0.067, 0.725, 0.24],
  [0.703, -0.102, 0.078, -0.038, -0.116, 0.778, 0.295],
  [0.741, -0.067, 0.052, -0.051, -0.103, 0.753, 0.375],
  [0.838, -0.082, 0.107, -0.03, -0.05, 0.611, 0.21],
  [0.953, 0.007, -0.005, 0.014, 0.018, -0.014, -0.053],
  finish,
];
const orbit = [
  [0, 0, 0, 0, 0, 0, 0],
  [0.152, 0, 0, 0, 0, 0, 0],
  [0.205, 0, 0, 0, -0.71, 0, 0],
  [0.262, -0.09, 0.002, -0.023, -0.83, -0.101, 0.155],
  [0.335, -0.198, -0.03, -0.111, -0.44, -0.153, 0.177],
  [0.44, -0.33, 0.125, -0.247, 2.52, 0.633, -0.23],
  [0.481, -0.329, 0.138, -0.241, 4.46, 0.685, -0.354],
  [0.565, -0.264, 0.043, -0.169, 5.79, 0.096, -0.122],
  [0.624, -0.21, -0.024, -0.108, 5.89, -0.031, 0.106],
  [0.719, 0, 0, 0, 5.562, 0, 0],
  [0.835, 0, 0, 0, Math.PI * 2, 0, 0],
  [0.89, 0, 0, 0, Math.PI * 2, 0, 0],
  [1, 0, 0, 0, Math.PI * 2, 0, 0],
];
const discHand = [
  rest,
  [0.093, -0.142, 0.042, 0.14, -0.62, 0.92, -0.54],
  [0.193, -0.144, 0.027, 0.185, -1.313, 1.775, -0.82],
  [0.324, -0.281, -0.013, 0.135, -0.987, 1.277, -0.443],
  [0.421, -0.387, -0.026, -0.016, -1.45, 2.188, -1.67],
  [0.47, -0.398, 0.012, -0.01, -1.437, 2.216, -2.01],
  [0.565, -0.369, 0.028, 0.021, -0.96, 1.574, -1.14],
  [0.588, -0.33, 0.032, 0.063, -0.934, 1.813, -1.11],
  [0.733, -0.147, -0.002, 0.185, -0.825, 1.572, -0.703],
  [0.851, -0.126, 0.04, 0.189, -0.84, 1.656, -1.29],
  [0.919, -0.135, 0.0, 0.105, -0.72, 0.98, -0.78],
  finish,
];
const discGrip = [-0.038, -0.041, -0.032, 0.04, -1.281, 0.27];
function marksman(root, t) {
  const { leftHand: left, rightHand: right, magazine: disc, slide } = root.userData;
  travel(root, discBody, t);
  travel(disc, orbit, t);
  travel(left, discHand, t);
  const grip = windowed(t, 0.065, 0.146, 0.286, 0.355) + windowed(t, 0.537, 0.606, 0.824, 0.905);
  grasp(left, disc, discGrip, grip);
  const lift = windowed(t, 0.354, 0.426, 0.477, 0.55);
  const release =
    windowed(t, 0.015, 0.084, 0.09, 0.171) +
    windowed(t, 0.311, 0.38, 0.502, 0.579) +
    windowed(t, 0.828, 0.896, 0.908, 0.976);
  poseFingers(left, 0.61 * release + 0.099 * grip, 0.77 * release, 0.23 * lift, 0.77 * release + 0.13 * grip);
  poseFingers(right, 0, 0, 0.36 * windowed(t, 0.06, 0.157, 0.805, 0.94), 0.18 * grip);
  slide.position.z += 0.049 * windowed(t, 0.173, 0.255, 0.795, 0.843);
}

// SR-1. The forward hand takes the weight, freeing the right wrist.
// A long roll exposes the violet module before a separate closing gesture.
const scopeBody = [
  rest,
  [0.085, -0.07, -0.02, -0.046, 0.015, -0.063, 0.18],
  [0.188, -0.24, 0.074, -0.138, 0.119, -0.377, 0.86],
  [0.273, -0.284, 0.108, -0.155, 0.186, -0.503, 0.925],
  [0.372, -0.317, 0.083, -0.144, 0.154, -0.441, 0.933],
  [0.508, -0.29, 0.075, -0.151, 0.107, -0.378, 0.776],
  [0.626, -0.314, 0.083, -0.127, 0.135, -0.472, 0.933],
  [0.71, -0.296, 0.085, -0.118, 0.158, -0.471, 0.965],
  [0.736, -0.312, 0.057, -0.147, 0.087, -0.52, 0.93],
  [0.805, -0.277, 0.088, -0.125, 0.068, -0.41, 0.68],
  [0.865, -0.21, 0.075, -0.094, 0.041, -0.285, 0.531],
  [0.956, 0.006, 0.006, 0.013, -0.03, 0.017, -0.033],
  finish,
];
const coreOut = [
  [0.2, 0, 0, 0, 0, 0, 0],
  [0.268, 0.108, 0, 0.01, 0.03, 0.033, -0.027],
  [0.376, 0.211, -0.141, 0.05, -0.262, 0.313, -0.483],
  [0.481, 0.178, -0.427, -0.026, -1.98, 0.624, -1.205],
  [0.61, -0.422, -1.086, -0.1, -4.3, 0.836, -2.2],
];
const coreIn = [
  [0.456, -0.274, -0.882, 0.31, 0.71, -0.59, -0.27],
  [0.566, 0.089, -0.307, 0.172, 0.56, -0.319, -0.59],
  [0.652, 0.117, -0.045, 0.034, 0.118, -0.113, -0.101],
  [0.72, 0, 0, 0, 0, 0, 0],
];
const scopeHand = [
  rest,
  [0.102, 0.087, -0.021, 0.06, -0.07, -0.46, 0.96],
  [0.172, 0.15, 0.091, -0.108, 0.116, -0.603, 1.03],
  [0.28, 0.185, 0.087, -0.1, 0.2, -0.667, 0.653],
  [0.367, 0.293, -0.057, -0.056, -0.347, -0.779, 0.771],
  [0.448, 0.136, -0.305, 0.013, -0.187, -1.02, 0.497],
  [0.51, -0.048, -0.485, 0.086, 0.314, -1.098, 0.633],
  [0.612, 0.197, -0.009, -0.038, 0.532, -0.99, 0.549],
  [0.73, 0.141, 0.069, -0.106, 0.2, -0.571, 0.713],
  [0.786, 0.184, 0.104, 0.04, -0.303, -0.644, 1.227],
  [0.849, 0.116, 0.069, 0.047, -0.56, -0.92, 0.67],
  [0.879, 0.099, 0.049, 0.0, -0.48, -0.994, 0.57],
  [0.935, 0.08, -0.035, 0.041, -0.24, -0.55, 0.42],
  finish,
];
const coreGrip = [0.058, -0.044, 0.046, -0.07, 0.96, -0.35];
function precision(root, t) {
  const { leftHand: left, rightHand: right, magazine: cell, slide } = root.userData;
  travel(root, scopeBody, t);
  const old = exchange(root, t, coreOut, coreIn);
  travel(right, scopeHand, t);
  grasp(right, old, coreGrip, windowed(t, 0.099, 0.181, 0.365, 0.428));
  grasp(right, cell, coreGrip, windowed(t, 0.473, 0.549, 0.726, 0.781));
  const release = windowed(t, 0.031, 0.116, 0.124, 0.197) + windowed(t, 0.343, 0.411, 0.45, 0.522);
  const close = windowed(t, 0.728, 0.796, 0.867, 0.94);
  poseFingers(
    right,
    0.72 * release + 0.61 * close,
    0.69 * release + 0.46 * close,
    0.35 * close,
    0.82 * release + 0.74 * close,
  );
  const brace = windowed(t, 0.008, 0.144, 0.839, 0.966);
  left.position.z += 0.038 * brace;
  left.rotation.z -= 0.24 * brace;
  poseFingers(left, 0.1 * brace, 0.12 * brace, 0, 0.29 * brace);
  slide.position.z += 0.085 * windowed(t, 0.112, 0.202, 0.795, 0.855);
  slide.rotation.x += 0.38 * windowed(t, 0.109, 0.159, 0.842, 0.881);
}

// SG-9. Heavy pump-action breaching shotgun reload:
// Cants sharp right-side-up/left-exposed -> left hand plucks TWO crimson-brass 12ga shell pairs
// directly from the side-saddle and thumbs them UP into the beveled underside loading gate
// (`CLACK-SHUCK!`, `CLACK-SHUCK!`) -> levels out -> hard 2-hand pump rack (`CH-CHK!`)!
const sgBody = [
  rest,
  [0.08, -0.04, 0.02, -0.02, -0.04, 0.14, 0.24],
  [0.19, -0.08, 0.08, -0.05, 0.06, 0.28, 0.74],
  [0.34, -0.07, 0.09, -0.04, 0.09, 0.31, 0.78],
  [0.48, -0.08, 0.08, -0.05, 0.05, 0.29, 0.74],
  [0.62, -0.07, 0.09, -0.03, 0.11, 0.28, 0.72],
  [0.74, -0.04, 0.05, -0.02, 0.04, 0.08, 0.18],
  [0.82, -0.02, 0.03, -0.01, 0.08, 0.02, 0.08],
  [0.9, -0.01, 0.01, 0.01, -0.05, -0.01, -0.03],
  finish,
];
const sgShell1 = [
  [0.16, 0, 0, 0, 0, 0, 0],
  [0.24, -0.06, -0.09, -0.02, 0.2, 0, 0.32],
  [0.33, 0.065, -0.048, -0.1, 1.38, 0.05, 0.08],
  [0.38, 0.072, -0.016, -0.108, 1.54, 0, 0],
];
const sgShell2 = [
  [0.38, -0.04, -0.11, 0.02, 0.15, 0, 0.2],
  [0.46, -0.06, -0.08, -0.02, 0.24, 0, 0.32],
  [0.54, 0.065, -0.048, -0.1, 1.38, 0.05, 0.08],
  [0.6, 0.072, -0.016, -0.108, 1.54, 0, 0],
  [0.68, 0.01, -0.01, -0.02, 0.22, 0, 0],
  [0.74, 0, 0, 0, 0, 0, 0],
];
const sgHand = [
  rest,
  [0.1, -0.09, -0.04, 0.12, -0.25, 0.45, -0.25],
  [0.19, -0.12, -0.03, 0.26, -0.42, 0.92, -0.58],
  [0.27, -0.11, -0.07, 0.28, -0.35, 1.15, -0.78],
  [0.35, -0.02, -0.05, 0.22, -0.22, 1.05, -0.72],
  [0.44, -0.12, -0.06, 0.28, -0.38, 1.12, -0.76],
  [0.56, -0.02, -0.04, 0.22, -0.24, 1.04, -0.7],
  [0.67, -0.06, -0.05, 0.12, -0.18, 0.62, -0.4],
  [0.74, -0.01, -0.01, 0.04, -0.08, 0.12, -0.08],
  [0.82, 0, -0.01, 0.108, -0.14, 0.06, 0.04],
  [0.89, 0, 0, 0.02, -0.02, 0.01, 0],
  finish,
];
const sgGrip = [-0.04, -0.048, 0.02, 0.08, -0.82, 0.24];
function scatter(root, t) {
  const { leftHand: left, rightHand: right, magazine: cell, slide, bolt } = root.userData;
  travel(root, sgBody, t);
  const pair1 = exchange(root, t, sgShell1, sgShell2, false);
  travel(left, sgHand, t);
  grasp(left, pair1, sgGrip, windowed(t, 0.18, 0.24, 0.33, 0.37) * 0.65);
  grasp(left, cell, sgGrip, windowed(t, 0.42, 0.48, 0.56, 0.61) * 0.65);
  const load = windowed(t, 0.14, 0.2, 0.34, 0.39) + windowed(t, 0.39, 0.45, 0.57, 0.62);
  const rack = windowed(t, 0.75, 0.81, 0.85, 0.92);
  poseFingers(
    left,
    0.66 * load + 0.34 * rack,
    0.58 * load + 0.3 * rack,
    0.35 * load,
    0.76 * load + 0.58 * rack,
  );
  poseFingers(right, 0, 0, 0.3 * windowed(t, 0.1, 0.22, 0.74, 0.88), 0.26 * load);
  slide.position.z += 0.108 * rack;
  if (bolt) bolt.position.z += 0.098 * rack;
}

// RG-7. Experimental electromagnetic railgun reload:
// Cants rightward to spotlight the left-flank cylindrical Cryo-Capacitor Core while twin split
// rails spread apart and side radiator cowls flare wide open -> left hand twists 90°, ejects
// the depleted cylinder laterally to -X, hoists a fresh emerald-cyan core from below, twists it
// into magnetic lock -> palm-slaps housing as rails & radiator cowls SNAP SHUT!
const rgBody = [
  rest,
  [0.09, 0.04, 0.02, -0.02, 0.06, 0.18, -0.22],
  [0.2, 0.09, 0.04, -0.04, 0.12, 0.44, -0.58],
  [0.34, 0.1, 0.05, -0.03, 0.1, 0.48, -0.62],
  [0.48, 0.09, 0.03, -0.04, 0.11, 0.44, -0.56],
  [0.64, 0.08, 0.04, -0.02, 0.1, 0.4, -0.52],
  [0.74, 0.06, 0.03, -0.01, 0.04, 0.22, -0.34],
  [0.82, 0.02, 0.01, 0.01, -0.03, 0.06, -0.09],
  [0.92, -0.01, 0, 0, -0.01, -0.01, 0.02],
  finish,
];
const rgCoreOut = [
  [0.2, 0, 0, 0, 0, 0, 0],
  [0.28, -0.03, 0, 0, 0, 0, 1.45],
  [0.38, -0.17, -0.04, -0.02, 0.15, -0.18, 1.75],
  [0.52, -0.44, -0.52, 0.08, 0.9, -0.48, 2.45],
];
const rgCoreIn = [
  [0.4, -0.36, -0.52, 0.16, -0.28, 0.15, -1.7],
  [0.52, -0.16, -0.04, 0.03, -0.06, 0.04, -1.48],
  [0.61, -0.01, 0, 0, 0, 0, -1.42],
  [0.7, 0, 0, 0, 0, 0, 0],
];
const rgHand = [
  rest,
  [0.11, -0.09, 0.02, 0.1, -0.48, 0.62, -0.35],
  [0.21, -0.1, 0.08, 0.2, -0.82, 1.04, -0.62],
  [0.31, -0.14, 0.06, 0.18, -0.78, 1.08, -0.84],
  [0.41, -0.24, -0.12, 0.14, -0.72, 1.1, -0.95],
  [0.51, -0.22, -0.04, 0.22, -0.82, 1.08, -0.88],
  [0.62, -0.11, 0.08, 0.2, -0.82, 1.02, -0.72],
  [0.72, -0.08, 0.09, 0.18, -0.58, 0.88, -0.45],
  [0.8, -0.04, 0.04, 0.1, -0.32, 0.42, -0.18],
  [0.92, -0.01, 0.01, 0.02, -0.06, 0.08, -0.04],
  finish,
];
const rgGrip = [-0.048, -0.042, 0.012, 0.04, -1.04, 0.26];
function rail(root, t) {
  const {
    leftHand: left,
    rightHand: right,
    magazine: cell,
    slide,
    railLeft,
    railRight,
    ventLeft,
    ventRight,
  } = root.userData;
  travel(root, rgBody, t);
  const old = exchange(root, t, rgCoreOut, rgCoreIn);
  travel(left, rgHand, t);
  grasp(left, old, rgGrip, windowed(t, 0.2, 0.25, 0.34, 0.39) * 0.72);
  grasp(left, cell, rgGrip, windowed(t, 0.5, 0.55, 0.66, 0.71) * 0.72);
  const release = windowed(t, 0.04, 0.14, 0.16, 0.23) + windowed(t, 0.35, 0.41, 0.44, 0.51);
  const slap = windowed(t, 0.71, 0.76, 0.79, 0.86);
  const purge = windowed(t, 0.1, 0.22, 0.72, 0.84);
  poseFingers(
    left,
    0.72 * release + 0.54 * slap,
    0.66 * release + 0.42 * slap,
    0.26 * purge,
    0.86 * release + 0.52 * slap,
  );
  poseFingers(right, 0, 0, 0.34 * purge, 0.28 * windowed(t, 0.14, 0.24, 0.55, 0.7));
  slide.position.z += 0.082 * purge;
  if (railLeft && railRight) {
    railLeft.position.x -= 0.015 * purge;
    railRight.position.x += 0.015 * purge;
  }
  if (ventLeft && ventRight) {
    ventLeft.rotation.y -= 0.48 * purge;
    ventRight.rotation.y += 0.48 * purge;
  }
}

const animations = {
  pistol: sidearm,
  rifle: automatic,
  sniper: precision,
  marksman,
  shotgun: scatter,
  railgun: rail,
};
export function reloadWeight(t) {
  return t >= 0 ? windowed(t, 0, 0.12, 0.88, 1) : 0;
}

export function animateReload(root, t) {
  const data = root.userData;
  if (data.spent) data.spent.visible = false;
  data.magazine.visible = true;
  data.slide.rotation.set(0, 0, 0);
  if (t > 0 && t < 1) animations[data.id](root, t);
}
