import { clamp } from './physics.js';
const channels = new Float64Array(6);

// Shape-preserving Hermite interpolation. Matching tangents on unevenly
// spaced keys keep the wrist in motion through a sweeping arc. A reversal
// gets a soft stop rather than overshooting an intentional point of contact.
function tangent(a, b, c, i) {
  if (!a || !c) return 0;
  const before = (b[i] - a[i]) / (b[0] - a[0]),
    after = (c[i] - b[i]) / (c[0] - b[0]);
  return before * after > 0 ? (2 * before * after) / (before + after) : 0;
}
function sample(track, t) {
  let j = 1;
  while (j < track.length - 1 && t > track[j][0]) j++;
  const a = track[j - 1],
    b = track[j],
    dt = b[0] - a[0];
  const u = clamp((t - a[0]) / dt, 0, 1),
    h = u * u * (3 - 2 * u);
  for (let i = 1; i <= 6; i++) {
    const left = tangent(track[j - 2], a, b, i),
      right = tangent(a, b, track[j + 1], i);
    channels[i - 1] = a[i] + (b[i] - a[i]) * h + dt * u * (1 - u) * ((1 - u) * left - u * right);
  }
  return channels;
}
export function travel(obj, track, t, weight = 1) {
  const v = sample(track, t);
  obj.position.x += weight * v[0];
  obj.position.y += weight * v[1];
  obj.position.z += weight * v[2];
  obj.rotation.set(
    obj.rotation.x + weight * v[3],
    obj.rotation.y + weight * v[4],
    obj.rotation.z + weight * v[5],
    'YXZ',
  );
}
