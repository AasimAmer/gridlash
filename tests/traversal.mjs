import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 300));
  });
  await page.route('**/src/main.js*', async (r) => {
    const response = await r.fetch();
    await r.fulfill({ response, body: (await response.text()) + '\nwindow.round=game;' });
  });
  const snap = async (name) => {
    if (process.env.SNAP) await page.screenshot({ path: '/tmp/vec-run-' + name + '.jpg', quality: 94 });
  };
  const bind = (id, i = 0) => page.locator('[data-bind="' + id + '"][data-slot="' + i + '"]');
  const press = (key) => page.keyboard.press(key);
  await page.goto('http://localhost:5173/');
  await page.click('#controls-button');
  await page.waitForTimeout(370);
  await snap('keys');
  await bind('KeyC').click();
  await press('f');
  await expect(bind('KeyC')).toHaveText('F');
  await bind('KeyW').click();
  await press('s');
  await expect(bind('KeyS')).toHaveText('W');
  await bind('KeyW').click();
  await press('w');
  await bind('KeyR', 1).click();
  await page.mouse.click(640, 340, { button: 'middle' });
  await expect(bind('KeyR', 1)).toHaveText('MMB');
  await page.click('#done');
  await page.reload();
  await page.click('#controls-button');
  await expect(bind('KeyC')).toHaveText('F');
  await page.click('#done');
  await page.click('#deploy');
  await page.waitForSelector('#hud');
  await expect(page.locator('.bottom-help')).toContainText('F CROUCH');
  await page.evaluate(() => cancelAnimationFrame(window.round.raf));
  for (const id of ['grid', 'relay', 'foundry']) {
    const d = await page.evaluate((id) => {
      const g = window.round;
      g.beginRound('elimination', id, g.settings, 'rifle');
      g.render(0);
      return g.actors.map((a) => a.pos.distanceTo(g.player.pos));
    }, id);
    assert(Math.min(...d) >= 50);
    await snap(id);
  }
  await page.keyboard.down('Shift');
  await page.keyboard.down('w');
  const advance = (n) =>
    page.evaluate((n) => {
      const g = window.round;
      for (let i = 0; i < n; i++) g.tick(0.01);
      g.render(0.016);
      return { slide: g.player.slide, y: g.player.pos.y, z: g.player.pos.z };
    }, n);
  await advance(27);
  await page.keyboard.down('f');
  const sliding = await advance(19);
  assert(sliding.slide > 0);
  await snap('slide');
  await page.keyboard.up('f');
  assert.equal((await advance(4)).slide, 0);
  await page.keyboard.up('w');
  await page.keyboard.up('Shift');
  const stats = await page.evaluate(() => {
    const g = window.round,
      p = g.player;
    const item = (kind) => {
      const s = g.arena.stations.find((a) => a.kind === kind);
      p.pos.set(s.x, s.y, s.z);
      p.velocity.setScalar(0);
      g.tick(0.01);
      g.render(0.016);
    };
    p.health = 42;
    p.damaged = 4;
    item('health');
    const health = p.health;
    item('speed');
    g.tick(0.01);
    const boost = p.boost;
    item('pad');
    for (let i = 0; i < 55; i++) g.tick(0.01);
    g.render(0.016);
    return { health, boost, y: p.pos.y };
  });
  console.log(stats);
  assert(stats.health === 82 && stats.boost > 7 && stats.y > 4.5);
  await snap('launch');
  await press('p');
  await page.click('#help');
  await page.click('#reset-keys');
  await expect(bind('KeyC')).toHaveText('C');
  await page.click('#done');
  await page.click('#resume');
  await expect(page.locator('.bottom-help')).toContainText('C CROUCH');
  assert.deepEqual(errors, []);
  console.log('Controls, binding persistence, spawns, slide, health, speed and pad passed.');
} finally {
  await browser.close();
}
