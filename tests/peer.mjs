import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
const b = await chromium.launch({ channel: 'chrome' });
const base = process.env.GAME_URL || 'http://127.0.0.1:5198';
async function page() {
  const p = await b.newPage();
  p.on('pageerror', (e) => console.log('ERROR', e.message));
  p.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) console.log(m.text().slice(0, 96));
  });
  await p.goto(base);
  await p.evaluate(async () => {
    const { RoomClient } = await import('/src/network.js');
    window.client = new RoomClient();
    if (!client.peer) throw Error('Start Vite with VITE_ROOM_TRANSPORT=peer');
    window.log = [];
    for (const e of ['room', 'started', 'snapshot', 'error', 'disconnected', 'reply'])
      client.addEventListener(e, ({ detail }) => {
        window.log.push(e);
        if (e === 'reply') window.reply = detail;
        if (e === 'snapshot') window.snap = detail;
      });
  });
  return p;
}
try {
  const host = await page();
  const lan = !!process.env.LAN;
  const code = await host.evaluate(async (lan) => (await client.create('Host', 'grid', 4, lan)).code, lan);
  console.log('Created', lan ? 'LAN' : 'online');
  const guests = await page();
  const n = +(process.env.COUNT || 1);
  for (let i = 0; i < n; i++) {
    const offer = lan ? await host.evaluate(() => client.socket.offer()) : false;
    await guests.evaluate(
      ({ code, i, offer }) => {
        const c = i ? new client.constructor() : client;
        (window.clients ??= []).push(c);
        window.reply = null;
        if (i) c.addEventListener('reply', ({ detail }) => (window.reply = detail));
        window.ready = c.join(code, 'Guest' + i, offer).then(
          (r) => r.players.length,
          (e) => e.message,
        );
      },
      { code, i, offer },
    );
    if (lan) {
      await guests.waitForFunction(() => !!window.reply, null, { timeout: 10000 });
      await host.evaluate((text) => client.socket.answer(text), await guests.evaluate(() => window.reply));
    }
    const result = await guests.evaluate(() => window.ready);
    console.log('Guest', i + 1, result);
    assert.equal(result, i < 7 ? i + 2 : 'Room is full. Ask the host for an open slot.');
  }
  await host.evaluate(() => {
    client.changeMap('relay');
    client.start();
  });
  await guests.waitForFunction(() => window.snap?.players.length >= 2, null, { timeout: 5500 });
  assert.equal(await guests.evaluate(() => window.snap.players.length), Math.min(n + 1, 8));
  if (!lan) await guests.evaluate(() => clients.forEach((c) => c.socket.peer?.disconnect()));
  // Spawn sets lastState and the simulation coalesces updates inside 12 ms.
  // A first snapshot can arrive in that interval. Use the next movement frame.
  await guests.waitForTimeout(50);
  await guests.evaluate(() => {
    window.snap = null;
    client.sendState({ x: 0, y: 0, z: 30, yaw: 0.8, pitch: 0, weapon: 'pistol' });
  });
  await guests.waitForFunction(() => window.snap?.players.some((p) => p.weapon === 'pistol'), null, {
    timeout: 5000,
  });
  assert.equal(await guests.evaluate(() => client.room.map), 'relay');
  await host.evaluate(() => client.disconnect());
  await guests.waitForFunction(() => window.log.includes('disconnected'), null, { timeout: 10000 });
  console.log('Map, start, snapshots, client state and clean host close passed');
} finally {
  await b.close();
}
