import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { createGameServer, rayBox } from '../server/index.js';

const emptyPhysics = () => ({
  bounds: 24,
  spawns: [
    [0, 0, 5],
    [4, 0, 5],
    [8, 0, 5],
    [12, 0, 5],
  ],
  botSpawns: [
    [0, 0, -5],
    [4, 0, -5],
    [8, 0, -5],
    [12, 0, -5],
  ],
  colliders: [],
});
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fixture(t, options = {}) {
  let now = 100000;
  const game = createGameServer({ physicsFor: emptyPhysics, clock: () => now, ...options });
  const address = await game.listen(0, '127.0.0.1');
  const clients = [];
  t.after(async () => {
    for (const client of clients) client.socket.terminate();
    await game.close();
  });
  async function client() {
    const socket = new WebSocket(`ws://127.0.0.1:${address.port}`);
    const queue = [],
      waiters = [];
    socket.on('message', (raw) => {
      const message = JSON.parse(raw);
      const index = waiters.findIndex((w) => w.type === message.type);
      if (index >= 0) {
        const waiter = waiters.splice(index, 1)[0];
        clearTimeout(waiter.timer);
        waiter.resolve(message.detail);
      } else queue.push(message);
    });
    await new Promise((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    const c = {
      socket,
      send: (type, detail = {}) => socket.send(JSON.stringify({ type, detail })),
      next(type) {
        const index = queue.findIndex((m) => m.type === type);
        if (index >= 0) return Promise.resolve(queue.splice(index, 1)[0].detail);
        return new Promise((resolve, reject) => {
          const waiter = { type, resolve, reject };
          waiter.timer = setTimeout(() => {
            const i = waiters.indexOf(waiter);
            if (i >= 0) waiters.splice(i, 1);
            reject(new Error(`Timed out: ${type}`));
          }, 1500);
          waiters.push(waiter);
        });
      },
      clear(type) {
        for (let i = queue.length - 1; i >= 0; i--) if (queue[i].type === type) queue.splice(i, 1);
      },
    };
    clients.push(c);
    return c;
  }
  async function pair() {
    const a = await client(),
      b = await client();
    a.send('create', { name: 'Blue', map: 'grid' });
    const first = await a.next('joined');
    b.send('join', { code: first.room.code, name: 'Red' });
    const second = await b.next('joined');
    a.send('start');
    const room = await a.next('started');
    await b.next('started');
    return { a, b, room, blueId: first.id, redId: second.id };
  }
  return {
    game,
    client,
    pair,
    advance: (ms) => {
      now += ms;
    },
    now: () => now,
  };
}

test('rooms enforce 4v4 capacity, host permission, and keep the room for rematches', async (t) => {
  const f = await fixture(t, { scoreLimit: 1 });
  const host = await f.client();
  host.send('create', { name: 'Host', map: 'relay' });
  const joined = await host.next('joined');
  assert.match(joined.room.code, /^[A-F0-9]{6}$/);
  assert.equal(joined.room.map, 'relay');
  host.send('start');
  assert.match(await host.next('error'), /At least one player/);
  const guests = [];
  for (let i = 0; i < 7; i++) {
    const guest = await f.client();
    guest.send('join', { code: joined.room.code, name: `Guest${i}` });
    await guest.next('joined');
    guests.push(guest);
  }
  const room = f.game.rooms.get(joined.room.code);
  assert.equal([...room.players.values()].filter((p) => p.team === 'blue').length, 4);
  assert.equal([...room.players.values()].filter((p) => p.team === 'red').length, 4);
  const extra = await f.client();
  extra.send('join', { code: joined.room.code, name: 'Extra' });
  assert.match(await extra.next('error'), /full/);
  guests[0].send('start');
  assert.match(await guests[0].next('error'), /Only the host/);
  host.send('start');
  await host.next('started');
  assert.equal(room.started, true);
  host.send('shoot', { weapon: 'sniper', origin: { x: 0, y: 1.65, z: 5 }, direction: { x: 0, y: 0, z: -1 } });
  const result = await host.next('ended');
  assert.equal(result.winner, 'blue');
  assert.equal(result.room.scores.blue, 1);
  host.send('start');
  const rematch = await host.next('started');
  assert.equal(rematch.code, joined.room.code);
  assert.deepEqual(rematch.scores, { blue: 0, red: 0 });
  assert.ok(rematch.players.every((p) => p.health === 100 && p.kills === 0 && p.deaths === 0));
});

test('server owns damage, cooldown, respawn and ammunition', async (t) => {
  const f = await fixture(t, { respawnMs: 100 });
  const { a, b, room, blueId, redId } = await f.pair();
  const shoot = () => a.send('shoot', { weapon: 'pistol', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  shoot();
  let damage = await a.next('damage');
  assert.equal(damage.health, 32);
  assert.equal(damage.headshot, true);
  const state = f.game.rooms.get(room.code).players;
  shoot();
  await pause(25);
  assert.equal(state.get(redId).health, 32, 'same-tick second shot must be rejected');
  b.send('state', { x: 0, y: 0, z: -5, yaw: 0, pitch: 0, weapon: 'rifle', health: 100 });
  await pause(25);
  assert.equal(state.get(redId).health, 32, 'a client cannot restore health');
  f.advance(230);
  shoot();
  const kill = await a.next('kill');
  assert.equal(kill.victimId, redId);
  assert.equal(state.get(blueId).inventory.pistol.ammo, 10);
  assert.equal(state.get(redId).health, 0);
  f.advance(101);
  const respawn = await a.next('respawn');
  assert.equal(respawn.id, redId);
  assert.equal(respawn.health, 100);
  a.send('reload', { weapon: 'pistol' });
  await a.next('reload');
  const ammo = state.get(blueId).inventory.pistol;
  assert.equal(ammo.ammo, 10);
  f.advance(1200);
  await pause(60);
  assert.equal(ammo.ammo, 12);
  assert.equal(ammo.reserve, 94);
});

test('cover, origin validation, friendly fire and invalid movement block cheating', async (t) => {
  const physics = emptyPhysics();
  physics.colliders = [{ min: [-2, 0, -0.4], max: [2, 3, 0.4] }];
  const f = await fixture(t, { physicsFor: () => physics });
  const { a, room, blueId, redId } = await f.pair();
  const players = f.game.rooms.get(room.code).players;
  a.send('shoot', { weapon: 'sniper', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  await a.next('shot');
  assert.equal(players.get(redId).health, 100, 'cover absorbs shot');
  f.advance(1100);
  a.send('shoot', { weapon: 'sniper', origin: [0, 1.65, -2], direction: [0, 0, -1] });
  await pause(25);
  assert.equal(players.get(redId).health, 100, 'spoofed origins are refused');
  f.advance(50);
  a.send('state', { x: 15, y: 0, z: 5, yaw: 0, pitch: 0, weapon: 'rifle' });
  const correction = await a.next('correction');
  assert.equal(correction.x, 0);
  players.get(redId).team = 'blue';
  physics.colliders.length = 0;
  f.advance(1100);
  a.send('shoot', { weapon: 'sniper', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  await a.next('shot');
  assert.equal(players.get(redId).health, 100, 'friendly fire is disabled');
  assert.equal(players.get(blueId).health, 100);
});

test('disconnect ends an unopposed match, hands host role over, and deletes empty rooms', async (t) => {
  const f = await fixture(t);
  const { a, b, room, redId } = await f.pair();
  a.socket.close();
  const ended = await b.next('ended');
  assert.equal(ended.reason, 'opponent-left');
  assert.equal(ended.winner, 'red');
  assert.equal(f.game.rooms.get(room.code).hostId, redId);
  b.send('leave');
  await b.next('left');
  assert.equal(f.game.rooms.has(room.code), false);
});

test('shared maps load without browser APIs and ray tests handle parallel axes', async () => {
  const { getMapPhysics } = await import('../src/maps.js');
  for (const id of ['grid', 'relay', 'foundry']) {
    const map = getMapPhysics(id);
    assert.ok(map.colliders.length > 5);
    assert.ok(map.spawns.length >= 4);
    assert.ok(map.botSpawns.length >= 4);
    for (const spawn of [...map.spawns, ...map.botSpawns])
      assert.ok(
        map.colliders.every(
          (b) =>
            !(
              spawn[0] > b.min[0] - 0.3 &&
              spawn[0] < b.max[0] + 0.3 &&
              spawn[2] > b.min[2] - 0.3 &&
              spawn[2] < b.max[2] + 0.3 &&
              0.85 > b.min[1] &&
              0.85 < b.max[1]
            ),
        ),
        'spawn must be clear',
      );
  }
  assert.equal(rayBox([0, 1, 5], [0, 0, -1], [-1, 0, -1], [1, 2, 1]), 4);
  assert.equal(rayBox([4, 1, 5], [0, 0, -1], [-1, 0, -1], [1, 2, 1]), Infinity);
});

test('Versus accepts a knife-to-gun action at 65 ms and preserves the repeat timer', async (t) => {
  const f = await fixture(t);
  const { a, room, blueId } = await f.pair();
  const shoot = (weapon) => a.send('shoot', { weapon, origin: [0, 1.65, 5], direction: [1, 0, 0] });
  shoot('knife');
  await a.next('shot');
  f.advance(65);
  shoot('sniper');
  assert.equal((await a.next('shot')).weapon, 'sniper');
  f.advance(410);
  shoot('knife');
  await a.next('shot');
  f.advance(65);
  shoot('sniper');
  await pause(35);
  assert.equal(f.game.rooms.get(room.code).players.get(blueId).inventory.sniper.ammo, 4);
});

test('Grid room accepts the climb, a crossing above three metres and the trip back down', async (t) => {
  const { getMapPhysics } = await import('../src/maps.js');
  const f = await fixture(t, { physicsFor: getMapPhysics });
  const { a, room, blueId } = await f.pair();
  const p = f.game.rooms.get(room.code).players.get(blueId);
  let serial = 0;
  const send = async (x, y, z) => {
    f.advance(100);
    a.send('state', { x, y, z, yaw: 0, pitch: 0, weapon: 'rifle', aim: ++serial / 100 });
    for (let i = 0; i < 50 && p.aim !== serial / 100; i++) await pause(2);
    assert.deepEqual([p.x, p.y, p.z], [x, y, z]);
  };
  for (let z = p.z - 1; z >= 19; z--) await send(0, 0, z);
  for (let x = 1; x <= 12; x++) await send(x, 0, 19);
  const height = (z) => Math.min(3.6, Math.max(0, (15.36 - Math.abs(z)) * 0.36));
  for (let z = 18; z >= 0; z--) await send(12, height(z), z);
  for (let x = 11; x >= -12; x--) await send(x, 3.6, 0);
  for (let z = -1; z >= -18; z--) await send(-12, height(z), z);
});

test('Rooms share pickup timers, speed bonuses and slide poses and cap healing', async (t) => {
  const stations = [
    { kind: 'speed', x: 0, y: 0, z: 4 },
    { kind: 'health', x: 0, y: 0, z: 2 },
  ];
  const f = await fixture(t, { physicsFor: () => ({ ...emptyPhysics(), stations }) });
  const { a, b, room, blueId } = await f.pair();
  const p = f.game.rooms.get(room.code).players.get(blueId);
  const state = { x: 0, y: 0, z: 4, yaw: 0, pitch: 0, crouched: true, sliding: true };
  f.advance(100);
  a.send('state', state);
  assert.equal((await a.next('pickup')).kind, 'speed');
  b.clear('snapshot');
  const snap = await b.next('snapshot');
  const player = snap.players.find((v) => v.id === blueId);
  assert.ok(player.sliding && player.boost === 8);
  assert.deepEqual(snap.stationWait, [16, 0]);
  p.health = 74;
  f.advance(180);
  a.send('state', { ...state, z: 2 });
  assert.equal((await a.next('pickup')).amount, 26);
  assert.equal(p.health, 100);
});

test('A private duel enforces its team and player caps even after the match begins', async (t) => {
  const { client } = await fixture(t);
  const host = await client(),
    opponent = await client(),
    extra = await client();
  host.send('create', { name: 'Nova', teamSize: 1 });
  const { room } = await host.next('joined');
  assert.equal(room.maxPlayers, 2);
  opponent.send('join', { code: room.code });
  const guest = await opponent.next('joined');
  assert.deepEqual(
    guest.room.players.map((p) => p.team),
    ['blue', 'red'],
  );
  opponent.send('team', { team: 'blue' });
  assert.match(await opponent.next('error'), /full/);
  host.send('start');
  await host.next('started');
  extra.send('join', { code: room.code });
  assert.match(await extra.next('error'), /full/);
});

test('Hosts can choose team limits and invalid limits retain the four-player default', async (t) => {
  const { client } = await fixture(t);
  const host = await client();
  for (const teamSize of [2, 3, 4, 0, -1, 1.5, 99, '2']) {
    host.send('create', { teamSize });
    const { room } = await host.next('joined');
    assert.equal(room.maxPlayers, [2, 3, 4].includes(teamSize) ? teamSize * 2 : 8);
  }
});

test('Hosts can select any map and any multiplayer mode and switch mode live in lobby', async (t) => {
  const f = await fixture(t);
  const host = await f.client(),
    guest = await f.client();
  host.send('create', { name: 'Alpha', map: 'citadel', mode: 'control', teamSize: 2 });
  const { room } = await host.next('joined');
  assert.equal(room.map, 'citadel');
  assert.equal(room.mode, 'control');
  assert.equal(room.scoreLimit, 100);
  guest.send('join', { code: room.code, name: 'Beta' });
  await guest.next('joined');
  await guest.next('room');
  await host.next('room');

  for (const [mode, goal] of [
    ['circuit', 18],
    ['overdrive', 1500],
    ['survival', 5],
    ['elimination', 40],
    ['control', 100],
  ]) {
    guest.clear('room');
    host.send('mode', { mode });
    const updated = await guest.next('room');
    assert.equal(updated.mode, mode);
    assert.equal(updated.scoreLimit, goal);
  }
  guest.send('mode', { mode: 'survival' });
  await pause(25);
  assert.equal(f.game.rooms.get(room.code).mode, 'control', 'guests cannot change mode');

  for (const map of ['grid', 'relay', 'foundry', 'citadel']) {
    guest.clear('room');
    host.send('map', { map });
    const updated = await guest.next('room');
    assert.equal(updated.map, map);
  }
});

test('Gun Circuit enforces active weapon and advances killer weapon on elimination', async (t) => {
  const f = await fixture(t, { respawnMs: 50 });
  const host = await f.client(),
    guest = await f.client();
  host.send('create', { name: 'Blue', map: 'grid', mode: 'circuit' });
  const first = await host.next('joined');
  assert.equal(first.room.players[0].weapon, 'pistol');
  guest.send('join', { code: first.room.code, name: 'Red' });
  await guest.next('joined');
  host.send('start');
  await host.next('started');
  await guest.next('started');

  // Spoofing a non-circuit weapon must be rejected.
  host.send('shoot', { weapon: 'sniper', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  await pause(25);
  const red = f.game.rooms.get(first.room.code).players.get(
    [...f.game.rooms.get(first.room.code).players.keys()].find((id) => id !== first.id),
  );
  assert.equal(red.health, 100);

  host.send('shoot', { weapon: 'pistol', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  await host.next('damage');
  f.advance(250);
  host.send('shoot', { weapon: 'pistol', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  const kill = await host.next('kill');
  assert.equal(kill.nextWeapon, 'marksman');
  assert.equal(f.game.rooms.get(first.room.code).players.get(first.id).weapon, 'marksman');
  assert.equal(kill.scores.blue, 1);
});

test('Control mode captures zones and scores toward the match goal', async (t) => {
  const physics = () => ({
    ...emptyPhysics(),
    controlZones: [
      { x: 0, y: 0, z: 5, label: 'CENTER' },
      { x: 0, y: 0, z: -5, label: 'NORTH' },
    ],
  });
  const f = await fixture(t, { physicsFor: physics, scoreLimit: 4 });
  const a = await f.client(),
    b = await f.client();
  a.send('create', { name: 'Blue', map: 'grid', mode: 'control' });
  const first = await a.next('joined');
  b.send('join', { code: first.room.code, name: 'Red' });
  await b.next('joined');
  a.send('start');
  await a.next('started');
  await b.next('started');

  const room = f.game.rooms.get(first.room.code);
  assert.equal(room.control.index, 0);
  // Blue stands on center zone at (0,0,5); advance ticks to capture (2.2s) & score 4 pts (2.0s).
  for (let i = 0; i < 36; i++) {
    f.advance(150);
    await pause(36);
    if (!room.started) break;
  }
  assert.equal(room.control.owner, 'blue');
  assert.equal(room.started, false);
  const ended = await a.next('ended');
  assert.equal(ended.winner, 'blue');
});

test('Overdrive tracks chain multipliers and declares winner on time-up', async (t) => {
  const f = await fixture(t, { respawnMs: 50 });
  const a = await f.client(),
    b = await f.client();
  a.send('create', { name: 'Blue', map: 'grid', mode: 'overdrive' });
  const first = await a.next('joined');
  b.send('join', { code: first.room.code, name: 'Red' });
  await b.next('joined');
  a.send('start');
  await a.next('started');
  await b.next('started');

  // Headshot kill with sniper awards 125 * 1 = 125 pts.
  a.send('shoot', { weapon: 'sniper', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  const kill1 = await a.next('kill');
  assert.equal(kill1.earned, 125);
  assert.equal(kill1.chain, 1);

  // Respawn and chain second headshot within 7s -> 125 * 2 = 250 pts!
  f.advance(1050);
  await b.next('respawn');
  a.send('shoot', { weapon: 'sniper', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  const kill2 = await a.next('kill');
  assert.equal(kill2.earned, 250);
  assert.equal(kill2.chain, 2);
  assert.equal(kill2.scores.blue, 375);

  // Fast-forward past 90s buzzer.
  f.advance(90000);
  const ended = await a.next('ended');
  assert.equal(ended.winner, 'blue');
  assert.equal(ended.reason, 'time-up');
});

test('Survival eliminates players for the round, advances round on wipe, and wins match', async (t) => {
  const f = await fixture(t, { scoreLimit: 2 });
  const a = await f.client(),
    b = await f.client();
  a.send('create', { name: 'Blue', map: 'grid', mode: 'survival' });
  const first = await a.next('joined');
  b.send('join', { code: first.room.code, name: 'Red' });
  await b.next('joined');
  a.send('start');
  await a.next('started');
  await b.next('started');

  // Round 1 wipe
  a.send('shoot', { weapon: 'sniper', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  const round = await a.next('round');
  assert.equal(round.round, 1);
  assert.equal(round.winner, 'blue');
  assert.equal(round.scores.blue, 1);

  f.advance(2700);
  const rs = await a.next('roundStart');
  assert.equal(rs.round, 2);
  assert.ok(rs.room.players.every((p) => p.health === 100));

  // Round 2 wipe wins the match
  a.send('shoot', { weapon: 'sniper', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  const ended = await a.next('ended');
  assert.equal(ended.winner, 'blue');
  assert.equal(ended.room.scores.blue, 2);
});

test('Lag compensation rewinds targets, dash allows burst speed, and snapshots strip remote inventories', async (t) => {
  const f = await fixture(t);
  const { a, b, room, blueId, redId } = await f.pair();

  // Ping / pong sets shooter RTT
  a.send('ping', { t: 1234, rtt: 120 });
  const pong = await a.next('pong');
  assert.equal(pong.t, 1234);
  assert.equal(typeof pong.serverTime, 'number');

  // Target starts at (0,0,-5); advance and sidestep target to (3,0,-5) over 250ms
  const r = f.game.rooms.get(room.code);
  const target = r.players.get(redId);
  f.advance(60);
  b.send('state', { x: 0.7, y: 0, z: -5, yaw: 0, pitch: 0, weapon: 'rifle', seq: 1 });
  await pause(20);
  f.advance(60);
  b.send('state', { x: 1.4, y: 0, z: -5, yaw: 0, pitch: 0, weapon: 'rifle', seq: 2 });
  await pause(20);
  assert.ok(target.x >= 1.3, 'target has moved off center');

  // Shooter fires at historical position (0,1.65,-5) with interpMs=60 + rtt=120 => rewind=120ms!
  a.send('shoot', { weapon: 'sniper', origin: [0, 1.65, 5], direction: [0, 0, -1], interpMs: 60 });
  const dmg = await a.next('damage');
  assert.equal(dmg.id, redId);
  assert.equal(dmg.health, 0);

  // Dash permits 23 m/s burst without correction; teleport still corrected
  a.send('dash');
  f.advance(100);
  a.send('state', { x: 2.1, y: 0, z: 5, yaw: 0, pitch: 0, weapon: 'rifle', seq: 1 });
  await pause(20);
  assert.equal(r.players.get(blueId).x, 2.1, 'authorized dash burst is accepted');

  // Snapshots strip remote player inventories and emit monotonic seq
  a.clear('snapshot');
  const snap1 = await a.next('snapshot');
  const snap2 = await a.next('snapshot');
  assert.ok(snap2.seq > snap1.seq);
  const self = snap1.players.find((p) => p.id === blueId);
  const other = snap1.players.find((p) => p.id === redId);
  assert.ok(self.inventory, 'local player receives own inventory');
  assert.equal(other.inventory, undefined, 'remote player inventory is stripped');
});

test('Free For All allows toggling format and size live, disables friendly fire, and tracks individual standings', async (t) => {
  const f = await fixture(t, { scoreLimit: 2, respawnMs: 40 });
  const a = await f.client(),
    b = await f.client(),
    c = await f.client();
  a.send('create', { name: 'Alpha', map: 'grid', mode: 'elimination', ffa: true, maxPlayers: 6 });
  const joined = await a.next('joined');
  assert.equal(joined.room.ffa, true);
  assert.equal(joined.room.maxPlayers, 6);

  b.send('join', { code: joined.room.code, name: 'Beta' });
  await b.next('joined');
  await a.next('room');

  // Toggle FFA off -> teams balanced, then back on -> live sync
  b.clear('room');
  a.send('ffa', { ffa: false });
  let updated = await b.next('room');
  assert.equal(updated.ffa, false);
  b.clear('room');
  a.send('ffa', { ffa: true });
  updated = await b.next('room');
  assert.equal(updated.ffa, true);

  // Resize FFA room to 4 players
  b.clear('room');
  a.send('size', { maxPlayers: 4 });
  updated = await b.next('room');
  assert.equal(updated.maxPlayers, 4);

  c.send('join', { code: joined.room.code, name: 'Gamma' });
  await c.next('joined');
  a.send('start');
  await a.next('started');
  await b.next('started');
  await c.next('started');

  const r = f.game.rooms.get(joined.room.code);
  const pa = r.players.get(joined.id);
  const pb = [...r.players.values()].find((p) => p.name === 'Beta');
  const pc = [...r.players.values()].find((p) => p.name === 'Gamma');
  // Force Alpha & Beta onto same fallback team label to confirm FFA ignores team!
  pb.team = pa.team;
  [pa.x, pa.y, pa.z] = [0, 0, 5];
  [pb.x, pb.y, pb.z] = [0, 0, 0];
  [pc.x, pc.y, pc.z] = [0, 0, -5];

  a.send('shoot', { weapon: 'sniper', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  const k1 = await a.next('kill');
  assert.equal(k1.victimId, pb.id);
  assert.equal(pa.score, 1);

  f.advance(1100);
  a.send('shoot', { weapon: 'sniper', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  const ended = await a.next('ended');
  assert.equal(ended.winnerId, pa.id);
  assert.equal(ended.winnerName, 'Alpha');
  assert.equal(ended.standings[0].id, pa.id);
  assert.equal(ended.standings[0].score, 2);
});

test('Free For All Survival requires last operator standing and Control supports solo capture/contest', async (t) => {
  const physics = () => ({
    ...emptyPhysics(),
    controlZones: [{ x: 0, y: 0, z: 5, label: 'CENTER' }],
  });
  const f = await fixture(t, { physicsFor: physics, scoreLimit: 2 });
  const a = await f.client(),
    b = await f.client(),
    c = await f.client();
  a.send('create', { name: 'Alpha', map: 'grid', mode: 'survival', ffa: true });
  const joined = await a.next('joined');
  b.send('join', { code: joined.room.code, name: 'Beta' });
  await b.next('joined');
  c.send('join', { code: joined.room.code, name: 'Gamma' });
  await c.next('joined');
  a.send('start');
  await a.next('started');
  await b.next('started');
  await c.next('started');

  const r = f.game.rooms.get(joined.room.code);
  const pa = r.players.get(joined.id);
  const pb = [...r.players.values()].find((p) => p.name === 'Beta');
  const pc = [...r.players.values()].find((p) => p.name === 'Gamma');
  [pa.x, pa.y, pa.z] = [0, 0, 5];
  [pb.x, pb.y, pb.z] = [0, 0, 0];
  [pc.x, pc.y, pc.z] = [0, 0, -5];

  // Kill Beta -> Gamma still alive so round MUST NOT end yet
  a.send('shoot', { weapon: 'sniper', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  await a.next('kill');
  assert.equal(r.roundResetAt, 0, 'round continues while 2 operators remain alive');

  // Kill Gamma -> Alpha is last standing -> Round 1 win!
  f.advance(1100);
  a.send('shoot', { weapon: 'sniper', origin: [0, 1.65, 5], direction: [0, 0, -1] });
  const round = await a.next('round');
  assert.equal(round.winnerId, pa.id);
  assert.equal(pa.score, 1);

  // Quick FFA Control contest verification in a separate room
  const a2 = await f.client(),
    b2 = await f.client();
  a2.send('create', { name: 'One', map: 'grid', mode: 'control', ffa: true });
  const j2 = await a2.next('joined');
  b2.send('join', { code: j2.room.code, name: 'Two' });
  await b2.next('joined');
  a2.send('start');
  await a2.next('started');
  await b2.next('started');
  const rc = f.game.rooms.get(j2.room.code);
  const p1 = rc.players.get(j2.id);
  const p2 = [...rc.players.values()].find((p) => p.id !== j2.id);
  [p1.x, p1.y, p1.z] = [0, 0, 5];
  [p2.x, p2.y, p2.z] = [0, 0, 5];
  f.advance(100);
  await pause(45);
  assert.equal(rc.control.state, 'contested', 'two FFA players contest the sector');
  [p2.x, p2.y, p2.z] = [10, 0, -5];
  for (let i = 0; i < 36; i++) {
    f.advance(150);
    await pause(36);
    if (!rc.started) break;
  }
  assert.equal(rc.control.ownerId, p1.id);
  assert.equal(rc.started, false);
  const ended = await a2.next('ended');
  assert.equal(ended.winnerId, p1.id);
});
