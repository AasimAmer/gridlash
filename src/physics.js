import { rayBox } from './surfaces.js';
import { Box3, Ray, Vector3 } from 'three';

export const clamp = (x, a, b) => Math.max(a, Math.min(x, b));
export const damp = (x, target, rate, dt) => x + (target - x) * (1 - Math.exp(-rate * dt));
const ray = new Ray(),
  point = new Vector3(),
  delta = new Vector3();
const hurtbox = new Box3();
const rayOrigin = [0, 0, 0],
  rayDirection = [0, 0, 0],
  slopeMin = [0, 0, 0],
  slopeMax = [0, 0, 0];

// Lazy WeakMap cache flattens axis-aligned colliders into contiguous Float64Array slabs
// plus a 4m 2D CSR spatial grid for fast DDA ray marching (zero per-ray allocations!).
const colliderCache = new WeakMap();
const spatialCache = new WeakMap();
const navCache = new Map();
const RAY_CELL = 4.0;
const MOVE_CELL = 2.0;
const MOVE_PAD = 0.85;

function getCachedColliders(colliders) {
  let cached = colliderCache.get(colliders);
  if (cached && cached.length === colliders.length) return cached;
  const slopes = [];
  let aabbCount = 0;
  let gMinX = Infinity,
    gMinZ = Infinity,
    gMaxX = -Infinity,
    gMaxZ = -Infinity;
  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    if (b.slope) {
      slopes.push(b);
    } else {
      aabbCount++;
      if (b.min.x < gMinX) gMinX = b.min.x;
      if (b.min.z < gMinZ) gMinZ = b.min.z;
      if (b.max.x > gMaxX) gMaxX = b.max.x;
      if (b.max.z > gMaxZ) gMaxZ = b.max.z;
    }
  }
  const aabbs = new Float64Array(aabbCount * 6);
  let k = 0;
  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    if (b.slope) continue;
    aabbs[k++] = b.min.x;
    aabbs[k++] = b.min.y;
    aabbs[k++] = b.min.z;
    aabbs[k++] = b.max.x;
    aabbs[k++] = b.max.y;
    aabbs[k++] = b.max.z;
  }

  let grid = null;
  if (aabbCount > 0) {
    const eps = 1e-3;
    gMinX -= eps;
    gMinZ -= eps;
    gMaxX += eps;
    gMaxZ += eps;
    const cols = Math.max(1, Math.ceil((gMaxX - gMinX) / RAY_CELL));
    const rows = Math.max(1, Math.ceil((gMaxZ - gMinZ) / RAY_CELL));
    const cellCount = cols * rows;
    const invCell = 1 / RAY_CELL;
    const counts = new Int32Array(cellCount);
    const pad = 1e-3;
    for (let i = 0, m = 0; i < aabbCount; i++, m += 6) {
      const c0 = Math.max(0, Math.min(cols - 1, Math.floor((aabbs[m] - pad - gMinX) * invCell)));
      const c1 = Math.max(0, Math.min(cols - 1, Math.floor((aabbs[m + 3] + pad - gMinX) * invCell)));
      const r0 = Math.max(0, Math.min(rows - 1, Math.floor((aabbs[m + 2] - pad - gMinZ) * invCell)));
      const r1 = Math.max(0, Math.min(rows - 1, Math.floor((aabbs[m + 5] + pad - gMinZ) * invCell)));
      for (let r = r0; r <= r1; r++) {
        const rowOff = r * cols;
        for (let c = c0; c <= c1; c++) counts[rowOff + c]++;
      }
    }
    const cellOffsets = new Int32Array(cellCount + 1);
    let total = 0;
    for (let c = 0; c < cellCount; c++) {
      cellOffsets[c] = total;
      total += counts[c];
    }
    cellOffsets[cellCount] = total;
    const cellIndices = new Int32Array(total);
    const cursor = cellOffsets.slice(0, cellCount);
    for (let i = 0, m = 0; i < aabbCount; i++, m += 6) {
      const c0 = Math.max(0, Math.min(cols - 1, Math.floor((aabbs[m] - pad - gMinX) * invCell)));
      const c1 = Math.max(0, Math.min(cols - 1, Math.floor((aabbs[m + 3] + pad - gMinX) * invCell)));
      const r0 = Math.max(0, Math.min(rows - 1, Math.floor((aabbs[m + 2] - pad - gMinZ) * invCell)));
      const r1 = Math.max(0, Math.min(rows - 1, Math.floor((aabbs[m + 5] + pad - gMinZ) * invCell)));
      for (let r = r0; r <= r1; r++) {
        const rowOff = r * cols;
        for (let c = c0; c <= c1; c++) {
          const ci = rowOff + c;
          cellIndices[cursor[ci]++] = i;
        }
      }
    }
    grid = {
      minX: gMinX,
      minZ: gMinZ,
      maxX: gMaxX,
      maxZ: gMaxZ,
      cols,
      rows,
      invCell,
      cellOffsets,
      cellIndices,
      visitStamp: new Uint32Array(aabbCount),
      stamp: 0,
    };
  }

  cached = { length: colliders.length, aabbs, aabbCount, slopes, grid };
  colliderCache.set(colliders, cached);
  return cached;
}

