import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { buildMap, MAPS } from '../src/maps.js';
import { floorAt, move, Navigation, trace, visible } from '../src/physics.js';
import { WEAPONS } from '../src/config.js';

const arena = (id) => buildMap(new Scene(), id);

for (const { id } of MAPS) {
  test(`${id}: bots can reach player spawns from every spawn and patrol point`, () => {
    const map = arena(id),
      nav = new Navigation(map);
    for (const spawn of map.spawns) {
      const goal = new Vector3(...spawn);
      nav.update(goal);
      for (const origin of [...map.botSpawns, ...map.patrolPoints]) {
        for (const bias of [0, 1]) {
          const pos = new Vector3(...origin),
            step = new Vector3();
          for (let i = 0; i < (1000 * map.depth) / map.bounds && pos.distanceTo(goal) > 0.25; i++) {
            step.subVectors(nav.next(pos, bias), pos).setLength(0.1);
            move(pos, step.x, step.z, map, 0.32);
          }
          assert.ok(pos.distanceTo(goal) <= 0.25, `Stuck at ${pos.toArray()} from ${origin} to ${spawn}`);
        }
      }
    }
  });
}

test('Grid: low cover permits standing sight but blocks a crouching target and walking', () => {
  const map = arena('grid'),
    nav = new Navigation(map);
  const start = new Vector3(0, 1.65, 3),
    end = new Vector3(0, 1.65, -3);
  assert.ok(visible(map.colliders, start, end));
  assert.ok(!nav.walkable(start, end));
  start.y = end.y = 1.08;
  assert.ok(!visible(map.colliders, start, end));

  const player = new Vector3(0, 0, 2);
  move(player, 0.5, -4, map);
  assert.equal(player.x, 0.5);
  assert.ok(player.z > 1.2);
  assert.equal(floorAt(map, player), 0);
  player.y = 1.25;
  move(player, 0, -player.z, map);
  assert.equal(floorAt(map, player), 1.1);
  move(player, 0, -2, map);
  assert.equal(floorAt(map, player), 0);
});

test('Relay: a diagonal move into the inside corner stops on both walls and can back out', () => {
  const map = arena('relay');
  const player = new Vector3(10, 0, 4);
  move(player, 3, 3, map);
  assert.ok(Math.abs(player.x - 11.94) < 0.001);
  assert.ok(Math.abs(player.z - 5.99) < 0.001);
  assert.equal(floorAt(map, player), 0);
  move(player, -2, -2, map);
  assert.ok(player.x < 10 && player.z < 4);
});

test('Foundry: a thin support blocks movement, vision and hits, while its side lane is open', () => {
  const map = arena('foundry');
  const eye = new Vector3(10, 1.65, 4);
  const target = { health: 100, pos: new Vector3(10, 0, 0) };
  const direction = new Vector3(0, 0, -1);
  const player = new Vector3(10, 0, 4);
  move(player, 0, -4, map);
  assert.ok(player.z >= 2.59);
  assert.equal(visible(map.colliders, eye, new Vector3(10, 1.65, 0)), false);
  assert.equal(trace(map.colliders, [target], eye, direction, WEAPONS.rifle).hit, null);
  eye.x = target.pos.x = 11;
  assert.equal(trace(map.colliders, [target], eye, direction, WEAPONS.rifle).hit, target);
});
