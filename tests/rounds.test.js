import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Quaternion } from 'three';
import { Game } from '../src/game.js';
import { buildMap } from '../src/maps.js';
import { DEFAULT_SAVE, WEAPONS } from '../src/config.js';
import { RELOAD_CUES } from '../src/audio.js';

// Isolate audiovisual effects. Use the real match logic, geometry, timers,
// inventory, damage checks and mode transitions with stationary test units.
const silent = () => {};
class Round extends Game {
  bindInput() {}
  bindNetwork() {}
  stop() {
    this.active = false;
  }
  constructor(mode) {
    super(
      { hit: silent, kill: silent, shot: silent, hurt: silent, step: silent, click: silent, clack: silent },
      null,
      {},
    );
    this.callbacks.finish = (won) => (this.won = won);
    this.hud = {
      reset: silent,
      weapon: silent,
      notice: silent,
      kill: silent,
      feed: silent,
      hit: silent,
      hurt: silent,
    };
    this.view = {
      level: (id) => buildMap(new Scene(), id),
      camera: { quaternion: new Quaternion() },
      equip: silent,
      impact: silent,
      trail: silent,
    };
    this.beginRound(mode, 'grid', DEFAULT_SAVE.settings, 'rifle');
  }
  updateBot(actor, dt) {
    if (actor.health === 0) super.updateBot(actor, dt);
  }
  advance(seconds) {
    for (let i = 0; i < Math.ceil(seconds * 100) && this.active; i++) this.tick(0.01);
  }
  eliminate() {
    const target = this.actors.find((a) => a.health);
    assert.ok(target);
    this.player.yaw = 0;
    target.pos.copy(this.player.pos);
    target.pos.z -= 1.6;
    for (let shots = 0; shots < 6 && target.health; shots++) {
      this.advance(this.player.cooldown + 0.02);
      if (this.player.reload >= 0) this.advance(2);
      this.fire();
    }
    assert.equal(target.health, 0);
  }
}

test('Gun Circuit progresses through three full rotations and preserves the current slot on death', () => {
  const g = new Round('circuit');
  for (let lap = 0; lap < 3; lap++) {
    for (const id of ['pistol', 'marksman', 'rifle', 'sniper', 'knife', 'hands']) {
      if (!g.actors.some((a) => a.health)) g.advance(4);
      g.swap('knife');
      assert.equal(g.player.weapon, id);
      if (id === 'sniper') {
        g.injure(100, g.actors[0]);
        g.advance(2.4);
        assert.equal(g.player.weapon, id);
      }
      g.eliminate();
    }
  }
  assert.equal(g.player.kills, 18);
  assert.equal(g.won, true);
});

test('Survival replenishes health between waves, never respawns a defeated unit and ends after eight waves', () => {
  const g = new Round('survival');
  for (let wave = 1; wave <= 8; wave++) {
    assert.equal(g.wave, wave);
    assert.equal(g.actors.length, Math.min(wave + 1, 6));
    assert.equal(g.player.health, 100);
    for (let i = 0; i <= wave; i++) {
      if (!g.actors.some((a) => a.health)) g.advance(3.6);
      g.eliminate();
      if (i < wave) assert.equal(g.nextWave, 0);
    }
    if (wave < 8) {
      g.advance(1);
      assert.ok(g.actors.every((a) => !a.health));
      g.advance(2.1);
    }
  }
  assert.equal(g.player.kills, 44);
  assert.equal(g.won, true);
  const lost = new Round('survival');
  lost.injure(100, lost.actors[0]);
  assert.equal(lost.won, false);
});

test('Elimination counts individual deaths for the opposing team and resolves either result at 40', () => {
  const g = new Round('elimination');
  for (let i = 0; i < 40; i++) {
    if (!g.actors.some((a) => a.health)) g.advance(4);
    g.eliminate();
  }
  assert.equal(g.won, true);
  const lost = new Round('elimination');
  for (let i = 0; i < 40; i++) {
    lost.injure(100, lost.actors[0]);
    lost.advance(2.4);
  }
  assert.equal(lost.won, false);
});

test('Melee contacts once during the swing, cancels on switch, and chains on hold', () => {
  const g = new Round('elimination');
  const dummy = g.actors[0];
  dummy.pos.copy(g.player.pos);
  dummy.pos.z -= 1.7;
  g.swap('knife');
  g.advance(0.1);
  g.fire();
  g.advance(0.095);
  assert.equal(dummy.health, 100);
  g.swap('hands');
  g.advance(0.1);
  assert.equal(dummy.health, 100);
  g.firing = true;
  g.advance(0.07);
  assert.equal(dummy.health, 100);
  g.advance(0.05);
  assert.equal(dummy.health, 65);
  g.advance(0.13);
  assert.equal(dummy.health, 65);
  g.advance(0.16);
  assert.equal(g.player.attack, 1);
  assert.equal(dummy.health, 30);
  g.firing = false;
  g.advance(0.45);
  assert.equal(dummy.health, 30);
});

test('The camera recovers between taps and clears recoil when switching', () => {
  const g = new Round('elimination');
  g.fire();
  g.advance(0.03);
  const start = g.player.kick;
  assert.ok(start > 0.006 && start < 0.011);
  g.advance(0.16);
  assert.ok(g.player.kick < start * 0.05);
  g.swap('hands');
  assert.equal(g.player.kick, 0);
  assert.equal(g.player.kickVelocity, 0);
});

