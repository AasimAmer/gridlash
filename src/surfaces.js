// Intersect a box, optionally clipped by the inclined top of a ramp.
// Coordinates are arrays so this routine also works on server snapshots.
export function rayBox(origin, direction, min, max, slope) {
  let near = 0,
    far = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(direction[i]) < 1e-8) {
      if (origin[i] < min[i] || origin[i] > max[i]) return Infinity;
    } else {
      let a = (min[i] - origin[i]) / direction[i],
        b = (max[i] - origin[i]) / direction[i];
      if (a > b) [a, b] = [b, a];
      near = Math.max(near, a);
      far = Math.min(far, b);
      if (near > far) return Infinity;
    }
  }
  if (slope) {
    const i = slope.axis === 'x' ? 0 : 2;
    const offset = origin[1] - (origin[i] - slope.start) * slope.grade - (slope.padding || 0);
    const rate = direction[1] - direction[i] * slope.grade;
    if (rate < -1e-8) near = Math.max(near, -offset / rate);
    else if (rate > 1e-8) far = Math.min(far, -offset / rate);
    else if (offset > 0) return Infinity;
  }
  return near <= far ? near : Infinity;
}
