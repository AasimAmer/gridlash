import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3, Scene } from 'three';
import { buildMap, MAPS } from '../src/maps.js';
import { Game } from '../src/game.js';
import { Navigation, visible } from '../src/physics.js';
import { resetBotMovement } from '../src/botMovement.js';
import { updateContact } from '../src/botRoutes.js';

function sim(id) {
  const g = Object.create(Game.prototype);
  const arena = buildMap(new Scene(), id),
    pos = new Vector3(...arena.spawns[0]);
  const player = {
    pos,
    eye: pos.clone().setY(1.65),
    health: 100,
    shield: 10,
    weapon: 'rifle',
    gait: { sprint: 0 },
    shotAge: Infinity,
  };
  Object.assign(g, {
    player,
    arena,
    profile: { speed: 3.35, delay: 0.8 },
    nav: new Navigation(arena),
    wave: 1,
    elapsed: 0,
    contact: { pos: pos.clone(), time: 0, index: -1 },
    actors: [],
  });
  arena.botSpawns.forEach((at, id) => {
    const a = { id, pos: new Vector3() };
    g.spawnBot(a, at);
    resetBotMovement(a, Math.imul(id + 1, 2654435761) >>> 0);
    g.actors.push(a);
  });
  return g;
}
for (const { id } of MAPS) {
  test(id + ' squad naturally uses both levels and approaches from different directions', () => {
    const g = sim(id);
    const states = new Set(),
      high = new Set(),
      angles = new Set(),
      seen = new Set(),
      hid = new Set(),
      exposed = new Set();
    for (let t = 0; t < 60 * 24; t++) {
      g.elapsed += 1 / 60;
      updateContact(g);
      for (const a of g.actors) {
        g.updateBot(a, 1 / 60);
        const s = a.steering;
        states.add(s.mode);
        if (a.pos.y > 3) high.add(a.id);
        if (s.mode === 'flank' && a.pos.distanceTo(s.destination) < 1) angles.add(a.id);
        if (
          s.mode === 'hidden' &&
          a.duck > 0.96 &&
          !visible(g.arena.colliders, a.pos.clone().setY(a.pos.y + 1.14), g.player.eye)
        )
          hid.add(a.id);
        if (hid.has(a.id) && s.seen > 0 && s.mode === 'peek') exposed.add(a.id);
        if (a.aimTime > 0.15) seen.add(a.id);
        if (a.aimTime > 1.45 && a.shot < 0) a.shot = 1.25;
      }
    }
    assert.ok(states.has('cover') && states.has('hold'));
    assert.ok(high.size > 0);
    assert.ok(angles.size > 0);
    assert.ok(hid.size > 0 && exposed.size > 0);
    assert.equal(seen.size, 6);
  });
}

test('Quiet movement out of sight does not update the shared position', () => {
  const g = sim('grid');
  const original = g.player.pos.clone();
  g.player.pos.x += 7;
  g.elapsed = 2;
  updateContact(g);
  assert.ok(g.nav.target.equals(original));
  const s = g.actors[1].steering;
  s.lastSeen.copy(g.player.pos);
  s.inView = true;
  updateContact(g);
  assert.ok(g.nav.target.equals(g.player.pos));
  g.player.pos.z += 3;
  assert.ok(!g.nav.target.equals(g.player.pos));
});