test('Each reload plays its cues once, awards ammo on completion and cancels cleanly on a swap', () => {
  for (const id of ['pistol', 'rifle', 'marksman', 'sniper']) {
    const game = new Round('elimination');
    const heard = [];
    game.sound.reloadCue = (weapon, i) => heard.push([weapon, i]);
    const { reload, mag } = WEAPONS[id];
    const expected = RELOAD_CUES[id].map((_, i) => [id, i]);
    game.swap(id);
    game.advance(0.2);
    const slot = game.player.inventory[id],
      reserve = slot.reserve;
    slot.ammo -= 2;
    game.reload();
    game.advance(reload * 0.44);
    const partial = heard.slice();
    assert.ok(partial.length > 1 && partial.length < expected.length);
    game.swap('knife');
    game.advance(reload);
    assert.deepEqual(heard, partial);
    assert.equal(slot.ammo, mag - 2);
    assert.equal(slot.reserve, reserve);
    game.swap(id);
    game.advance(0.2);
    heard.length = 0;
    game.reload();
    game.advance(reload - 0.04);
    assert.equal(slot.ammo, mag - 2);
    game.advance(0.05);
    assert.equal(slot.ammo, mag);
    assert.equal(slot.reserve, reserve - 2);
    assert.deepEqual(heard, expected);
  }
});

test('Knife quick draw consumes a buffered tap at 65 ms, with one catch cue for the final slot', () => {
  for (const id of ['pistol', 'rifle', 'marksman', 'sniper']) {
    const game = new Round('elimination');
    const p = game.player;
    const cues = [];
    game.sound.equipCue = (id, ready) => {
      if (ready) cues.push(id);
    };
    game.swap('knife');
    game.advance(0.02);
    game.swap(id);
    game.tap = 0.115;
    game.aiming = true;
    game.tick(0.064);
    assert.equal(p.inventory[id].ammo, WEAPONS[id].mag);
    assert.ok(p.aim > 0);
    game.tick(0.001001);
    assert.equal(p.inventory[id].ammo, WEAPONS[id].mag - 1);
    assert.deepEqual(cues, [id]);
    game.advance(0.32);
    assert.equal(p.transition, null);
    assert.ok(p.aim > 0.99);
    assert.deepEqual(cues, [id]);
  }
});

test('Overdrive chains expire on time or death, surge doubles points and a win waits for the buzzer', () => {
  const g = new Round('overdrive');
  const point = (i, head = false) => g.score(g.actors[i], head);
  point(0);
  point(1, true);
  assert.equal(g.run.score, 350);
  g.advance(7.1);
  point(0);
  assert.equal(g.run.score, 450);
  g.injure(100, g.actors[2]);
  g.advance(2.4);
  point(1);
  assert.equal(g.run.score, 550);
  g.elapsed = 74.99;
  g.advance(0.02);
  assert.ok(g.run.surge);
  point(0);
  point(2);
  point(3);
  assert.equal(g.run.score, 1750);
  assert.equal(g.active, true);
  g.advance(2);
  point(0);
  point(2);
  assert.equal(g.run.chain, 4);
  assert.ok(g.player.boostUntil > g.elapsed);
  assert.equal(g.run.score, 3350);
  g.advance(14);
  assert.ok(g.won);
  assert.equal(g.elapsed, 90);
});
test('Overdrive times out even while respawning and clears the timer on a new match', () => {
  const g = new Round('overdrive');
  g.elapsed = 89;
  g.injure(100, g.actors[1]);
  g.advance(1.2);
  assert.equal(g.won, false);
  g.beginRound('elimination', 'grid', DEFAULT_SAVE.settings, 'rifle');
  assert.equal(g.run, null);
  assert.equal(g.elapsed, 0);
});

test('Control mode captures sectors, pauses when contested, and resolves victory at 100 points', () => {
  const g = new Round('control');
  const z = g.control.zone;
  g.actors.forEach((a) => a.pos.set(20, 0, -25));
  g.player.pos.set(z.x, z.y, z.z);
  g.advance(2.5);
  assert.equal(g.control.owner, 'blue');
  assert.equal(g.player.captures, 1);
  const before = g.control.blue;
  g.actors[0].pos.set(z.x + 1, z.y, z.z);
  g.advance(1.0);
  assert.equal(g.control.state, 'contested');
  assert.equal(g.control.blue, before);
  g.actors[0].pos.set(20, 0, -25);
  g.control.blue = 99;
  g.advance(1.0);
  assert.equal(g.won, true);
});

test('Arc Railgun pierces lined-up targets and Scattergun eliminates at close range', () => {
  const g = new Round('elimination');
  g.swap('railgun');
  g.advance(0.4);
  g.player.yaw = 0;
  g.player.pitch = 0;
  const a = g.actors[0],
    b = g.actors[1];
  a.pos.set(g.player.pos.x, g.player.pos.y, g.player.pos.z - 4);
  b.pos.set(g.player.pos.x, g.player.pos.y, g.player.pos.z - 8);
  a.health = b.health = 100;
  g.fire();
  assert.equal(a.health, 0);
  assert.equal(b.health, 0);

  const sg = new Round('elimination');
  sg.swap('shotgun');
  sg.advance(0.4);
  sg.player.yaw = 0;
  sg.player.pitch = 0;
  const t = sg.actors[0];
  t.pos.set(sg.player.pos.x, sg.player.pos.y, sg.player.pos.z - 3);
  t.health = 100;
  sg.fire();
  assert.equal(t.health, 0);
});
