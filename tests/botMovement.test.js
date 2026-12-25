import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMap, MAPS } from '../src/maps.js';
import { Scene, Vector3 } from 'three';
import { Navigation, visible, floorAt } from '../src/physics.js';
import { steerBot, resetBotMovement } from '../src/botMovement.js';

function fixture(arena, origin, starts) {
  const pos = new Vector3(...origin);
  const player = { pos, eye: pos.clone().setY(pos.y + 1.65), health: 100 };
  const g = {
    player,
    arena,
    profile: { speed: 3.35 },
    elapsed: 0,
    nav: new Navigation(arena),
    actors: starts.map((loc, id) => {
      const pos = new Vector3(...loc);
      const a = {
        pos,
        id,
        health: 100,
        yaw: Math.atan2(pos.x - player.pos.x, pos.z - player.pos.z),
        shot: 0.45,
        burst: 0,
      };
      resetBotMovement(a, (Math.imul(id + 1, 2654435761) + 1) >>> 0);
      return a;
    }),
  };
  g.nav.update(player.pos);
  return g;
}
const eye = new Vector3(),
  dir = new Vector3();
const dt = 0.01;
function tick(g, melee = false) {
  g.elapsed += dt;
  g.nav.update(g.player.pos);
  for (const a of g.actors) {
    dir.subVectors(g.player.pos, a.pos).y = 0;
    const d = dir.length();
    dir.normalize();
    eye.copy(a.pos).y += 1.54;
    const sight = d < 42 && visible(g.arena.colliders, eye, g.player.eye);
    a.shot -= dt;
    if (a.shot < 0 && sight) {
      a.burst = (a.burst + 1) % 3;
      a.shot = a.burst ? 0.23 : 1.45;
    }
    steerBot(g, a, dt, dir, d, sight, melee, 1);
  }
}

for (const { id } of MAPS) {
  const map = buildMap(new Scene(), id);
  test(`${id}: six moving units spread out, brake and find sightlines without overlapping`, () => {
    let peeked = false;
    for (const origin of [map.spawns[0], map.spawns[1]]) {
      const game = fixture(map, origin, map.botSpawns);
      const sighted = new Set(),
        held = new Set();
      for (let i = 0; i < (2000 * map.depth) / map.bounds; i++) {
        tick(game);
        for (const a of game.actors) {
          if (a.steering.seen) sighted.add(a.id);
          if (a.steering.mode === 'hold' && a.velocity.length() < 0.1) held.add(a.id);
          if (a.steering.mode === 'peek' && a.steering.seen) peeked = true;
          assert.ok(a.velocity.length() <= game.profile.speed + 1e-6);
          assert.ok(floorAt(map, a.pos, 0.319) <= a.pos.y + 0.001, 'feet clear geometry');
          for (const b of game.actors) if (a.id < b.id) assert.ok(a.pos.distanceTo(b.pos) > 0.65);
        }
      }
      assert.equal(sighted.size, 6);
      assert.ok(held.size >= 4);
    }
    assert.ok(peeked);
  });

  test(`${id}: pursuit reaches the upper level from a ground start`, () => {
    const high = map.patrolPoints.find((p) => p[1] > 3);
    const game = fixture(map, high, [map.spawns[0]]);
    const bot = game.actors[0];
    for (let i = 0; i < 2400 && bot.pos.distanceTo(game.player.pos) > 2; i++) tick(game, true);
    assert.ok(
      bot.pos.distanceTo(game.player.pos) <= 2 && bot.pos.y > 2.75,
      `stalled at ${bot.pos.toArray()}`,
    );
  });
  test(`${id}: accelerating units track around cover and reach melee distance`, () => {
    const game = fixture(map, map.spawns[0], [map.botSpawns[0]]);
    const a = game.actors[0];
    for (const start of [...map.botSpawns, ...map.patrolPoints]) {
      a.pos.set(...start);
      resetBotMovement(a, 13);
      for (let i = 0; i < (2200 * map.depth) / map.bounds && a.pos.distanceTo(game.player.pos) > 2; i++)
        tick(game, true);
      assert.ok(a.pos.distanceTo(game.player.pos) <= 2, `stuck from ${start} at ${a.pos.toArray()}`);
    }
  });
}

test('Velocity is measured from displacement, accelerates gradually and resets on respawn', () => {
  const map = buildMap(new Scene(), 'grid');
  const game = fixture(map, map.spawns[0], [[0, 0, 10]]);
  const a = game.actors[0];
  a.yaw = 0;
  for (let i = 0; i < 170; i++) {
    const previous = a.velocity.clone(),
      from = a.pos.clone(),
      yaw = a.yaw;
    tick(game);
    if (game.elapsed < 0.55) assert.equal(a.velocity.length(), 0);
    assert.ok(a.velocity.distanceTo(previous) <= game.profile.speed * 6 * dt);
    assert.ok(Math.abs(a.yaw - yaw) <= 6 * dt + 1e-6);
    assert.ok(from.addScaledVector(a.velocity, dt).distanceTo(a.pos) < 1e-6);
  }
  assert.ok(a.pos.distanceTo(new Vector3(0, 0, 10)) > 1);
  resetBotMovement(a, 14);
  assert.equal(a.motion, 0);
  assert.equal(a.velocity.length(), 0);
  assert.equal(a.steering.seen, 0);
});
