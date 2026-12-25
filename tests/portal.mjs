// A local SDK stand-in exercises portal entry points with real room sockets.
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  const errors = [];
  async function start(username, instant = false, room) {
    const p = await browser.newPage({ viewport: { width: 907, height: 510 } });
    p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript(
      ({ username, instant, room }) => {
        const storage = new Map();
        window.events = [];
        const log = (value) => window.events.push(value);
        window.CrazyGames = {
          SDK: {
            environment: 'crazygames',
            init: async () => log('init'),
            data: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
            user: { isUserAccountAvailable: true, getUser: async () => ({ username }) },
            game: {
              settings: { muteAudio: true },
              isInstantMultiplayer: instant,
              inviteParams: { room },
              addSettingsChangeListener: (fn) => (window.change = fn),
              addJoinRoomListener: (fn) => (window.invite = fn),
              loadingStart: () => log('loading'),
              loadingStop: () => log('loaded'),
              updateRoom: (r) => log(r),
              leftRoom: () => log('left'),
              gameplayStart: () => log('playing'),
              gameplayStop: () => log('stopped'),
            },
          },
        };
      },
      { username, instant, room },
    );
    await p.goto((process.env.GAME_URL || 'http://localhost:5173') + '/?platform=crazygames');
    await expect(p.locator('#profile-name')).toHaveText(username);
    return p;
  }
  const host = await start('Rook', true);
  await expect(host.locator('.room-code strong')).toBeVisible();
  const code = await host.locator('.room-code strong').textContent();
  const events = await host.evaluate(() => window.events);
  assert.deepEqual(events.slice(0, 3), ['init', 'loading', 'loaded']);
  assert.ok(events.some((ev) => ev.isJoinable && ev.inviteParams?.room === code));
  assert(!events.includes('playing'));
  const guest = await start('Neon', false, code);
  await expect(guest.locator('.team-list.blue')).toContainText('Rook');
  await expect(host.locator('.team-list.red')).toContainText('Neon');
  await guest.click('#leave');
  await expect(host.locator('#start-room')).toBeDisabled();
  await guest.evaluate((code) => window.invite({ room: code }), code);
  await expect(host.locator('#start-room')).toBeEnabled();
  await host.click('#start-room');
  await expect(guest.locator('#hud')).toBeVisible();
  await expect.poll(() => host.evaluate(() => window.events.includes('playing'))).toBe(true);
  await host.keyboard.press('p');
  await expect(host.locator('#quit')).toBeVisible();
  await host.click('#quit');
  await expect
    .poll(() => host.evaluate(() => window.events.includes('stopped') && window.events.includes('left')))
    .toBe(true);
  await expect(guest.locator('#outcome-title')).toHaveText('Victory');
  assert.deepEqual(errors, []);
  console.log(
    'Simulated CrazyGames SDK with real room sockets passed instant launch, account names, both invite paths, loading, gameplay and exit.',
  );
} finally {
  await browser.close();
}