function getSpatialGrid(arena) {
  const colliders = arena?.colliders;
  if (!colliders || !arena.bounds) return null;
  let g = spatialCache.get(colliders);
  if (g && g.length === colliders.length) return g;
  const halfX = arena.bounds + 1;
  const halfZ = (arena.depth ?? arena.bounds) + 1;
  const invCell = 1 / MOVE_CELL;
  const cols = Math.max(1, Math.ceil((halfX * 2) * invCell));
  const rows = Math.max(1, Math.ceil((halfZ * 2) * invCell));
  const cells = Array.from({ length: cols * rows }, () => []);
  const rampCells = Array.from({ length: cols * rows }, () => []);
  const ramps = [];
  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    if (b.slope) ramps.push(b);
    const c0 = Math.max(0, Math.min(cols - 1, Math.floor((b.min.x - MOVE_PAD + halfX) * invCell)));
    const c1 = Math.max(0, Math.min(cols - 1, Math.floor((b.max.x + MOVE_PAD + halfX) * invCell)));
    const r0 = Math.max(0, Math.min(rows - 1, Math.floor((b.min.z - MOVE_PAD + halfZ) * invCell)));
    const r1 = Math.max(0, Math.min(rows - 1, Math.floor((b.max.z + MOVE_PAD + halfZ) * invCell)));
    for (let r = r0; r <= r1; r++) {
      const rowOff = r * cols;
      for (let c = c0; c <= c1; c++) {
        const ci = rowOff + c;
        cells[ci].push(b);
        if (b.slope) rampCells[ci].push(b);
      }
    }
  }
  g = { length: colliders.length, halfX, halfZ, invCell, cols, rows, cells, rampCells, ramps };
  spatialCache.set(colliders, g);
  return g;
}

function spatialCellIdx(g, x, z) {
  const cx = Math.max(0, Math.min(g.cols - 1, Math.floor((x + g.halfX) * g.invCell)));
  const cz = Math.max(0, Math.min(g.rows - 1, Math.floor((z + g.halfZ) * g.invCell)));
  return cz * g.cols + cx;
}

export function prewarmPhysics(arena) {
  if (!arena?.colliders) return;
  getCachedColliders(arena.colliders);
  getSpatialGrid(arena);
}

