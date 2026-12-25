import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { buildMap, getMapPhysics, MAPS, openingBots } from '../src/maps.js';
import { floorAt, Navigation, wallDistance, move, ceilingAt } from '../src/physics.js';
import { resetMovement, stepMovement, JUMP_BUFFER } from '../src/movement.js';
import { rayBox } from '../src/surfaces.js';

const v = (...args) => new Vector3(...args);
function runner(pos) {
  const player = {
    pos,
    velocity: v(),
    eye: v(),
    yaw: 0,
    weapon: 'rifle',
    aim: 0,
    shotAge: Infinity,
    melee: 0,
  };
  resetMovement(player);
  return player;
}
const quiet = { step() {} };
const paths = {
  grid: [
    [0, 3.6, 0],
    [12, 3.6, 0],
    [-12, 3.6, 0],
  ],
  relay: [
    [0, 3.55, 5],
    [5, 3.55, 0],
    [0, 3.55, -5],
    [-5, 3.55, 0],
  ],
  foundry: [
    [0, 3.25, 0],
    [-16, 1.9, 0],
    [16, 1.9, 0],
    [6.4, 3.25, 0],
  ],
  citadel: [
    [0, 3.4, 0],
    [-19, 2.2, 0],
    [19, 2.2, 0],
  ],
};
for (const { id } of MAPS) {
  const arena = buildMap(new Scene(), id);
  const ramps = arena.colliders.filter((b) => b.slope);
  test(id + ': all starting positions clear the new geometry', () => {
    for (const pt of [
      ...arena.spawns,
      ...arena.botSpawns,
      ...openingBots(id, 'elimination'),
      ...arena.patrolPoints,
    ]) {
      const p = v(...pt);
      assert.ok(Math.abs(floorAt(arena, p) - p.y) < 0.001, 'blocked at ' + pt);
      assert.ok(ceilingAt(arena, p) > p.y);
    }
  });
  test(id + ': every ramp reaches a landing and descends without jumping or false landings', () => {
    assert.ok(ramps.length >= 4);
    for (const b of ramps) {
      const { axis, grade, start } = b.slope;
      const dir = Math.sign(grade);
      const foot = b.getCenter(v()).setY(0);
      foot[axis] = start - dir * 0.68;
      const length = b.max[axis] - b.min[axis];
      for (const hz of [60, 144]) {
        const p = runner(foot.clone());
        let landings = 0;
        const audio = {
          step() {},
          land() {
            landings++;
          },
        };
        for (const sign of [dir, -dir]) {
          const keys = new Set([
            axis === 'x' ? (sign > 0 ? 'KeyD' : 'KeyA') : sign > 0 ? 'KeyS' : 'KeyW',
            'ShiftLeft',
          ]);
          p.velocity.setScalar(0);
          for (let step = 0; step < Math.ceil(((length + 1.4) / 10) * hz) + 3; step++) {
            const y = p.pos.y;
            stepMovement(p, keys, arena, audio, 1 / hz, false, false);
            assert.ok(p.grounded, 'lost floor: ' + p.pos.toArray());
            assert.ok(Math.abs(p.pos.y - y) < 0.085, 'height step at ' + p.pos.toArray());
          }
          assert.ok(
            Math.abs(p.pos.y - (sign === dir ? b.max.y : 0)) < 0.001,
            'incomplete route ' + p.pos.toArray(),
          );
        }
        assert.equal(landings, 0);
      }
    }
  });
  test(id + ': lower path stays below the ceiling and the upper route supports jumps', () => {
    const [x, h, z] = paths[id][0];
    for (const y of [0, h]) {
      // Offset Grid to clear the low central barrier.
      const p = runner(v(id === 'grid' ? 3.3 : x, y, z));
      assert.ok(Math.abs(floorAt(arena, p.pos) - y) < 0.0001);
      const ceiling = ceilingAt(arena, p.pos);
      if (y === 0) assert.ok(ceiling > 0 && ceiling < 1.42);
      p.jump = JUMP_BUFFER;
      let peak = y;
      for (let i = 0; i < 100; i++) {
        stepMovement(p, new Set(), arena, quiet, 1 / 120, false, false);
        peak = Math.max(peak, p.pos.y);
        assert.ok(p.pos.y <= ceiling + 0.001);
      }
      assert.ok(peak > y + 0.65);
      assert.ok(Math.abs(p.pos.y - y) < 0.001);
    }
  });
  test(id + ': upper levels are connected to both teams by the shared bot graph', () => {
    const nav = new Navigation(arena);
    for (const pt of paths[id]) {
      const goal = v(...pt);
      nav.update(goal);
      for (const spawn of [...arena.spawns, ...arena.botSpawns]) {
        const pos = v(...spawn);
        assert.ok(nav.distance[nav.cell(pos)] < 32000);
        for (let i = 0; i < 1100 && pos.distanceTo(goal) > 0.32; i++) {
          const d = nav.next(pos, 0).clone().sub(pos).setLength(0.08);
          move(pos, d.x, d.z, arena, 0.32);
        }
        assert.ok(
          pos.distanceTo(goal) < 0.33,
          'stalled at ' + pos.toArray() + ' from ' + spawn + ' to ' + pt,
        );
      }
    }
  });
  test(
    id + ': local and room geometry agree on the inclined surface, including the empty space above it',
    () => {
      const physics = getMapPhysics(id);
      const server = physics.colliders.filter((b) => b.slope);
      assert.equal(server.length, ramps.length);
      ramps.forEach((b, i) => {
        const box = server[i],
          { axis, start, grade } = b.slope;
        const origin = b.getCenter(v());
        origin[axis] = start;
        const dir = v();
        dir[axis] = Math.sign(grade);
        const expected = (b.max.y * 0.5) / Math.abs(grade);
        assert.ok(Math.abs(wallDistance([b], origin, dir) - expected) < 1e-6);
        assert.ok(
          Math.abs(rayBox(origin.toArray(), dir.toArray(), box.min, box.max, box.slope) - expected) < 1e-6,
        );
        assert.ok(physics.maxHeight > b.max.y + 1.42);
      });
    },
  );
}
