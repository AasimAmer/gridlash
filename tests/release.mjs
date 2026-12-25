import { mockSDK } from './mockSDK.mjs';
// Serve both real zip payloads from nested paths and exercise them through SDK doubles.
// LONG=1 runs a full Overdrive round in each build at native speed.
import { chromium, expect, webkit } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
const dir = mkdtempSync(join(tmpdir(), 'gridlash-check-'));
const mime = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
};
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  try {
    const file = readFileSync(join(dir, path));
    res.writeHead(200, {
      'Content-Type': mime[extname(path)] || 'application/octet-stream',
    });
    res.end(file);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
});
// A CSS collision left all cards in the DOM but squeezed them into narrow strips.
async function checkGallery(p, count) {
  await expect(p.locator('#browse .tiles button')).toHaveCount(count);
  await p.evaluate(() => document.fonts.ready);
  const issues = await p.locator('#browse').evaluate((root) => {
    const rect = (selector) => root.querySelector(selector).getBoundingClientRect();
    const rail = rect('.rail');
    const grid = rect('.tiles');
    const actions = rect('.launch');
    const cards = root.querySelectorAll('.tiles button');
    const problems = [];
    if (grid.width < innerWidth * 0.85 || grid.top < rail.bottom) problems.push('collapsed gallery');
    if (actions.bottom > innerHeight + 1 || actions.top < grid.bottom || actions.right > innerWidth + 1)
      problems.push('footer out of bounds');
    for (const card of cards) {
      const box = card.getBoundingClientRect();
      const label = card.querySelector('strong').getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      if (
        box.width < (grid.width / cards.length) * 0.85 ||
        box.height > innerHeight * 0.27 ||
        label.right > box.right ||
        label.left < box.left ||
        label.bottom > box.bottom ||
        label.top < box.top ||
        !card.contains(hit)
      )
        problems.push(card.textContent.trim());
    }
    return problems;
  });
  expect(issues, JSON.stringify(p.viewportSize())).toEqual([]);
}
async function checkSelection(p, name) {
  const original = p.viewportSize();
  const sizes = [
    [1470, 833],
    [1280, 720],
    [1024, 768],
    [800, 500],
    [640, 360],
    [390, 844],
    [907, 510],
  ];
  async function inspect(key, count) {
    for (const [width, height] of sizes) {
      await p.setViewportSize({ width, height });
      await checkGallery(p, count);
      if (process.env.SNAP && width === 1470) {
        await p.waitForTimeout(450);
        await p.screenshot({
          path: '/tmp/' + name + '-' + key + '.jpg',
          quality: 94,
          scale: 'css',
        });
      }
    }
  }
  if (name.startsWith('Y8')) {
    await p.click('[data-nav=stats]');
    await expect(p.locator('.stats-links button')).toHaveText('Overdrive rankings');
    await p.click('#done');
  }
  await p.click('#mode-open');
  await p.click('[data-mode=overdrive]');
  await inspect('modes', 5);
  await p.click('#tab-map');
  await inspect('maps', 3);
  await p.keyboard.press('Escape');
  await p.click('#multiplayer');
  await p.click('#setup-map');
  await inspect('room-maps', 3);
  await p.click('[data-map=relay]');
  await p.click('#launch');
  await expect(p.locator('#setup-map')).toHaveAttribute('data-arena', 'relay');
  await p.setViewportSize(original);
  console.log(name, 'mode, map and private room galleries passed at', sizes.length, 'sizes');
}
async function checkMatch(lan) {
  const errors = [];
  const shots = [];
  const client = async (name, instant = false, room = null) => {
    const p = await browser.newPage({ viewport: { width: 907, height: 510 } });
    p.setDefaultTimeout(25000);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('response', (r) => {
      if (!r.ok()) errors.push(r.url());
    });
    p.on('websocket', (s) => shots.push(s.url().split('?')[0]));
    await p.route('https://**/*', (route) => route.abort());
    await mockSDK(p, instant, room);
    await p.goto('http://127.0.0.1:' + server.address().port + '/' + name + '/index.html');
    if (!instant && !room) await p.click('#multiplayer');
    if (lan) await p.click('#local');
    return p;
  };
  const host = await client(lan ? 'Y8' : 'CrazyGames', !lan);
  const guest = await client(lan ? 'CrazyGames' : 'Y8');
  const snap = async (p, n) => {
    if (process.env.SNAP) {
      await p.waitForTimeout(310);
      await p.screenshot({ path: '/tmp/grid-p-' + n + '.jpg' });
    }
  };
  try {
    if (lan) await host.click('#create-room');
    await expect(host.locator('#start-room')).toBeVisible({ timeout: 24000 });
    if (lan) {
      await host.click('#copy-id');
      await expect(host.locator('#copy-pair')).toBeEnabled();
      await snap(host, 'pair');
      await guest.fill('#code', await host.inputValue('#pair-text'));
      await guest.click('#join-room');
      await guest.waitForSelector('#copy-reply');
      await host.fill('#peer-answer', await guest.inputValue('#pair-text'));
      await host.click('#accept-pair');
    } else {
      const code = await host.textContent('.room-code strong');
      expect(await host.evaluate(() => window.roomStatus)).toMatchObject({
        roomId: code,
        isJoinable: true,
        inviteParams: { room: code },
      });
      const invited = await client('CrazyGames', false, code);
      try {
        await expect(invited.locator('.room-code strong')).toHaveText(code, {
          timeout: 23000,
        });
        await invited.click('#leave');
        await expect(host.locator('#start-room')).toBeDisabled({
          timeout: 15000,
        });
        await invited.evaluate((room) => window.joinByInvite({ room }), code);
        await expect(invited.locator('.room-code strong')).toHaveText(code, {
          timeout: 23000,
        });
        await invited.click('#leave');
        await expect(host.locator('#start-room')).toBeDisabled({
          timeout: 15000,
        });
        console.log(
          'CrazyGames instant host, room status, launch invite and in-game invite passed with SDK doubles.',
        );
      } finally {
        await invited.close();
      }
      await guest.fill('#code', code);
      await guest.click('#join-room');
    }
    await expect(host.locator('#start-room')).toBeEnabled({ timeout: 20000 });
    await expect(host.locator('.team-list.red')).toContainText(lan ? 'CGUser' : 'Y8User');
    await expect(guest.locator('.team-list.blue')).toContainText(lan ? 'Y8User' : 'CGUser');
    await host.click('#room-browse');
    await checkGallery(host, 3);
    await host.click('[data-map=foundry]');
    await host.click('#launch');
    await expect(guest.locator('#room-map')).toHaveValue('foundry');
    await snap(host, lan ? 'lan' : 'online');
    await host.click('#start-room');
    for (const p of [host, guest]) {
      await expect(p.locator('#hud')).toBeVisible();
      await expect(p.locator('#hud-map')).toContainText('FOUNDRY');
    }
    await host.bringToFront();
    await host.keyboard.press('3');
    await host.mouse.down({ button: 'right' });
    await expect(host.locator('#scope')).toBeVisible();
    await host.waitForTimeout(350);
    await host.mouse.down();
    await host.mouse.up();
    await expect(host.locator('#blue-score')).toHaveText('01');
    await expect(guest.locator('#red-score')).toHaveText('01');
    await expect(guest.locator('#health')).toHaveText('100', { timeout: 6000 });
    if (lan) expect(shots).toEqual([]);
    else expect(shots.some((u) => u.includes('peerjs.com'))).toBe(true);
    for (const page of [host, guest]) {
      const log = await page.evaluate(() => window.log);
      expect(log).toContain(log[0] === 'cg' ? 'play' : 'start_versus');
      expect(log.filter((x) => ['midgame', 'start', 'next', 'reward'].includes(x))).toEqual([]);
    }
    await guest.close();
    await expect(host.locator('#outcome-title')).toHaveText('Victory', {
      timeout: 16000,
    });
    await host.click('#again');
    await host.click('#leave');
    expect(errors).toEqual([]);
    console.log(
      lan ? 'Direct LAN (no WebSockets)' : 'PeerJS Cloud',
      'cross-build join, roster, map, mirrored score, respawn and exit passed.',
    );
  } catch (e) {
    console.error(errors);
    await snap(host, 'failhost');
    if (!guest.isClosed()) await snap(guest, 'failguest');
    throw e;
  } finally {
    await host.close();
    if (!guest.isClosed()) await guest.close();
  }
}
async function check(name) {
  execFileSync('unzip', ['-q', 'final/' + name + '/Gridlash-' + name + '.zip', '-d', join(dir, name)]);
  const cg = name === 'CrazyGames';
  const p = await browser.newPage({ viewport: { width: 907, height: 510 } });
  const errors = [];
  p.setDefaultTimeout(10000);
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('response', (r) => {
    if (!r.ok()) errors.push(r.url() + ' ' + r.status());
  });
  await p.route('https://**/*', (r) => r.abort());
  await mockSDK(p);
  const shot = async (key) => {
    if (process.env.SNAP) {
      await p.waitForTimeout(350);
      await p.screenshot({
        path: '/tmp/' + name + '-' + key + '.jpg',
        quality: 86,
      });
    }
  };
  const events = () => p.evaluate(() => window.log);
  await p.goto('http://127.0.0.1:' + server.address().port + '/' + name + '/index.html');
  await expect(p.locator('#profile-name')).toHaveText(cg ? 'CGUser' : 'Y8User');
  expect((await events())[0]).toBe(cg ? 'cg' : 'y8 6b21fd8dcb85f37752369925 301703');
  await expect(p.locator('#multiplayer')).toContainText('Multiplayer');
  await shot('home');
  await checkSelection(p, name);
  await shot('rooms');
  await p.click('#challenges');
  await shot('daily');
  await p.fill('#code', 'VX-R-N-1500');
  await expect(p.locator('#challenge-tip')).toContainText('RELAY');
  await p.click('#daily-play');
  await expect(p.locator('#hud')).toBeVisible();
  expect(await events()).toContain(cg ? 'play' : 'start');
  if (process.env.LONG) {
    await expect(p.locator('#again')).toBeVisible({ timeout: 165000 });
    await expect(p.locator('.break-pending')).toHaveCount(0);
    await shot('results');
    if (!cg) {
      await p.click('#reward');
      await expect(p.locator('.result-stats')).toContainText('Double XP');
    }
    expect(await events()).toContain(cg ? 'midgame' : 'reward');
    expect(await events()).toContain('save');
    await p.click('#again');
    await expect(p.locator('#hud')).toBeVisible();
  }
  await p.evaluate(() => window.dispatchEvent(new Event('blur')));
  await p.click('#quit');
  await expect(p.locator('#deploy')).toBeVisible();
  expect(errors).toEqual([]);
  console.log(name, await events());
  await p.close();
  // A blocked platform script must leave a playable guest build.
  const guest = await browser.newPage({
    viewport: { width: 1216, height: 684 },
  });
  guest.on('pageerror', (e) => errors.push(e.message));
  const scripts = [];
  await guest.route('https://**/*', (r) => {
    scripts.push(r.request().url());
    return r.abort();
  });
  await guest.goto('http://127.0.0.1:' + server.address().port + '/' + name + '/index.html');
  await expect(guest.locator('#platform-status')).toContainText('UNAVAILABLE');
  expect(scripts).toEqual([
    cg ? 'https://sdk.crazygames.com/crazygames-sdk-v3.js' : 'https://cdn.y8.com/minimal-sdk/2-0/y8.min.js',
  ]);
  await guest.click('#deploy');
  await expect(guest.locator('#hud')).toBeVisible();
  await expect(guest.locator('.break-pending')).toHaveCount(0);
  expect(errors).toEqual([]);
  await guest.close();

  const touch = await browser.newPage({
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  touch.on('pageerror', (e) => errors.push(e.message));
  await touch.route('https://**/*', (r) => r.abort());
  await mockSDK(touch);
  await touch.goto('http://127.0.0.1:' + server.address().port + '/' + name + '/index.html');
  await touch.tap('#deploy');
  await expect(touch.locator('#touch-pad')).toBeVisible();
  if (process.env.SNAP) {
    await touch.waitForTimeout(700);
    await touch.screenshot({ path: '/tmp/' + name + '-touch.jpg', quality: 95 });
  }
  await touch.tap('[data-pad="aim"]');
  await expect(touch.locator('[data-pad="aim"]')).toHaveAttribute('aria-pressed', 'true');
  await touch.tap('[data-pad="Digit5"]');
  await expect(touch.locator('[data-pad="fire"]')).toHaveAttribute('aria-label', 'Slash');
  await touch.tap('[data-pad="menu"]');
  await touch.tap('#quit');
  await expect(touch.locator('#deploy')).toBeVisible();
  expect(errors).toEqual([]);
  await touch.close();
  console.log(name, 'packaged touch controls passed');
}
try {
  for (const portal of ['CrazyGames', 'Y8']) await check(portal);
  if (process.env.WEBKIT) {
    const wk = await webkit.launch();
    try {
      for (const name of ['CrazyGames', 'Y8']) {
        const page = await wk.newPage({
          viewport: { width: 1470, height: 833 },
          deviceScaleFactor: 2,
        });
        await page.route('https://**/*', (route) => route.abort());
        await mockSDK(page);
        await page.goto('http://127.0.0.1:' + server.address().port + '/' + name + '/index.html');
        await checkSelection(page, name + '-webkit');
        await page.close();
      }
    } finally {
      await wk.close();
    }
  }
  await checkMatch(true);
  if (process.env.ONLINE) await checkMatch(false);
} finally {
  await browser.close();
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
