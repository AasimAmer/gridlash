import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
const errors = [];
const page = await browser.newPage({ viewport: { width: 1200, height: 720 } });
page.setDefaultTimeout(6500);
page.on('response', (r) => {
  if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
});
page.on('pageerror', (e) => {
  console.error(e);
  errors.push(e.stack);
});
const $ = (id) => page.locator('#' + id);
const click = (id) => $(id).click();
const press = (key) => page.keyboard.press(key);
const shoot = async () => {
  await page.mouse.down();
  await page.mouse.up();
};
async function leave() {
  await press('p');
  await click('quit');
  await expect($('menu')).toBeVisible();
}
try {
  await page.goto(process.env.GAME_URL || 'http://localhost:5173');
  await page.locator('[data-nav=settings]').click();
  await page.selectOption('#difficulty', 'easy');
  await click('confirm');
  await click('deploy');
  await expect($('hud')).toBeVisible();
  await expect($('weapon-name')).toHaveText('AR-30');
  await page.mouse.down({ button: 'right' });
  await page.waitForTimeout(170);
  await page.mouse.down();
  await expect($('blue-score')).toHaveText('01', { timeout: 2200 });
  await page.mouse.up();
  await page.mouse.up({ button: 'right' });
  await press('r');
  await expect($('reload-indicator')).toHaveText('RELOADING');
  await press('5');
  await expect($('weapon-name')).toHaveText('K-01');
  await page.mouse.down();
  await page.waitForTimeout(810);
  await page.mouse.up();
  await press('q');
  await expect($('weapon-name')).toHaveText('AR-30');
  await press('r');
  await expect($('ammo')).toHaveText('30');
  await press('6');
  await expect($('weapon-name')).toHaveText('UNARMED');
  await page.mouse.down();
  await page.waitForTimeout(615);
  await page.mouse.up();
  await page.keyboard.down('w');
  await press('Space');
  await page.waitForTimeout(450);
  await page.keyboard.up('w');
  await leave();
  console.log('Grid / Elimination, scoring, quick switch and interrupted reload passed');

  await click('mode-open');
  await page.locator('[data-mode=circuit]').click();
  await click('other-tab');
  await page.locator('[data-map=relay]').click();
  await click('launch');
  await expect($('hud-map')).toContainText('RELAY');
  await expect($('weapon-name')).toHaveText('P-12');
  await press('3');
  await expect($('weapon-name')).toHaveText('P-12');
  await shoot();
  await expect($('ammo')).toHaveText('11');
  await page.waitForTimeout(225);
  await shoot();
  await expect($('ammo')).toHaveText('10');
  await leave();

  // The reactor blocks the center of Relay. Use Grid's clear lane to check advancement.
  await click('map-open');
  await page.locator('[data-map=grid]').click();
  await click('launch');
  await expect($('hud-map')).toContainText('GRID');
  await page.mouse.down({ button: 'right' });
  await page.waitForTimeout(170);
  await shoot();
  await page.waitForTimeout(230);
  await shoot();
  await page.mouse.up({ button: 'right' });
  await expect($('weapon-name')).toHaveText('DMR-14');
  await page.waitForTimeout(300);
  await page.mouse.down();
  await page.waitForTimeout(470);
  await page.mouse.up();
  await expect($('ammo')).toHaveText('13');
  await leave();
  console.log('Relay and Grid / Gun Circuit, kill-driven switching, semi-auto tap passed');

  await click('mode-open');
  await page.locator('[data-mode=survival]').click();
  await click('other-tab');
  await page.locator('[data-map=foundry]').click();
  await click('launch');
  await expect($('hud-map')).toContainText('FOUNDRY');
  await expect($('red-score')).toHaveText('02');
  await page.mouse.down({ button: 'right' });
  await page.waitForTimeout(170);
  await page.mouse.down();
  await expect($('red-score')).toHaveText('01');
  await page.mouse.up();
  await page.mouse.up({ button: 'right' });
  await press('3');
  await page.mouse.down({ button: 'right' });
  await expect($('scope')).toBeVisible();
  await expect($('scope')).toHaveCSS('opacity', '1');
  await press('v');
  await expect($('scope')).toBeHidden();
  await press('q');
  await expect($('scope')).toBeVisible();
  await expect($('scope')).toHaveCSS('opacity', '1');
  await page.mouse.up({ button: 'right' });
  await press('p');
  await click('pause-map');
  await expect(page.locator('.diagram circle')).toHaveCount(3);
  await press('Escape');
  await click('help');
  await click('done');
  const t = await $('match-time').textContent();
  await page.waitForTimeout(1100);
  assert.equal(await $('match-time').textContent(), t);
  await click('resume');
  await expect($('match-time')).not.toHaveText(t);
  await leave();
  console.log('Foundry / Survival, bot count, scope, pause and resume passed');
  await click('mode-open');
  await page.locator('[data-mode=elimination]').click();
  await click('back-lobby');
  for (const [slot, name, spent, restored] of [
    ['1', 'P-12', '11', '12'],
    ['4', 'DMR-14', '13', '14'],
  ]) {
    await click('deploy');
    await expect($('hud')).toBeVisible();
    await press(slot);
    await expect($('weapon-name')).toHaveText(name);
    await page.waitForTimeout(225);
    await shoot();
    await expect($('ammo')).toHaveText(spent);
    await press('r');
    await expect($('reload-indicator')).toHaveText('RELOADING');
    await expect($('ammo')).toHaveText(restored);
    await leave();
    console.log(name + ' reload and ammo count passed');
  }
  assert.deepEqual(errors, []);
} catch (error) {
  await page.screenshot({ path: '/tmp/vector-solo-failure.jpg' });
  throw error;
} finally {
  await browser.close();
}
