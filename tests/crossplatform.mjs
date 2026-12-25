import { chromium, webkit } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const PORT = 5197;
const BASE = `http://127.0.0.1:${PORT}`;
const srv = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', String(PORT)], {
  env: { ...process.env, VITE_ROOM_TRANSPORT: 'peer' },
  stdio: 'ignore',
});

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(BASE + '/');
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Vite peer test server did not start in time.');
}

// Simulate Symmetric NAT / UDP-blocked network (e.g. Android/Windows on CGNAT or isolated Wi-Fi).
const blockWebRtcInit = () => {
  const Orig = window.RTCPeerConnection;
  if (!Orig) return;
  const FakePC = function (...args) {
    const pc = new Orig(...args);
    const origSetRemote = pc.setRemoteDescription.bind(pc);
    pc.setRemoteDescription = async () => {};
    pc.addIceCandidate = async () => {};
    const origAddEvent = pc.addEventListener.bind(pc);
    const listeners = new Map();
    pc.addEventListener = (type, fn, opts) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
      return origAddEvent(type, fn, opts);
    };
    const fireFailed = () => {
      try {
        Object.defineProperty(pc, 'iceConnectionState', { get: () => 'failed', configurable: true });
        Object.defineProperty(pc, 'connectionState', { get: () => 'failed', configurable: true });
      } catch {}
      for (const fn of listeners.get('iceconnectionstatechange') || []) fn(new Event('iceconnectionstatechange'));
      for (const fn of listeners.get('connectionstatechange') || []) fn(new Event('connectionstatechange'));
      pc.oniceconnectionstatechange?.(new Event('iceconnectionstatechange'));
      pc.onconnectionstatechange?.(new Event('connectionstatechange'));
    };
    // Avoid blocking peer.connect synchronously; fail ICE shortly after negotiation starts.
    pc.createOffer = async () => {
      setTimeout(fireFailed, 150);
      return origSetRemote ? { type: 'offer', sdp: 'v=0\r\n' } : { type: 'offer', sdp: '' };
    };
    pc.setLocalDescription = async () => {
      setTimeout(fireFailed, 120);
    };
    return pc;
  };
  FakePC.prototype = Orig.prototype;
  window.RTCPeerConnection = FakePC;
};

// Block PeerJS signaling WebSocket (0.peerjs.com) to force Phase 2 Native WebRTC P2P over encrypted WSS.
const blockPeerJsWs = () => {
  const OrigWS = window.WebSocket;
  const FakeWS = function (url, protocols) {
    if (typeof url === 'string' && url.includes('peerjs')) {
      const ws = new OrigWS('ws://127.0.0.1:1/');
      return ws;
    }
    return protocols !== undefined ? new OrigWS(url, protocols) : new OrigWS(url);
  };
  FakeWS.prototype = OrigWS.prototype;
  FakeWS.CONNECTING = OrigWS.CONNECTING;
  FakeWS.OPEN = OrigWS.OPEN;
  FakeWS.CLOSING = OrigWS.CLOSING;
  FakeWS.CLOSED = OrigWS.CLOSED;
  window.WebSocket = FakeWS;
};

async function openClientPage(browser, { label, blockUdp = false, blockPeerJs = false }) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log(`  [${label} PAGEERROR]`, e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !blockUdp && !blockPeerJs) {
      console.log(`  [${label} console.error]`, m.text().slice(0, 140));
    }
  });
  if (blockUdp) await page.addInitScript(blockWebRtcInit);
  if (blockPeerJs) await page.addInitScript(blockPeerJsWs);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    const { RoomClient } = await import('/src/network.js');
    window.client = new RoomClient();
    if (!window.client.peer) throw Error('Start Vite with VITE_ROOM_TRANSPORT=peer');
    window.log = [];
    for (const e of ['room', 'started', 'snapshot', 'error', 'disconnected', 'reply', 'status']) {
      window.client.addEventListener(e, ({ detail }) => {
        window.log.push(e);
        if (e === 'reply') window.reply = detail;
        if (e === 'snapshot') window.snap = detail;
      });
    }
  });
  return page;
}

