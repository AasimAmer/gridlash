// Exercise the real result UI and SDK wrappers with a controlled round ending.
// Instrument the Vite response in the test browser only, never in a build.
import { chromium, expect } from '@playwright/test';
import { mockSDK } from './mockSDK.mjs';
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  for (const kind of ['crazygames', 'y8']) {
    const cg = kind === 'crazygames';
    const page = await browser.newPage({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 844, height: 390 },
      reducedMotion: 'reduce',
    });
    const errors = [];
    page.on('pageerror', (e) => {
      console.error(e);
      errors.push(e.message);
    });
    page.setDefaultTimeout(8500);
    await mockSDK(page);
    await page.route('https://**/*', (r) => r.abort());
    await page.route('**/src/main.js*', async (route) => {
      const response = await route.fetch();
      const code = (await response.text()).replace(
        'new PlatformBridge()',
        "new PlatformBridge({y8GameId:'301703',y8AppId:'local-test'})",
      );
      await route.fulfill({ response, body: code + '\nwindow.testRound={game,net,platform};' });
    });
    await page.goto((process.env.GAME_URL || 'http://127.0.0.1:5198') + '/?platform=' + kind);
    await expect(page.locator('#profile-name')).toHaveText(cg ? 'CGUser' : 'Y8User');
    const ads = () =>
      page.evaluate(() => log.filter((x) => ['midgame', 'reward', 'start', 'next', 'rewarded'].includes(x)));
    const launch = async (button) => {
      await page.tap('#' + button);
      await expect(page.locator('#hud')).toBeVisible();
    };
    const finish = async (won, online = false) => {
      await page.evaluate(
        ({ won, online }) => {
          const { game, net } = testRound;
          game.elapsed = 81;
          if (online) {
            game.online = true;
            game.scores = { blue: 40, red: 12 };
            net.id = 1;
            net.room = { hostId: 1, started: false, players: [] };
          }
          game.finish(won);
        },
        { won, online },
      );
      await expect(page.locator('#outcome-title')).toHaveText(won ? 'Victory' : 'Defeat');
      await expect(page.locator('.break-pending')).toHaveCount(0);
    };
    await launch('deploy');
    await finish(true);
    expect(await ads()).toEqual(cg ? ['midgame'] : ['start']);
    if (!cg) await page.tap('#skip-reward');
    if (process.env.SNAP) await page.screenshot({ path: '/tmp/gl-results-' + kind + '.jpg' });
    await launch('again');
    await finish(false);
    expect(await ads()).toEqual(cg ? ['midgame', 'midgame'] : ['start', 'next']);
    if (!cg) {
      await page.tap('#reward');
      await expect(page.locator('.result-stats')).toContainText('Double XP');
    }
    await page.tap('#quit');
    await launch('deploy');
    if (!cg) expect(await ads()).toEqual(['start', 'next', 'reward']);
    await finish(true, true);
    const before = await ads();
    await page.waitForTimeout(500);
    expect(await ads()).toEqual(before);
    await expect.poll(ads).toEqual([...before, cg ? 'midgame' : 'next']);
    await expect(page.locator('.break-pending')).toHaveCount(0);
    await page.tap('#quit');
    await launch('deploy');
    await finish(false, true);
    const last = await ads();
    await page.tap('#quit');
    await page.waitForTimeout(1900);
    expect(await ads()).toEqual(last);
    if (!cg) {
      await launch('deploy');
      await finish(true);
      const prev = await ads();
      await page.tap('#quit');
      await launch('deploy');
      expect(await ads()).toEqual([...prev, 'next']);
    }
    expect(errors).toEqual([]);
    console.log(kind, 'results passed', await ads());
    await page.close();
  }
} finally {
  await browser.close();
}
