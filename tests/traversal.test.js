import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { Game } from '../src/game.js';
import { buildMap, openingBots, MAPS } from '../src/maps.js';
import { ceilingAt, floorAt } from '../src/physics.js';
import { collect } from '../src/stations.js';
import { deathPose, report } from '../src/match.js';

for (const { id } of MAPS) {
  test(
    id + ' has separated deployments, clear launch pads, reachable pickups and distant reinforcements',
    () => {
      const arena = buildMap(new Scene(), id);
      const start = new Vector3(...arena.spawns[0]);
      for (const mode of ['survival', 'elimination', 'circuit']) {
        for (const point of openingBots(id, mode)) assert.ok(start.distanceTo(new Vector3(...point)) >= 50);
      }
      for (const kind of ['speed', 'pad', 'health'])
        assert.equal(arena.stations.filter((s) => s.kind === kind).length, 4);
      for (const s of arena.stations) {
        assert.ok(Math.abs(s.y - floorAt(arena, s)) < 0.01);
        if (s.kind === 'pad') assert.ok(ceilingAt(arena, s) - s.y > 5.1);
      }
      for (const pos of [start, new Vector3(0, 0, 8), new Vector3(...arena.botSpawns[0])]) {
        const actors = [];
        const player = { pos, eye: pos.clone().setY(1.65) };
        for (let id = 0; id < 6; id++) {
          const bot = { id, pos: new Vector3() };
          Game.prototype.spawnBot.call({ player, actors, arena }, bot);
          assert.ok(bot.pos.distanceTo(pos) >= 23);
          for (const other of actors) assert.ok(bot.pos.distanceTo(other.pos) >= 4);
          actors.push(bot);
        }
      }
    },
  );
}
test('Pickups respect height, cooldown, full health and an active boost', () => {
  const items = [
    { kind: 'health', x: 0, y: 3, z: 0 },
    { kind: 'speed', x: 5, y: 0, z: 0 },
  ];
  const ready = [0, 0],
    p = { health: 42, x: 0, y: 0, z: 0 };
  const take = (t) => collect(items, ready, p, t);
  assert.equal(take(0), undefined);
  p.y = 3;
  p.health = 100;
  assert.equal(take(0), undefined);
  p.health = 42;
  assert.equal(take(0).amount, 40);
  assert.equal(take(15), undefined);
  assert.equal(take(16).amount, 18);
  p.y = 0;
  p.x = 5;
  p.boostUntil = 30;
  assert.equal(take(23), undefined);
  assert.equal(take(30).kind, 'speed');
  assert.equal(p.boostUntil, 38);
});
test('Final camera settles and reduced motion keeps the view fixed', () => {
  assert.equal(deathPose(0, 1).drop, 0);
  assert.ok(deathPose(1, -1).roll < 0 && deathPose(1, 1).roll > 0);
  assert.deepEqual(deathPose(1, 1, true), { drop: 0, pitch: 0, roll: 0, fall: 1 });
});
test('Final report separates cleared waves from the failed wave and puts the local team first', () => {
  const game = { mode: { id: 'survival' }, player: { kills: 11, deaths: 1, team: 'red' }, wave: 4 };
  assert.equal(report(game, false).clear, 3);
  game.mode = { id: 'versus', goal: 30 };
  game.online = true;
  game.scores = { blue: 12, red: 18 };
  game.reason = 'opponent-left';
  const r = report(game, true);
  assert.ok(r.ours === 18 && r.theirs === 12 && r.reasonText.includes('left'));
});
