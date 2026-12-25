// Drive short, reproducible test rounds through the real game and WebGL renderer.
// The instrumented reference exists only in this browser's intercepted dev response.
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.warn(e.message);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text());
      console.warn(msg.text().slice(0, 500));
    }
  });
  await page.route('**/src/main.js*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()) + '\nwindow.round=game;' });
  });
  const snap = async (id) => {
    if (process.env.SNAP) await page.screenshot({ path: '/tmp/vector-fx-' + id + '.jpg', quality: 92 });
  };
  await page.goto('http://localhost:5173');
  await page.click('#deploy');
  await page.waitForSelector('#hud');
  await page.evaluate(() => {
    const g = window.round;
    cancelAnimationFrame(g.raf);
    const p = g.player,
      a = g.actors[0];
    Object.assign(p, { deaths: 4, kills: 12, heads: 5, best: 4, streak: 2, yaw: 0, pitch: 0 });
    g.elapsed = 84;
    g.actors = [a];
    g.hud.noticeTime = 0;
    a.pos.copy(p.pos);
    a.pos.z -= 4;
    a.yaw = Math.PI;
    a.health = 1;
    g.render(0.016);
    g.fire();
    p.shotAge = 0.009;
    g.render(0.009);
  });
  await expect(page.locator('#kill-type')).toHaveText('Headshot');
  await page.waitForTimeout(280);
  await snap('shot');
  await page.evaluate(() => {
    const g = window.round;
    for (let i = 0; i < 28; i++) {
      g.elapsed += 0.016;
      g.player.shotAge += 0.016;
      g.render(0.016);
    }
  });
  await snap('dissolve');
  await page.evaluate(() => {
    const g = window.round;
    g.elapsed += 1;
    g.spawnBot(g.actors[0], [2, 0, 6]);
    g.injure(100, g.actors[0]);
    for (let i = 0; i < 45; i++) {
      g.tick(0.016);
      g.render(0.016);
    }
  });
  await expect(page.locator('#respawn')).toBeVisible();
  await expect(page.locator('#eliminator')).toHaveText('BOT 01');
  await page.waitForTimeout(710);
  await snap('respawn');
  await page.evaluate(() => {
    const g = window.round;
    g.tick(g.player.respawn + 0.001);
    g.render(0.016);
  });
  await expect(page.locator('#death-screen')).toBeHidden();
  await expect(page.locator('#health')).toHaveText('100');
  await page.evaluate(() => {
    const g = window.round;
    g.player.kills = 39;
    g.score(g.actors[0], false);
  });
  await expect(page.locator('.won h2')).toHaveText('Victory');
  await page.waitForTimeout(720);
  await snap('win');
  await expect(page.locator('.result-score')).toContainText('40');
  await page.click('#again');
  await expect(page.locator('#hud')).toBeVisible();
  await page.evaluate(() => {
    const g = window.round;
    g.player.deaths = 39;
    g.injure(100, g.actors[0]);
  });
  await expect(page.locator('#final-death')).toBeVisible();
  await expect(page.locator('#respawn')).toBeHidden();
  await expect(page.locator('.lost h2')).toHaveText('Defeat');
  await page.waitForTimeout(680);
  await snap('loss');
  await page.click('#change-setup');
  await page.click('[data-mode=survival]');
  await page.click('#launch');
  await page.waitForSelector('#hud');
  await page.evaluate(() => {
    const g = window.round;
    g.wave = 4;
    g.player.kills = 10;
    g.elapsed = 63;
    g.player.best = 10;
    g.injure(100, g.actors[0]);
  });
  await expect(page.locator('.waves-cleared')).toContainText('3 / 8');
  await page.waitForTimeout(700);
  await snap('waves');
  for (const [width, height] of [
    [640, 360],
    [390, 770],
    [900, 500],
    [1366, 768],
  ]) {
    await page.setViewportSize({ width, height });
    await snap('loss-' + width);
    const fits = await page
      .locator('.outcome')
      .evaluate((e) => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1);
    assert(fits, 'Results overflow ' + width + 'x' + height);
  }
  await page.click('#quit');
  await expect(page.locator('#menu')).toBeVisible();
  assert.deepEqual(errors, []);
  console.log('Combat, respawn, final score, replay, survival and responsive layouts passed.');
} finally {
  await browser.close();
}