// Return the distance to the first surface. Green lights and painted markings
// are cosmetic, so bullets and bot vision share the same solid geometry.
export function wallDistance(colliders, origin, dir, limit = 100) {
  const ox = origin.x,
    oy = origin.y,
    oz = origin.z;
  const dx = dir.x,
    dy = dir.y,
    dz = dir.z;
  const invX = Math.abs(dx) > 1e-12 ? 1 / dx : 0;
  const invY = Math.abs(dy) > 1e-12 ? 1 / dy : 0;
  const invZ = Math.abs(dz) > 1e-12 ? 1 / dz : 0;
  let best = limit;
  if (dy < 0) {
    const tFloor = -oy * invY;
    if (tFloor >= 0 && tFloor < best) best = tFloor;
  }

  const { aabbs, aabbCount, slopes, grid } = getCachedColliders(colliders);
  if (aabbCount > 0 && grid) {
    // Clip ray against 2D grid bounds [minX, maxX] x [minZ, maxZ]
    let tEntry = 0,
      tExit = best;
    let gridHit = true;
    if (invX !== 0) {
      const tx1 = (grid.minX - ox) * invX;
      const tx2 = (grid.maxX - ox) * invX;
      const tmin = tx1 < tx2 ? tx1 : tx2;
      const tmax = tx1 > tx2 ? tx1 : tx2;
      if (tmin > tEntry) tEntry = tmin;
      if (tmax < tExit) tExit = tmax;
    } else if (ox < grid.minX || ox > grid.maxX) {
      gridHit = false;
    }
    if (gridHit) {
      if (invZ !== 0) {
        const tz1 = (grid.minZ - oz) * invZ;
        const tz2 = (grid.maxZ - oz) * invZ;
        const tmin = tz1 < tz2 ? tz1 : tz2;
        const tmax = tz1 > tz2 ? tz1 : tz2;
        if (tmin > tEntry) tEntry = tmin;
        if (tmax < tExit) tExit = tmax;
      } else if (oz < grid.minZ || oz > grid.maxZ) {
        gridHit = false;
      }
    }

    if (gridHit && tExit >= tEntry && tEntry < best) {
      let stamp = (grid.stamp + 1) >>> 0;
      if (stamp === 0) {
        grid.visitStamp.fill(0);
        stamp = 1;
      }
      grid.stamp = stamp;
      const visitStamp = grid.visitStamp;
      const cellOffsets = grid.cellOffsets;
      const cellIndices = grid.cellIndices;
      const cols = grid.cols;
      const rows = grid.rows;

      const sx = ox + dx * tEntry;
      const sz = oz + dz * tEntry;
      let cx = Math.max(0, Math.min(cols - 1, Math.floor((sx - grid.minX) * grid.invCell)));
      let cz = Math.max(0, Math.min(rows - 1, Math.floor((sz - grid.minZ) * grid.invCell)));

      const stepX = invX !== 0 ? (dx > 0 ? 1 : -1) : 0;
      const stepZ = invZ !== 0 ? (dz > 0 ? 1 : -1) : 0;
      const tDeltaX = stepX !== 0 ? Math.abs(RAY_CELL * invX) : Infinity;
      const tDeltaZ = stepZ !== 0 ? Math.abs(RAY_CELL * invZ) : Infinity;
      let tMaxX =
        stepX !== 0 ? tEntry + (grid.minX + (stepX > 0 ? cx + 1 : cx) * RAY_CELL - sx) * invX : Infinity;
      let tMaxZ =
        stepZ !== 0 ? tEntry + (grid.minZ + (stepZ > 0 ? cz + 1 : cz) * RAY_CELL - sz) * invZ : Infinity;

      while (cx >= 0 && cx < cols && cz >= 0 && cz < rows) {
        const ci = cz * cols + cx;
        const end = cellOffsets[ci + 1];
        for (let p = cellOffsets[ci]; p < end; p++) {
          const idx = cellIndices[p];
          if (visitStamp[idx] === stamp) continue;
          visitStamp[idx] = stamp;

          const k = idx * 6;
          const minX = aabbs[k],
            minY = aabbs[k + 1],
            minZ = aabbs[k + 2],
            maxX = aabbs[k + 3],
            maxY = aabbs[k + 4],
            maxZ = aabbs[k + 5];

          let tmin, tmax;
          if (invX !== 0) {
            const tx1 = (minX - ox) * invX;
            const tx2 = (maxX - ox) * invX;
            tmin = tx1 < tx2 ? tx1 : tx2;
            tmax = tx1 > tx2 ? tx1 : tx2;
          } else if (ox < minX || ox > maxX) continue;
          else {
            tmin = -Infinity;
            tmax = Infinity;
          }

          if (invY !== 0) {
            const ty1 = (minY - oy) * invY;
            const ty2 = (maxY - oy) * invY;
            const nmin = ty1 < ty2 ? ty1 : ty2;
            const nmax = ty1 > ty2 ? ty1 : ty2;
            if (nmin > tmin) tmin = nmin;
            if (nmax < tmax) tmax = nmax;
          } else if (oy < minY || oy > maxY) continue;
          if (tmax < tmin || tmax < 0 || tmin >= best) continue;

          if (invZ !== 0) {
            const tz1 = (minZ - oz) * invZ;
            const tz2 = (maxZ - oz) * invZ;
            const nmin = tz1 < tz2 ? tz1 : tz2;
            const nmax = tz1 > tz2 ? tz1 : tz2;
            if (nmin > tmin) tmin = nmin;
            if (nmax < tmax) tmax = nmax;
          } else if (oz < minZ || oz > maxZ) continue;
          if (tmax < tmin || tmax < 0) continue;

          const tHit = tmin >= 0 ? tmin : tmax;
          if (tHit < best) best = tHit;
        }

        if (stepX === 0 && stepZ === 0) break;
        if (tMaxX < tMaxZ) {
          if (tMaxX >= best || tMaxX > tExit) break;
          cx += stepX;
          tMaxX += tDeltaX;
        } else {
          if (tMaxZ >= best || tMaxZ > tExit) break;
          cz += stepZ;
          tMaxZ += tDeltaZ;
        }
      }
    }
  }

  if (slopes.length) {
    rayOrigin[0] = ox;
    rayOrigin[1] = oy;
    rayOrigin[2] = oz;
    rayDirection[0] = dx;
    rayDirection[1] = dy;
    rayDirection[2] = dz;
    for (let i = 0; i < slopes.length; i++) {
      const box = slopes[i];
      slopeMin[0] = box.min.x;
      slopeMin[1] = box.min.y;
      slopeMin[2] = box.min.z;
      slopeMax[0] = box.max.x;
      slopeMax[1] = box.max.y;
      slopeMax[2] = box.max.z;
      const d = rayBox(rayOrigin, rayDirection, slopeMin, slopeMax, box.slope);
      if (d < best) best = d;
    }
  }
  return best;
}

