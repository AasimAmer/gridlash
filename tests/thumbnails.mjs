// Run with the Vite dev server running to refresh the arena artwork.
import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on('pageerror', console.error);
  page.on('console', (m) => {
    if (['warning', 'error'].includes(m.type())) console.log(m.text().slice(0, 300));
  });
  await page.route('http://localhost:5173/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }),
  );
  await page.goto('http://localhost:5173/');
  await page.evaluate(async () => {
    document.body.replaceChildren();
    document.body.style = 'margin:0';
    const { ArenaView } = await import('/src/render.js');
    const view = (window.view = new ArenaView());
    document.body.append(view.gl.domElement);
  });
  for (const [id, eye, target, suffix = ''] of [
    ['grid', [11, 14, 30], [0, 2, -2]],
    ['relay', [9, 13, 25], [0, 2, 0]],
    ['foundry', [9, 13, 33], [0, 1, 0]],
    ['citadel', [12, 16, 33], [0, 3.2, 0]],
    ['grid', [-3, 1.7, 14], [-1, 3.6, 0], '-ground'],
    ['relay', [1, 1.7, 14], [0, 4.6, 0], '-ground'],
    ['foundry', [1, 1.7, 18], [0, 3.1, -1], '-ground'],
    ['citadel', [-2, 1.85, 19], [0, 3.8, 0], '-ground'],
  ]) {
    await page.evaluate(
      ({ id, eye, target }) => {
        const v = window.view;
        v.level(id);
        v.camera.position.set(...eye);
        v.camera.fov = 52;
        v.camera.updateProjectionMatrix();
        v.camera.lookAt(...target);
        v.render(0, [], 3.2, null, true);
      },
      { id, eye, target },
    );
    await page.screenshot({ path: 'public/' + id + suffix + '.jpg', quality: 92 });
  }
  // Bake dramatic public/control.jpg mode artwork showing the 3D Orthogonal Holo-Cage & Overcharge Core!
  await page.evaluate(() => {
    const v = window.view;
    v.level('citadel');
    v.camera.position.set(11, 5.2, 14);
    v.camera.fov = 56;
    v.camera.updateProjectionMatrix();
    v.camera.lookAt(0, 3.4, 0);
    v.render(0, [], 4.2, null, true, [], {
      powerCore: { active: true, pos: v.camera.position.clone().set(0, 3.4, 0) },
      control: { zone: { x: 0, y: 3.4, z: 0 }, state: 'blue', timer: 24 },
    });
  });
  await page.screenshot({ path: 'public/control.jpg', quality: 92 });
} finally {
  await browser.close();
}
