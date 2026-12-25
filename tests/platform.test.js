import test from 'node:test';
import assert from 'node:assert/strict';
import { PlatformBridge } from '../src/platform.js';

function browser(t, url = 'https://game.example/') {
  const win = new EventTarget();
  const local = new Map();
  const globals = {
    window: win,
    location: new URL(url),
    document: { referrer: '' },
    localStorage: {
      getItem: (key) => local.get(key) ?? null,
      setItem: (key, value) => local.set(key, value),
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, key, prior);
      else delete globalThis[key];
    });
  }
  return { win, local };
}

test('standalone progress and invite IDs survive a return visit', async (t) => {
  browser(t, 'https://game.example/?room=ACDE09');
  const first = await new PlatformBridge().init();
  assert.equal(first.getInviteRoom(), 'ACDE09');
  assert.equal(await first.inviteLink('FACADE'), 'https://game.example/?room=FACADE');
  const data = { stats: { wins: 4 }, settings: { volume: 0.8 } };
  assert.equal(await first.save(data), true);
  const second = await new PlatformBridge().init();
  assert.deepEqual(await second.load(), data);
});

test('CrazyGames controls mute, identity, saves, game lifecycle, room presence and both kinds of invitations', async (t) => {
  const { win, local } = browser(t);
  document.referrer = 'https://www.crazygames.com/game/vector';
  const cloud = new Map(),
    events = [];
  let settings, join;
  win.CrazyGames = {
    SDK: {
      environment: 'crazygames',
      init: async () => events.push('init'),
      user: { isUserAccountAvailable: true, getUser: async () => ({ username: 'Selene' }) },
      data: { getItem: (key) => cloud.get(key), setItem: (key, value) => cloud.set(key, value) },
      game: {
        settings: { muteAudio: true },
        isInstantMultiplayer: true,
        addSettingsChangeListener: (fn) => {
          settings = fn;
        },
        addJoinRoomListener: (fn) => {
          join = fn;
        },
        inviteParams: { room: 'FA3456' },
        inviteLink: ({ room }) => 'https://invite.example/' + room,
        updateRoom: (input) => events.push(input),
        leftRoom: () => events.push('left'),
        loadingStart: () => events.push('loading'),
        loadingStop: () => events.push('loaded'),
        gameplayStart: () => events.push('start'),
        gameplayStop: () => events.push('stop'),
      },
    },
  };
  const platform = new PlatformBridge();
  platform.gameplayStart(); // Player began before network initialization completed.
  await platform.init();
  assert.equal(platform.username, 'Selene');
  assert.equal(platform.muted, true);
  settings({ muteAudio: false });
  assert.equal(platform.muted, false);
  assert.equal(platform.instantMultiplayer, true);
  assert.equal(platform.getInviteRoom(), 'FA3456');
  let received;
  platform.addEventListener('invite', (event) => {
    received = event.detail;
  });
  join({ room: 'FEDCBA' });
  assert.equal(received, 'FEDCBA');
  assert.equal(await platform.inviteLink(received), 'https://invite.example/FEDCBA');
  platform.gameplayStart();
  const room = { code: received, players: [{}], maxPlayers: 8 };
  platform.updateRoom(room);
  room.players = Array(8).fill({});
  platform.updateRoom(room);
  platform.updateRoom(null);
  platform.gameplayStop();
  platform.gameplayStop();
  assert.deepEqual(events, [
    'init',
    'loading',
    'loaded',
    'start',
    { roomId: received, isJoinable: true, inviteParams: { room: received } },
    { roomId: received, isJoinable: false, inviteParams: { room: received } },
    'left',
    'stop',
  ]);
  assert.equal(await platform.save({ level: 5 }), true);
  assert.deepEqual(await platform.load(), { level: 5 });
  assert.equal(cloud.size, 1);
  assert.equal(local.size, 0);
});

function mockY8(win) {
  let notify,
    user = null;
  const saved = new Map();
  const sdk = {
    init(config) {
      assert.deepEqual(config, { appId: 'test-app', autoLogin: true });
    },
    onAuth(fn) {
      notify = fn;
      fn(user);
    },
    getUser: () => user,
    login() {
      user = { pid: 'xyz', nickname: 'Juno' };
      notify(user);
    },
    logout() {
      user = null;
      notify(null);
    },
    refresh() {
      notify(user);
    },
    failedLogin() {
      notify(null, new Error('Popup dismissed'));
    },
    saveData: async ({ key, value, retries }) => {
      assert.equal(retries, true);
      saved.set(key, value);
    },
    loadData: async ({ key }) => saved.get(key) ?? null,
  };
  win.y8 = {
    emitReadyEvent: () => win.dispatchEvent(new Event('y8sdk.ready')),
    sdk: () => sdk,
  };
  return sdk;
}

test('Y8 initializes once from the ready event, preserves progress on refresh, and saves only for a signed-in player', async (t) => {
  const { win, local } = browser(t, 'https://games.y8.com/path?launch=private');
  const sdk = mockY8(win);
  const bridge = await new PlatformBridge({ y8AppId: 'test-app' }).init();
  assert.equal(bridge.ready, true);
  assert.equal(bridge.kind, 'y8');
  assert.equal(await bridge.save({ wins: 9 }), false);
  const accounts = [];
  bridge.addEventListener('auth', (event) => accounts.push(event.detail.user?.pid));
  sdk.failedLogin();
  bridge.login();
  assert.equal(bridge.username, 'Juno');
  assert.equal(await bridge.save({ stats: { wins: 5 } }), true);
  sdk.refresh();
  assert.deepEqual(await bridge.load(), { stats: { wins: 5 } });
  await assert.rejects(bridge.inviteLink('ABC123'), /room ID/);
  sdk.logout();
  assert.equal(await bridge.load(), null);
  assert.deepEqual(accounts, ['xyz', undefined]);
  assert.equal(local.size, 0);
});

test('Y8 slow saves cannot overwrite newer progress or spill queued data into another account', async (t) => {
  const { win } = browser(t);
  const sdk = mockY8(win);
  const platform = await new PlatformBridge({ platform: 'y8', y8AppId: 'test-app' }).init();
  platform.login();
  const writes = [];
  let release;
  sdk.saveData = async ({ value }) => {
    writes.push(JSON.parse(value).points);
    if (writes.length === 1)
      await new Promise((resolve) => {
        release = resolve;
      });
  };
  const first = platform.save({ points: 10 });
  await Promise.resolve();
  const updates = [platform.save({ points: 12 }), platform.save({ points: 17 })];
  assert.deepEqual(writes, [10]);
  release();
  await Promise.all([first, ...updates]);
  assert.deepEqual(writes, [10, 17]);
  sdk.loadData = async () => JSON.stringify({ points: 17 });
  const inFlight = platform.load();
  const pending = platform.save({ points: 20 });
  sdk.logout();
  assert.equal(await inFlight, null);
  assert.equal(await pending, false);
  assert.deepEqual(writes, [10, 17]);
});
