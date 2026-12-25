import { chromium, expect } from '@playwright/test';
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  const errors = [];
  p.on('pageerror', (e) => {
    console.error(e);
    errors.push(e.message);
  });
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url());
  });
  p.setDefaultTimeout(4200);
  const click = (s) => p.locator(s).click();
  const snap = async (id) => {
    if (!process.env.SNAP) return;
    await p.waitForTimeout(750);
    await p.screenshot({ path: '/tmp/vector-' + id + '.jpg', quality: 90 });
  };
  await p.goto(process.env.GAME_URL || 'http://localhost:5173');
  await p.evaluate(() => document.fonts.ready);
  const press = (key) => p.keyboard.press(key);
  const text = (sel, what) => expect(p.locator(sel)).toContainText(what);
  const fits = async () => {
    const bounds = await p.evaluate(() =>
      [...document.querySelectorAll('#browse button, #menu main button')]
        .filter((b) => b.offsetWidth && !b.closest('[inert]'))
        .filter((b) => {
          const r = b.getBoundingClientRect();
          return r.right > innerWidth + 2 || r.bottom > innerHeight + 2 || r.left < -2 || r.top < -2;
        })
        .map((b) => b.id || b.textContent),
    );
    expect(bounds).toEqual([]);
  };
  await snap('home');
  await click('#operators-button');
  const figure = p.locator('.operator-frame canvas');
  await expect(figure).toBeVisible();
  await expect(p.locator('[data-suit=blue]')).toHaveAttribute('aria-pressed', 'true');
  await snap('player');
  const box = await figure.boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2, { steps: 8 });
  await p.mouse.up();
  await press('ArrowLeft');
  await click('[data-suit=red]');
  await expect(p.locator('[data-suit=red]')).toHaveAttribute('aria-pressed', 'true');
  await click('.suit-zoom');
  await text('.suit-zoom', 'Close-up');
  await p.setViewportSize({ width: 640, height: 360 });
  await expect(p.locator('.suit-zoom')).toBeInViewport();
  await snap('bot');
  await press('Escape');
  await expect(figure).toHaveCount(0);
  await expect(p.locator('#operators-button')).toBeFocused();
  await p.setViewportSize({ width: 1440, height: 860 });
  await click('#mode-open');
  await snap('mode');
  for (const [width, height] of [
    [900, 900],
    [640, 360],
    [1024, 768],
    [768, 1024],
    [1440, 860],
  ]) {
    await p.setViewportSize({ width, height });
    await fits();
  }
  await press('ArrowLeft');
  await text('.brief', 'Versus');
  await press('ArrowRight');
  await click('[data-mode=circuit]');
  await snap('circuit');
  await click('#browse [data-option=rotation]');
  await expect(p.locator('.rotation img')).toHaveCount(6);
  await press('Escape');
  await text('.brief', 'Gun Circuit');
  await click('#other-tab');
  await click('[data-map=relay]');
  await snap('map');
  await click('#layout-toggle');
  await snap('layout');
  await expect(p.locator('.diagram circle')).toHaveCount(4);
  await p.setViewportSize({ width: 800, height: 500 });
  await snap('small');
  await fits();
  await p.setViewportSize({ width: 390, height: 844 });
  await snap('phone');
  await fits();
  await click('#back-lobby');
  await snap('mobilehome');
  await fits();
  await p.setViewportSize({ width: 1280, height: 720 });
  await p.reload();
  await text('#mode-open', 'Gun Circuit');
  await text('#map-open', 'relay');
  await click('#map-open');
  await click('#angle-toggle');
  await expect(p.locator('.scenery img')).toHaveAttribute('src', './relay-ground.jpg');
  await click('#layout-toggle');
  await press('ArrowRight');
  await text('.brief', 'foundry');
  await press('Escape');
  await expect(p.locator('.diagram')).toBeHidden();
  await press('Escape');
  await text('#map-open', 'foundry');
  await click('#mode-open');
  await click('[data-mode=survival]');
  await click('#browse [data-option=difficulty]');
  await click('[data-tier=hard]');
  await text('#browse [data-option=difficulty]', 'hard');
  await click('#browse [data-option=arsenal]');
  await click('[data-loadout=marksman]');
  await click('#confirm');
  await text('.brief', 'Survival');
  await text('#browse [data-option=arsenal]', 'DMR-14');
  await click('#tab-map');
  for (const id of ['grid', 'relay', 'foundry']) {
    await click('[data-map=' + id + ']');
    await click('#angle-toggle');
    await expect(p.locator('.scenery img')).toHaveAttribute('src', './' + id + '-ground.jpg');
    await p.locator('.scenery img').evaluate((img) => img.decode());
    await snap(id + '-ground');
    await click('#angle-toggle');
    await click('#layout-toggle');
    await expect(p.locator('.diagram circle')).toHaveCount(3);
    await click('#layout-toggle');
  }
  await click('#tab-mode');
  await click('[data-mode=versus]');
  await press('Enter');
  await click('#layout-toggle');
  await expect(p.locator('.diagram circle')).toHaveCount(8);
  await click('#launch');
  await p.fill('#code', 'A0F1BC');
  await click('#setup-map');
  await click('[data-map=grid]');
  await click('#other-tab');
  await text('#setup-map', 'foundry');
  await expect(p.locator('#code')).toHaveValue('A0F1BC');
  await click('#setup-map');
  await click('[data-map=relay]');
  await click('#launch');
  await text('#setup-map', 'relay');
  await expect(p.locator('#code')).toHaveValue('A0F1BC');
  await press('Escape');
  await text('#mode-open', 'Gun Circuit');
  await click('#mode-open');
  await click('[data-mode=survival]');
  await click('#back-lobby');
  await p.reload();
  await text('#quick-options', 'DMR-14');
  await text('#quick-options', 'hard');
  await text('#map-open', 'foundry');
  await text('#mode-open', 'Survival');
  expect(errors).toEqual([]);
  console.log(
    'Mode and arena selection, layouts, loadout, difficulty, keyboard, persistence, room setup and compact views passed',
  );
} finally {
  await browser.close();
}