export function visible(colliders, start, end) {
  delta.subVectors(end, start);
  const d = delta.length();
  return wallDistance(colliders, start, delta.normalize(), d) >= d - 0.01;
}

export function trace(colliders, enemies, start, direction, spec) {
  let distance = wallDistance(colliders, start, direction, spec.range);
  let hit = null,
    head = false;
  ray.set(start, direction);
  for (const actor of enemies) {
    if (!actor.health) continue;
    const { x, y, z } = actor.pos;
    const lower = 0.405 * (actor.duck || 0);
    for (const top of [true, false]) {
      const width = spec.mag ? (top ? 0.18 : 0.32) : 0.55;
      hurtbox.min.set(x - width, y + (top ? 1.51 - lower : 0.05), z - width);
      hurtbox.max.set(x + width, y + (top ? 1.93 : 1.51) - lower, z + width);
      if (ray.intersectBox(hurtbox, point) && start.distanceTo(point) < distance) {
        distance = start.distanceTo(point);
        hit = actor;
        head = top && !!spec.mag;
      }
    }
  }
  return { distance, hit, head, end: ray.at(distance, new Vector3()) };
}

// Piercing hyper-velocity ray trace for the RG-7 Arc Railgun (returns every struck actor sorted nearest-first).
export function tracePierce(colliders, enemies, start, direction, spec) {
  const maxDist = wallDistance(colliders, start, direction, spec.range);
  const hits = [];
  ray.set(start, direction);
  for (const actor of enemies) {
    if (!actor.health) continue;
    const { x, y, z } = actor.pos;
    const sc = actor.scale || 1;
    const lower = 0.405 * (actor.duck || 0);
    let bestD = Infinity,
      bestHead = false;
    for (const top of [true, false]) {
      const width = (top ? 0.2 : 0.34) * sc;
      hurtbox.min.set(x - width, y + (top ? 1.51 * sc - lower : 0.05), z - width);
      hurtbox.max.set(x + width, y + (top ? 1.93 : 1.51) * sc - lower, z + width);
      if (ray.intersectBox(hurtbox, point)) {
        const d = start.distanceTo(point);
        if (d < maxDist && d < bestD) {
          bestD = d;
          bestHead = top;
        }
      }
    }
    if (bestD < maxDist) {
      hits.push({
        actor,
        head: bestHead,
        distance: bestD,
        point: ray.at(bestD, new Vector3()),
      });
    }
  }
  hits.sort((a, b) => a.distance - b.distance);
  return { wallDistance: maxDist, hits, end: ray.at(maxDist, new Vector3()) };
}