async function testOnlinePair(label, bHost, bGuest, { forceRelay = false, forceNativeP2p = false } = {}) {
  console.log(`\n[CASE] ${label}`);
  const host = await openClientPage(bHost, { label: 'HOST' });
  const guest = await openClientPage(bGuest, {
    label: 'GUEST',
    blockUdp: forceRelay,
    blockPeerJs: forceNativeP2p,
  });
  try {
    const code = await host.evaluate(async () => (await client.create('Host', 'grid', 4, false)).code);
    const joinRes = await guest.evaluate(async (code) => {
      const r = await client.join(code, 'Guest', false);
      return { n: r.players.length, transport: client.transport };
    }, code);
    console.log('  Joined:', joinRes);
    assert.equal(joinRes.n, 2);
    if (forceRelay) assert.equal(joinRes.transport, 'relay', 'expected automatic fallback to cloud relay');
    if (forceNativeP2p) assert.equal(joinRes.transport, 'p2p', 'expected native WebRTC P2P over WSS signaling');

    await host.evaluate(() => {
      client.changeMap('relay');
      client.start();
    });
    await guest.waitForFunction(() => window.snap?.players?.length === 2, null, { timeout: 8000 });
    await guest.waitForTimeout(80);
    await guest.evaluate(() => {
      window.snap = null;
      client.sendState({ x: 1, y: 0, z: 24, yaw: 0.7, pitch: 0, weapon: 'pistol' });
    });
    await guest.waitForFunction(() => window.snap?.players?.some((p) => p.weapon === 'pistol'), null, {
      timeout: 7000,
    });
    assert.equal(await guest.evaluate(() => client.room.map), 'relay');

    await host.evaluate(() => client.disconnect());
    await guest.waitForFunction(() => window.log.includes('disconnected'), null, { timeout: 10000 });
    console.log(`  PASS: ${label}`);
  } finally {
    await host.close();
    await guest.close();
  }
}

async function testFourPlayerMixed(bWebkit, bChrome) {
  console.log('\n[CASE] 4-Player Mixed OS (Mac WebKit Host + iOS WebKit P2P + Win Chrome P2P + Android Chrome Relay)');
  const host = await openClientPage(bWebkit, { label: 'MAC_HOST' });
  const ios = await openClientPage(bWebkit, { label: 'IOS_P2P' });
  const win = await openClientPage(bChrome, { label: 'WIN_P2P' });
  const android = await openClientPage(bChrome, { label: 'AND_RELAY', blockUdp: true });
  try {
    const code = await host.evaluate(async () => (await client.create('MacHost', 'grid', 4, false)).code);
    console.log('  Room code:', code);

    const results = await Promise.all([
      ios.evaluate(async (c) => ({ name: 'iOS', n: (await client.join(c, 'iOS', false)).players.length, t: client.transport }), code),
      win.evaluate(async (c) => ({ name: 'Win', n: (await client.join(c, 'Win', false)).players.length, t: client.transport }), code),
      android.evaluate(async (c) => ({ name: 'Android', n: (await client.join(c, 'Android', false)).players.length, t: client.transport }), code),
    ]);
    console.log('  Joined:', results);
    assert.equal(results[2].t, 'relay', 'Android simulated Symmetric NAT must join via relay');

    await host.waitForFunction(() => client.room?.players?.length === 4, null, { timeout: 8000 });
    await host.evaluate(() => {
      client.changeMap('foundry');
      client.start();
    });

    await Promise.all(
      [ios, win, android].map((p) =>
        p.waitForFunction(() => window.snap?.players?.length === 4, null, { timeout: 9000 }),
      ),
    );
    await android.waitForTimeout(80);
    await android.evaluate(() => {
      client.sendState({ x: 2, y: 0, z: 22, yaw: 1.1, pitch: 0, weapon: 'shotgun' });
    });

    // Every single player (including host and other P2P peers) must see Android's shotgun update!
    await Promise.all(
      [host, ios, win, android].map((p) =>
        p.waitForFunction(() => window.snap?.players?.some((pl) => pl.name === 'Android' && pl.weapon === 'shotgun'), null, {
          timeout: 8000,
        }),
      ),
    );

    await host.evaluate(() => client.disconnect());
    await Promise.all(
      [ios, win, android].map((p) =>
        p.waitForFunction(() => window.log.includes('disconnected'), null, { timeout: 10000 }),
      ),
    );
    console.log('  PASS: 4-Player Mixed OS Room');
  } finally {
    await Promise.all([host.close(), ios.close(), win.close(), android.close()]);
  }
}

