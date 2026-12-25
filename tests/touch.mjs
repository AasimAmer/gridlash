import { chromium, expect } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  const p = await browser.newPage({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 1,
  });
  const errors = [];
  p.on('pageerror', (e) => {
    console.error(e);
    errors.push(e.message);
  });
  p.setDefaultTimeout(9000);
  await p.route('**/src/main.js*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()) + '\nwindow.g=game;' });
  });
  await p.goto(process.env.GAME_URL || 'http://127.0.0.1:5198');
  await p.evaluate(async () => {
    const begin = g.beginRound;
    g.beginRound = function (...args) {
      begin.apply(this, args);
      this.actors = [];
    };
    await document.fonts.ready;
  });
  const shot = async (name) => {
    if (process.env.SNAP) {
      await p.waitForTimeout(500);
      await p.screenshot({ path: '/tmp/gl-' + name + '.jpg', quality: 90 });
    }
  };
  await shot('home');
  await p.tap('#deploy');
  await p.waitForSelector('.touch-playing');
  await shot('touch');
  const pad = (role) => '[data-pad="' + role + '"]';
  const tap = (role) => p.tap(pad(role));
  const point = async (role, id) => {
    const b = await p.locator(pad(role)).boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, id };
  };
  const c = await p.context().newCDPSession(p);
  const send = (type, ...touchPoints) =>
    c.send('Input.dispatchTouchEvent', { type: 'touch' + type, touchPoints });
  const stick = await point('stick', 1),
    forward = { ...stick, y: stick.y - 65 },
    fire = await point('fire', 2);
  await send('Start', stick);
  await send('Move', forward);
  await p.waitForFunction(() => g.touch.axis.sprint && g.player.gait.sprint > 0.4);
  await send('Start', forward, await point('crouch', 3));
  await p.waitForFunction(() => g.player.slide > 0);
  await send('End');
  await send('Start', stick, fire);
  await send('Move', forward, { ...fire, x: fire.x - 60 });
  await p.waitForFunction(
    () => g.firing && g.touch.axis.z < -0.8 && g.player.inventory.rifle.ammo < 30 && g.player.yaw > 0.01,
  );
  await send('Cancel');
  expect(await p.evaluate(() => !g.firing && !g.touch.axis.z && !g.pressed.size)).toBe(true);
  await tap('jump');
  await p.waitForFunction(() => !g.player.grounded);
  await tap('reload');
  await p.waitForFunction(() => g.player.reload >= 0);
  await tap('aim');
  expect(await p.evaluate(() => g.aiming)).toBe(true);
  await tap('Digit5');
  await expect(p.locator(pad('aim'))).toBeHidden();
  expect(await p.evaluate(() => [g.aiming, g.player.weapon])).toEqual([false, 'knife']);
  await tap('swap');
  expect(await p.evaluate(() => g.player.weapon)).toBe('rifle');
  await tap('menu');
  await p.tap('#help');
  await shot('settings');
  await p.locator('#pad-scale').evaluate((el) => (el.value = '1.16'));
  await p.selectOption('#pad-left', 'true');
  await p.selectOption('#pad-hold', 'true');
  await p.selectOption('#pad-alt', 'false');
  await p.tap('#done');
  await p.tap('#resume');
  await expect(p.locator(pad('alt'))).toBeHidden();
  expect((await point('stick', 1)).x).toBeGreaterThan(600);
  await send('Start', await point('aim', 4));
  expect(await p.evaluate(() => g.aiming)).toBe(true);
  await send('End');
  expect(await p.evaluate(() => g.aiming)).toBe(false);
  for (const [width, height] of [
    [390, 844],
    [320, 568],
    [568, 320],
    [667, 375],
    [1024, 768],
    [844, 390],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(250);
    expect(await p.evaluate(() => [innerWidth, innerHeight, visualViewport.scale])).toEqual([
      width,
      height,
      1,
    ]);
    if (width === 390 || width === 568) await shot('touch' + width);
    expect(
      await p.evaluate(() =>
        [...document.querySelectorAll('[data-pad]')]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            if (!r.width) return false;
            return (
              r.left < 0 ||
              r.right > innerWidth ||
              r.bottom > innerHeight ||
              r.top < 0 ||
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('[data-pad]') !== el
            );
          })
          .map((el) => el.dataset.pad),
      ),
      String(width),
    ).toEqual([]);
  }
  await tap('menu');
  await p.tap('#quit');
  await p.reload();
  await p.tap('#controls-button');
  await expect(p.locator('#pad-left')).toHaveValue('true');
  expect(errors).toEqual([]);
  console.log(
    'Touch movement, slide, simultaneous tracking and shooting, cancellation, jump, reload, ADS, swap, pause, layout and saved settings passed.',
  );
} finally {
  await browser.close();
}