function onAxis(box, axis, value, r) {
  return value > box.min[axis] - r && value < box.max[axis] + r;
}

const HEADROOM = 1.93;
function topAt(box, pos, r) {
  if (!box.slope) return box.max.y;
  const { axis, grade, start } = box.slope;
  // Use the uphill edge of the footprint so the last step meets the deck lip.
  return clamp((pos[axis] - start) * grade + Math.abs(grade) * r, 0, box.max.y);
}
function contains(box, pos, r) {
  return onAxis(box, 'x', pos.x, r) && onAxis(box, 'z', pos.z, r);
}
// Collision uses the leading edge. A planted shoe instead samples the plane
// beneath its ankle, including the small blend region at the landing.
export function supportingRamp(arena, pos) {
  const g = getSpatialGrid(arena);
  const list = g ? g.rampCells[spatialCellIdx(g, pos.x, pos.z)] : arena.colliders;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (!b.slope || !contains(b, pos, 0.36)) continue;
    if (Math.abs(pos.y - topAt(b, pos, 0.36)) < 0.12) return b;
  }
  return null;
}
export function ceilingAt(arena, pos, r = 0.36) {
  let ceiling = Infinity;
  const g = r <= MOVE_PAD ? getSpatialGrid(arena) : null;
  const list = g ? g.cells[spatialCellIdx(g, pos.x, pos.z)] : arena.colliders;
  for (let i = 0; i < list.length; i++) {
    const box = list[i];
    if (box.min.y > pos.y && contains(box, pos, r)) ceiling = Math.min(ceiling, box.min.y);
  }
  return ceiling - HEADROOM;
}
export function floorAt(arena, pos, r = 0.36) {
  let floor = 0;
  const g = r <= MOVE_PAD ? getSpatialGrid(arena) : null;
  const list = g ? g.cells[spatialCellIdx(g, pos.x, pos.z)] : arena.colliders;
  for (let i = 0; i < list.length; i++) {
    const box = list[i];
    if (box.min.y > 0.001 && box.min.y > pos.y + 0.001) continue;
    if (contains(box, pos, r)) floor = Math.max(floor, topAt(box, pos, r));
  }
  return floor;
}

