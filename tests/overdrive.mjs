import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(6500);
  await page.route('**/src/main.js*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()) + '\nwindow.round=game;' });
  });
  const snap = async (id) => {
    await page.waitForTimeout(430);
    if (process.env.SNAP) await page.screenshot({ path: '/tmp/vx-' + id + '.jpg', quality: 94 });
  };
  await page.goto('http://localhost:5173/');
  const click = (id) => page.click('#' + id);
  const see = (id, text) => expect(page.locator('#' + id)).toContainText(text);
  const size = (width, height) => page.setViewportSize({ width, height });
  await snap('lobby');
  await click('multiplayer');
  await snap('multi');
  for (const [w, h] of [
    [907, 510],
    [1216, 684],
    [1077, 606],
    [821, 462],
    [1366, 768],
    [1920, 1080],
    [1536, 864],
    [1280, 720],
  ]) {
    await size(w, h);
    assert(
      await page.locator('.modal').evaluate((e) => e.clientHeight + 1 >= e.scrollHeight),
      'Multiplayer setup scrolls at ' + w,
    );
  }
  await page.fill('#code', 'BADDDD!');
  await click('join-room');
  await expect(page.locator('.room-error')).not.toBeEmpty();
  await page.keyboard.press('Escape');
  await click('mode-open');
  await page.click('[data-mode=overdrive]');
  await snap('mode');
  await click('launch');
  await see('hud-mode', 'OVERDRIVE');
  await see('match-goal', '1500');
  await expect(page.locator('#learn')).toBeVisible();
  await page.evaluate(() => cancelAnimationFrame(window.round.raf));
  await snap('start');
  await page.evaluate(() => {
    const g = window.round;
    g.elapsed = 29;
    for (const a of g.actors) g.score(a, true);
    g.render(0.01);
  });
  await see('blue-score', '1250');
  await see('red-score', '4×');
  await snap('chain');
  await page.evaluate(() => {
    const g = window.round;
    g.elapsed = 74.995;
    g.tick(0.01);
    g.spawnBot(g.actors[0], [2, 0, 5]);
    g.score(g.actors[0], true);
    g.render(0.01);
  });
  await see('blue-score', '1500');
  await see('match-goal', 'DOUBLE POINTS');
  await snap('surge');
  await page.evaluate(() => {
    const g = window.round;
    g.elapsed = 89.995;
    g.tick(0.01);
  });
  await see('outcome-title', 'Victory');
  await expect(page.locator('.run-score')).toContainText('New best');
  await snap('win');
  await click('copy-score');
  const code = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(code, /VX-G-N-1500/);
  await click('quit');
  await page.reload();
  await see('mode-open', 'Best 1,500');
  await click('multiplayer');
  await page.fill('#code', code);
  await see('challenge-tip', 'Beat 1500');
  await click('join-room');
  await see('match-goal', '1525');
  await page.evaluate(() => {
    const g = window.round;
    cancelAnimationFrame(g.raf);
    g.run.score = 1500;
    g.elapsed = 89.999;
    g.tick(0.01);
  });
  await see('outcome-title', 'Defeat');
  await expect(page.locator('.run-score')).toContainText('Best 1500');
  await click('again');
  await see('match-goal', '1525');
  await page.keyboard.press('p');
  await click('quit');
  await click('multiplayer');
  await page.fill('#code', 'vx-f-h-2000');
  await click('join-room');
  await see('hud-map', 'FOUNDRY');
  await page.keyboard.press('p');
  await click('prefs');
  await expect(page.locator('#difficulty')).toHaveValue('hard');
  await expect(page.locator('#difficulty')).toBeDisabled();
  await click('confirm');
  await click('quit');
  await see('quick-options', 'normal');
  await see('map-open', 'grid');
  await size(821, 462);
  await click('multiplayer');
  await snap('small');
  await click('create-room');
  await page.waitForSelector('.room-code');
  await snap('waiting');
  await click('leave');
  assert.deepEqual(errors, []);
  console.log(
    'Portal sizes, combo scoring, final surge, records, challenge sharing, replay and solo preferences passed.',
  );
} finally {
  await browser.close();
}