async function testLanPair(label, bHost, bGuest) {
  console.log(`\n[CASE] ${label}`);
  const host = await openClientPage(bHost, { label: 'LAN_HOST' });
  const guest = await openClientPage(bGuest, { label: 'LAN_GUEST' });
  try {
    const code = await host.evaluate(async () => (await client.create('Host', 'grid', 4, true)).code);
    const offer = await host.evaluate(() => client.socket.offer());
    console.log(`  GL2 offer len=${offer.length}`);
    assert.ok(offer.startsWith('GL2-') && offer.length < 240);

    const joinPromise = guest.evaluate(
      ({ code, offer }) => client.join(code, 'Guest', offer).then((r) => r.players.length),
      { code, offer },
    );
    await guest.waitForFunction(() => !!window.reply, null, { timeout: 10000 });
    const reply = await guest.evaluate(() => window.reply);
    console.log(`  GL2 reply len=${reply.length}`);
    assert.ok(reply.startsWith('GL2-') && reply.length < 240);
    await host.evaluate((t) => client.socket.answer(t), reply);

    const n = await joinPromise;
    assert.equal(n, 2);
    await host.evaluate(() => {
      client.changeMap('citadel');
      client.start();
    });
    await guest.waitForFunction(() => window.snap?.players?.length === 2, null, { timeout: 7000 });
    await host.evaluate(() => client.disconnect());
    await guest.waitForFunction(() => window.log.includes('disconnected'), null, { timeout: 10000 });
    console.log(`  PASS: ${label}`);
  } finally {
    await host.close();
    await guest.close();
  }
}

let bChrome, bWebkit;
try {
  await waitForServer();
  bChrome = await chromium.launch({ channel: 'chrome' });
  bWebkit = await webkit.launch();

  await testOnlinePair('WebKit Host <-> Chrome Guest (Online Direct P2P)', bWebkit, bChrome);
  await testOnlinePair('Chrome Host <-> WebKit Guest (Online Direct P2P)', bChrome, bWebkit);
  await testOnlinePair('WebKit Host <-> Chrome Guest (PeerJS Blocked -> Native WebRTC P2P via WSS)', bWebkit, bChrome, {
    forceNativeP2p: true,
  });
  await testOnlinePair('WebKit Host <-> Chrome Guest (Forced Symmetric NAT Relay)', bWebkit, bChrome, {
    forceRelay: true,
  });
  await testOnlinePair('Chrome Host <-> WebKit Guest (Forced Symmetric NAT Relay)', bChrome, bWebkit, {
    forceRelay: true,
  });
  await testFourPlayerMixed(bWebkit, bChrome);
  await testLanPair('WebKit Host <-> Chrome Guest (Direct LAN GL2)', bWebkit, bChrome);
  await testLanPair('Chrome Host <-> WebKit Guest (Direct LAN GL2)', bChrome, bWebkit);

  console.log('\nALL 8 CROSS-PLATFORM MULTIPLAYER CASES PASSED!');
} finally {
  await bChrome?.close();
  await bWebkit?.close();
  srv.kill();
}