// Parabolic projectile & arena bounce physics for tactical plasma grenades (returns true on bounce!).
export function stepGrenade(g, arena, dt) {
  const r = 0.12;
  let bounced = false;
  g.vel.y -= 19.5 * dt;
  const limitX = arena.bounds - r;
  const limitZ = (arena.depth ?? arena.bounds) - r;
  const grid = getSpatialGrid(arena);

  // Sweep X, Z, Y sequentially against arena boundaries, cover boxes, and ramp slopes.
  for (const axis of ['x', 'z', 'y']) {
    const prev = g.pos[axis];
    const stepDist = Math.abs(g.vel[axis] * dt);
    g.pos[axis] += g.vel[axis] * dt;
    if (axis === 'x' && Math.abs(g.pos.x) > limitX) {
      g.pos.x = Math.sign(g.pos.x) * limitX;
      g.vel.x *= -0.54;
      bounced = true;
    } else if (axis === 'z' && Math.abs(g.pos.z) > limitZ) {
      g.pos.z = Math.sign(g.pos.z) * limitZ;
      g.vel.z *= -0.54;
      bounced = true;
    } else if (axis === 'y' && g.pos.y < r) {
      g.pos.y = r;
      if (Math.abs(g.vel.y) > 1.2) bounced = true;
      g.vel.y = Math.abs(g.vel.y) > 1.1 ? -g.vel.y * 0.44 : 0;
      g.vel.x *= 0.84;
      g.vel.z *= 0.84;
    }

    const boxes =
      grid && stepDist + r <= MOVE_PAD
        ? grid.cells[spatialCellIdx(grid, g.pos.x, g.pos.z)]
        : arena.colliders;
    for (let bi = 0; bi < boxes.length; bi++) {
      const box = boxes[bi];
      if (
        g.pos.x < box.min.x - r ||
        g.pos.x > box.max.x + r ||
        g.pos.z < box.min.z - r ||
        g.pos.z > box.max.z + r ||
        g.pos.y < box.min.y - r ||
        g.pos.y > box.max.y + r
      )
        continue;
      if (box.slope) {
        const sy = topAt(box, g.pos, r) + r;
        if (g.pos.y < sy) {
          g.pos.y = sy;
          const sAxis = box.slope.axis;
          const gr = box.slope.grade;
          const inv = 1 / Math.hypot(gr, 1);
          const nx = sAxis === 'x' ? -gr * inv : 0;
          const ny = inv;
          const nz = sAxis === 'z' ? -gr * inv : 0;
          const vn = g.vel.x * nx + g.vel.y * ny + g.vel.z * nz;
          if (vn < 0) {
            g.vel.x -= 1.46 * vn * nx;
            g.vel.y -= 1.46 * vn * ny;
            g.vel.z -= 1.46 * vn * nz;
            g.vel.multiplyScalar(0.88);
            if (-vn > 1.2) bounced = true;
          }
        }
        continue;
      }
      g.pos[axis] = prev > (box.min[axis] + box.max[axis]) * 0.5 ? box.max[axis] + r : box.min[axis] - r;
      if (axis === 'y') {
        if (Math.abs(g.vel.y) > 1.2) bounced = true;
        g.vel.y = Math.abs(g.vel.y) > 1.1 ? -g.vel.y * 0.44 : 0;
        g.vel.x *= 0.84;
        g.vel.z *= 0.84;
      } else {
        if (Math.abs(g.vel[axis]) > 1.0) bounced = true;
        g.vel[axis] *= -0.54;
      }
    }
  }
  return bounced;
}

// Sweep the whole step along each axis. Check both ends of the body so the
// same footprint can pass underneath a deck or travel along its upper face.
export function move(pos, dx, dz, arena, r = 0.36, follow = true) {
  const grid = getSpatialGrid(arena);
  for (const axis of ['x', 'z']) {
    const diff = axis === 'x' ? dx : dz;
    if (!diff) continue;
    const side = axis === 'x' ? 'z' : 'x';
    const limit = axis === 'z' ? (arena.depth ?? arena.bounds) : arena.bounds;
    let dest = clamp(pos[axis] + diff, -limit + r, limit - r);
    const useGrid = grid && Math.abs(diff) + r <= MOVE_PAD;
    const cellIdx = useGrid ? spatialCellIdx(grid, pos.x, pos.z) : -1;
    const boxes = useGrid ? grid.cells[cellIdx] : arena.colliders;
    const ramps = useGrid ? grid.rampCells[cellIdx] : arena.colliders;
    for (let bi = 0; bi < boxes.length; bi++) {
      const box = boxes[bi];
      if (
        pos.y >= box.max.y - 0.001 ||
        pos.y + HEADROOM <= box.min.y + 0.0001 ||
        !onAxis(box, side, pos[side], r)
      )
        continue;
      const edge = diff > 0 ? box.min[axis] - r : box.max[axis] + r;
      if (diff > 0 ? pos[axis] > edge || dest <= edge : pos[axis] < edge || dest >= edge) continue;
      if (box.slope) {
        if (box.slope.axis === axis && box.slope.grade * diff > 0) continue;
        if (pos.y >= topAt(box, pos, r) - 0.001) continue;
      }
      // Entering a landing while the leading edge is still on its ramp.
      if (box.deck && pos.y >= box.max.y - 0.18) {
        let onRamp = false;
        for (let ri = 0; ri < ramps.length; ri++) {
          const b = ramps[ri];
          if (
            b.slope?.axis === axis &&
            b.slope.grade * diff > 0 &&
            Math.abs(b.max.y - box.max.y) < 0.001 &&
            contains(b, pos, r) &&
            topAt(b, pos, r) >= box.max.y - 0.18
          ) {
            onRamp = true;
            break;
          }
        }
        if (onRamp) continue;
      }
      dest = edge;
    }
    pos[axis] = dest;
    if (follow) {
      const floor = floorAt(arena, pos, r);
      if (Math.abs(floor - pos.y) < 0.18) pos.y = floor;
    }
  }
}

