import { chromium } from '@playwright/test';
const b = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
p.on('pageerror', (e) => console.log('pageerror', e.stack));
p.on('console', (m) => console.log(m.type(), m.text().slice(0, 400)));
const shot = async (name) => p.screenshot({ path: '/tmp/' + name + '.jpg', quality: 89 });
try {
  await p.goto('http://localhost:5173', { waitUntil: 'networkidle' });
  await p.waitForTimeout(650);
  await shot('vector-home');
  await p.setViewportSize({ width: 1280, height: 720 });
  await shot('vector-small');
  await p.locator('#deploy').click();
  await p.waitForTimeout(470);
  console.log(
    await p.evaluate(() => [
      document.pointerLockElement?.tagName,
      document.querySelector('#hud').className,
      document.querySelector('#toast').textContent,
    ]),
  );
  await shot('vector-game');
  await p.mouse.down();
  await p.waitForTimeout(440);
  await p.mouse.up();
  await p.keyboard.press('r');
  await p.waitForTimeout(440);
  await shot('vector-reload');
  await p.waitForTimeout(1300);
  await p.keyboard.press('3');
  await p.waitForTimeout(240);
  await p.mouse.down({ button: 'right' });
  await p.waitForTimeout(380);
  await shot('vector-scope');
  await p.mouse.up({ button: 'right' });
  await p.keyboard.press('p');
  await p.waitForTimeout(380);
  await shot('vector-pause');
} finally {
  await b.close();
}
