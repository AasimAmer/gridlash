import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
const errors = [];
const base = process.env.GAME_URL || 'http://localhost:5173/';
async function open(name) {
  const p = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  p.setDefaultTimeout(5000);
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => {
    const Socket = window.WebSocket;
    window.WebSocket = class extends Socket {
      constructor(...args) {
        super(...args);
        if (this.url.includes(':2567')) window.testRoomSocket = this;
      }
    };
  });
  await p.goto(base);
  await p.click('#profile');
  await p.fill('#callsign', name);
  await p.click('#confirm');
  await p.click('#multiplayer');
  return p;
}
async function capture(page, slug) {
  await page.waitForTimeout(400);
  if (process.env.SNAP) await page.screenshot({ path: 'docs/vector-' + slug + '.jpg', quality: 94 });
}
try {
  const host = await open('Nova');
  await capture(host, 'multiplayer');
  await host.click('#create-room');
  const code = await host.locator('.room-code strong').textContent();
  await host.click('#copy-link');
  const url = await host.evaluate(() => navigator.clipboard.readText());
  assert.equal(new URL(url).searchParams.get('room'), code);
  const guest = await open('Echo');
  await guest.fill('#code', code === 'ABCDEF' ? 'CD1234' : 'ABCDEF');
  await guest.press('#code', 'Enter');
  await expect(guest.locator('#room-error')).toContainText('not found');
  await guest.evaluate((value) => navigator.clipboard.writeText(value), url);
  await guest.click('#paste-code');
  await expect(guest.locator('#code')).toHaveValue(code);
  await guest.click('#join-room');
  await expect(host.locator('.red .player-row b')).toHaveText('Echo');
  if (process.env.SNAP) {
    await host.mouse.move(0, 0);
    await host.waitForSelector('#toast.visible', { state: 'hidden' });
  }
  await capture(host, 'room');
  await guest.evaluate(() => window.testRoomSocket.close());
  await expect(guest.locator('#code')).toHaveValue(code);
  await expect(guest.locator('#join-room')).toContainText('Rejoin room');
  await guest.click('#join-room');
  await expect(host.locator('.red .player-row b')).toHaveText('Echo');
  for (const [width, height] of [
    [821, 462],
    [907, 510],
    [1216, 684],
    [1366, 768],
    [390, 844],
  ]) {
    await host.setViewportSize({ width, height });
    assert(
      await host
        .locator('.modal')
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1),
      'Room overflow at ' + width,
    );
  }
  await host.click('#leave');
  await expect(guest.locator('#start-room')).toBeDisabled();
  await guest.click('#leave');
  await host.setViewportSize({ width: 1000, height: 640 });
  await host.click('#multiplayer');
  await host.locator('.size-picks label').first().click();
  await host.click('#create-room');
  const duel = await host.locator('.room-code strong').textContent();
  await guest.click('#multiplayer');
  await guest.fill('#code', duel.toLowerCase());
  await guest.click('#join-room');
  await expect(host.locator('#start-room')).toBeEnabled();
  await expect(guest.locator('#switch-team')).toHaveCount(0);
  await expect(host.locator('.player-row')).toHaveCount(2);
  assert.deepEqual(errors, []);
  console.log('Invite copy and paste, retry, room sizes, host transfer and duel setup passed.');
} finally {
  await browser.close();
}