// A horizontal cell may contain a lower tunnel and a separate upper walkway.
// Flood one shared graph per target cell, with edges only along traversable grades.
export class Navigation {
  constructor(arena) {
    const size = (this.size = arena.bounds * 2);
    this.rows = 2 * (arena.depth ?? arena.bounds);
    this.points = [];
    this.ramps = arena.colliders.filter((b) => b.slope);
    this.cells = Array.from({ length: size * this.rows }, () => []);
    this.nearby = this.cells.map((cell, i) => {
      const x = (i % size) - arena.bounds + 0.5,
        z = Math.floor(i / size) - this.rows / 2 + 0.5;
      const boxes = arena.colliders.filter((b) => onAxis(b, 'x', x, 0.83) && onAxis(b, 'z', z, 0.83));
      const p = new Vector3(x, 0, z);
      const levels = new Set([0]);
      for (const box of boxes)
        if ((box.deck || box.slope) && contains(box, p, 0.32)) levels.add(topAt(box, p, 0.32));
      for (const y of levels) {
        p.y = y;
        if (
          boxes.some(
            (b) => contains(b, p, 0.32) && b.min.y < y + HEADROOM - 0.001 && topAt(b, p, 0.32) > y + 0.001,
          )
        )
          continue;
        cell.push(this.points.length);
        this.points.push(p.clone());
      }
      return boxes;
    });
    this.edges = this.points.map(() => []);
    this.sample = new Vector3();
    this.cells.forEach((cell, k) => {
      for (const a of cell)
        for (const adj of [k + 1, k + size])
          for (const b of this.cells[adj] || []) {
            const p = this.points[a],
              q = this.points[b];
            if (p.distanceToSquared(q) > 1.23 || !this.walkable(p, q)) continue;
            this.edges[a].push(b);
            this.edges[b].push(a);
          }
    });
    this.distance = new Int16Array(this.points.length);
    this.queue = new Int16Array(this.points.length);
  }
  index(x, z) {
    return Math.floor(x + this.size / 2) + this.size * Math.floor(z + this.rows / 2);
  }
  // Sample locally indexed shapes instead of scanning the whole arena.
  // The start level determines which floor to follow under a crossing.
  walkable(from, to) {
    const dx = to.x - from.x,
      dz = to.z - from.z;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.23));
    const p = this.sample.copy(from);
    // Keep the whole approach on a ramp until it meets a landing. Shortcuts
    // across the last few centimetres of a side edge can strand a walking bot.
    for (const b of this.ramps) {
      const { axis } = b.slope;
      const side = axis === 'x' ? 'z' : 'x';
      const across = to[side] - from[side];
      if (Math.abs(across) < 1e-7) continue;
      for (const edge of [b.min[side] - 0.32, b.max[side] + 0.32]) {
        const t = (edge - from[side]) / across;
        if (t < 0 || t >= 1 || (t === 0 && (across > 0 ? edge > b.max[side] : edge < b.min[side]))) continue;
        const along = from[axis] + (to[axis] - from[axis]) * t;
        if (onAxis(b, axis, along, 0.32)) {
          const rise = (along - b.slope.start) * b.slope.grade + 0.32 * Math.abs(b.slope.grade);
          if (rise < b.max.y + 0.035) return false;
        }
      }
    }
    for (let i = 1; i <= steps; i++) {
      p.x = from.x + (dx * i) / steps;
      p.z = from.z + (dz * i) / steps;
      const boxes = this.nearby[this.index(p.x, p.z)];
      if (!boxes || Math.abs(p.x) > this.size / 2 - 0.32 || Math.abs(p.z) > this.rows / 2 - 0.32)
        return false;
      let floor = 0;
      for (const b of boxes) {
        if (b.min.y >= p.y + HEADROOM - 0.001 || !contains(b, p, 0.3199)) continue;
        const top = topAt(b, p, 0.32);
        if (top > p.y + 0.14) return false;
        floor = Math.max(floor, top);
      }
      if (floor < p.y - 0.14 || (floor === 0 && p.y > 0.102)) return false;
      p.y = floor;
    }
    return Math.abs(p.y - to.y) < 0.22;
  }
  cell(pos) {
    const center = this.index(pos.x, pos.z);
    const local = this.cells[center] || [];
    for (const i of local)
      if (Math.abs(this.points[i].y - pos.y) < 0.24 && this.walkable(pos, this.points[i])) return i;
    let chosen = -1,
      best = Infinity;
    for (let x = -1; x <= 1; x++)
      for (let z = -1; z <= 1; z++) {
        for (const i of this.cells[center + x + z * this.size] || []) {
          const q = this.points[i],
            d = q.distanceToSquared(pos);
          if (d < best && this.walkable(pos, q)) {
            chosen = i;
            best = d;
          }
        }
      }
    if (chosen !== -1) return chosen;
    // Airborne targets or players standing on props use the nearest route.
    for (let i = 0; i < this.points.length; i++) {
      const d = this.points[i].distanceToSquared(pos);
      if (d < best) {
        chosen = i;
        best = d;
      }
    }
    return chosen;
  }
  update(target) {
    this.target = target;
    const start = this.cell(target);
    if (this.last === start) return;
    this.last = start;
    this.distance.fill(32000);
    this.distance[start] = 0;
    this.queue[0] = start;
    let count = 1;
    for (let i = 0; i < count; i++) {
      const cell = this.queue[i];
      for (const j of this.edges[cell])
        if (this.distance[j] === 32000) {
          this.distance[j] = this.distance[cell] + 1;
          this.queue[count++] = j;
        }
    }
  }
  downhill(here, bias) {
    let best = here;
    for (const j of this.edges[here]) {
      if (this.distance[j] < this.distance[best] || (bias && this.distance[j] === this.distance[best]))
        best = j;
    }
    return best;
  }
  next(pos, bias) {
    if (this.walkable(pos, this.target)) return this.target;
    // Look ahead along the field to smooth turns without clipping corners.
    const here = this.cell(pos);
    let best = this.downhill(here, bias);
    if (!this.walkable(pos, this.points[best])) return this.points[here];
    for (let i = 0; i < 4 && best !== this.last; i++) {
      const step = this.downhill(best, bias);
      if (!this.walkable(pos, this.points[step])) break;
      best = step;
    }
    return this.points[best];
  }
}

export function getCachedNavigation(arena) {
  const key = arena?.id;
  if (key && navCache.has(key)) {
    const nav = navCache.get(key);
    navCache.delete(key);
    navCache.set(key, nav);
    nav.last = -1;
    nav.target = null;
    nav.distance.fill(32000);
    return nav;
  }
  const nav = new Navigation(arena);
  if (key) {
    if (navCache.size >= 4) {
      const oldest = navCache.keys().next().value;
      navCache.delete(oldest);
    }
    navCache.set(key, nav);
  }
  return nav;
}
