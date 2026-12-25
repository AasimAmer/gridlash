import { webkit, chromium, expect } from '@playwright/test';
for (const engine of [webkit, chromium]) {
  const browser = await engine.launch(
    engine === webkit ? {} : { channel: 'chrome', args: ['--enable-unsafe-swiftshader'] },
  );
  try {
    const p = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
    });
    const errors = [];
    p.on('pageerror', (e) => {
      console.error(e);
      errors.push(e.message);
    });
    p.setDefaultTimeout(8500);
    const snap = async (s) => {
      if (process.env.SNAP)
        await p.screenshot({ path: '/tmp/gl-' + s + engine.name() + '.jpg', scale: 'css', quality: 90 });
    };
    await p.goto(process.env.GAME_URL || 'http://127.0.0.1:5198');
    await p.waitForTimeout(900);
    await snap('portrait');
    await p.tap('#controls-button');
    await snap('setup');
    await p.tap('#done');
    await p.tap('#deploy');
    await p.waitForSelector('#touch-pad');
    await p.tap('[data-pad="aim"]');
    await expect(p.locator('[data-pad="aim"]')).toHaveAttribute('aria-pressed', 'true');
    await p.tap('[data-pad="Digit6"]');
    await expect(p.locator('[data-pad="aim"]')).toBeHidden();
    await snap('punch');
    await p.setViewportSize({ width: 844, height: 390 });
    await p.tap('[data-pad="Digit2"]');
    await expect(p.locator('[data-pad="aim"]')).toBeVisible();
    await snap('back');
    await p.tap('[data-pad="menu"]');
    await p.tap('#quit');
    await expect(p.locator('#deploy')).toBeVisible();
    expect(errors).toEqual([]);
    console.log(engine.name(), 'touch and rotation passed');
  } finally {
    await browser.close();
  }
}
