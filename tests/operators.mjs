// Draw the two real rigs together, then exercise their strides in each arena.
import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 880, height: 860 } });
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('http://localhost:5173/', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }),
  );
  await page.goto('http://localhost:5173/');
  const { preview, metrics, portraits } = await page.evaluate(async () => {
    const { ArenaView } = await import('/src/render.js');
    const { operatorStage } = await import('/src/operators.js');
    const v = new ArenaView(),
      stage = operatorStage(v);
    const sheet = document.createElement('canvas');
    sheet.width = 1760;
    sheet.height = 860;
    const c = sheet.getContext('2d');
    const metrics = [];
    for (let i = 0; i < 2; i++) {
      stage.draw(1 / 60, i, i ? -0.56 : 0.79, 0.72);
      c.drawImage(v.gl.domElement, i * 880, 0);
      metrics.push([v.gl.info.render.calls, v.gl.info.render.triangles]);
    }
    // Regenerate the lobby crops from the live rigs, without a second WebGL context.
    const portraits = [];
    v.gl.setPixelRatio(1);
    v.gl.setSize(540, 540);
    const portrait = document.createElement('canvas');
    portrait.width = 480;
    portrait.height = 320;
    for (let i = 0; i < 2; i++) {
      stage.draw(0, i, i ? -0.88 : 0.88, 1.08);
      portrait.getContext('2d').drawImage(v.gl.domElement, 30, 0, 480, 320, 0, 0, 480, 320);
      portraits.push(portrait.toDataURL('image/webp', 0.93).split(',')[1]);
    }
    v.resize();
    stage.dispose();
    const preview = sheet.toDataURL('image/jpeg', 0.96).split(',')[1];
    const pos = (x, y, z) => v.camera.position.clone().set(x, y, z);
    const actors = ['blue', 'red'].map((team, i) => ({
      team,
      id: i + 1,
      life: 1,
      yaw: 0,
      pitch: 0,
      health: 100,
      aimTime: 0,
      pos: pos(i ? -0.54 : 0.54, 0, -6),
      weapon: i ? undefined : 'rifle',
    }));
    for (const map of ['grid', 'relay', 'foundry']) {
      v.level(map);
      v.look(pos(0, 1.31, -10), Math.PI, -0.08, 40);
      for (let j = 0; j < 36; j++) {
        actors.forEach((a) => {
          a.pos.z = -5 - j * 0.06;
          a.aimTime = j > 18 ? 1 : 0;
        });
        v.render(1 / 60, actors, j / 60, null, true);
      }
      for (const model of v.units) {
        model.traverse((o) => {
          if (!o.matrixWorld.elements.every(Number.isFinite)) throw new Error('Invalid transform in ' + map);
        });
      }
    }
    return { preview, metrics, portraits };
  });
  assert.deepEqual(errors, []);
  await writeFile('docs/vector-operators.jpg', Buffer.from(preview, 'base64'));
  for (const [i, team] of ['blue', 'red'].entries())
    await writeFile('public/' + team + '-suit.webp', Buffer.from(portraits[i], 'base64'));
  console.log('Rendered player and bot in all three arenas. Studio draw calls and triangle counts', metrics);
} finally {
  await browser.close();
}
