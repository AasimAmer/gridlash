// Film a short flyover, then walk the actual player controller up one of each map's ramps.
// Run with npm start available. This capture uses the game renderer without bots or HUD.
import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  const p = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await p.route('http://localhost:5173/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }),
  );
  await p.goto('http://localhost:5173/');
  const { movie, heights, frames } = await p.evaluate(async () => {
    const { ArenaView } = await import('/src/render.js');
    const { MAPS } = await import('/src/maps.js');
    const { resetMovement, stepMovement } = await import('/src/movement.js');
    for (const [family, file] of [
      ['Title', 'barlow-condensed-latin-700-italic'],
      ['Mono', 'ibm-plex-mono-latin-500-normal'],
    ]) {
      const face = new FontFace(
        family,
        'url(/node_modules/@fontsource/' + file.split('-latin')[0] + '/files/' + file + '.woff2)',
      );
      document.fonts.add(await face.load());
    }
    const view = new ArenaView(),
      canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    document.body.append(canvas);
    const ctx = canvas.getContext('2d', { alpha: false });
    const paths = [
      { start: [-12, 19], stop: 0, turn: -1, sky: [8, 9, 20], target: 3.1 },
      { start: [-4.4, 20], stop: 5.18, turn: -1, sky: [10, 8, 17], target: 4.2 },
      { start: [6.4, 21], stop: 0, turn: 1, sky: [3, 6.6, 23], target: 3.6 },
    ];
    const heights = [],
      segment = 7,
      total = segment * 3;
    const vec = () => view.camera.position.clone();
    const player = {
      pos: vec(),
      velocity: vec(),
      eye: vec(),
      aim: 0,
      weapon: 'rifle',
      yaw: 0,
      shotAge: Infinity,
      melee: 0,
    };
    const forward = new Set(['KeyW']),
      stop = new Set(),
      quiet = { step() {} };
    const ease = (t) => {
      t = Math.max(0, Math.min(1, t));
      return t * t * (3 - 2 * t);
    };
    let previous = -1,
      elapsed = 0,
      frames = 0;
    function draw(t) {
      const i = Math.min(2, Math.floor(t / segment)),
        local = t - i * segment;
      const m = MAPS[i],
        path = paths[i],
        walk = local - 2.05;
      if (i !== previous) {
        previous = i;
        view.level(m.id);
        view.equip('rifle');
        player.pos.set(path.start[0], 0, path.start[1]);
        player.yaw = 0;
        resetMovement(player);
        elapsed = 0;
        heights[i] = 0;
      }
      if (walk < 0) {
        const [x, y, z] = path.sky;
        view.look(vec().set(x + 2.3 - 2.3 * local, y, z), 0, 0, 55);
        view.camera.lookAt(0, path.target, 0);
        view.render(0.016, [], t, null, true);
      } else {
        const end = 0.22 + (path.start[1] - path.stop) / 6.95;
        while (elapsed < walk) {
          const dt = Math.min(walk - elapsed, 1 / 120);
          player.yaw = ((path.turn * Math.PI) / 2) * ease((elapsed - end + 0.22) / 0.87);
          const moving =
            elapsed > 0.22 &&
            (elapsed < end || (elapsed > end + 0.65 && elapsed < end + 0.65 + (i === 0 ? 0.92 : 0.57)));
          stepMovement(player, moving ? forward : stop, view.map, quiet, dt, false, false);
          heights[i] = Math.max(heights[i], player.pos.y);
          elapsed += dt;
        }
        view.look(player.eye, player.yaw, 0.13 - 0.19 * ease((walk - end + 0.75) / 1.25), 73);
        view.render(
          0.016,
          [],
          t,
          {
            time: t,
            move: player.motion,
            aim: 0,
            shotAge: 10,
            shotCount: 0,
            attack: -1,
            gait: player.gait,
            reload: -1,
            draw: 1,
            scope: 0,
            melee: 0,
          },
          false,
        );
      }
      ctx.drawImage(view.gl.domElement, 0, 0, 1280, 720);
      ctx.fillStyle = '#081733e8';
      ctx.beginPath();
      ctx.moveTo(34, 32);
      ctx.lineTo(328, 32);
      ctx.lineTo(328, 108);
      ctx.lineTo(313, 123);
      ctx.lineTo(34, 123);
      ctx.fill();
      ctx.fillStyle = ['#64eaff', '#d5a8ff', '#ffb942'][i];
      ctx.fillRect(34, 32, 4, 91);
      ctx.font = '14px Mono';
      ctx.fillText('GRIDLASH    /    ARENA  0' + (i + 1), 54, 60);
      ctx.font = '40px Title';
      ctx.fillStyle = 'white';
      ctx.fillText(m.id.toUpperCase(), 53, 103);
      const w = ctx.measureText(m.id.toUpperCase()).width;
      ctx.fillStyle = '#c4d9f8';
      ctx.font = '15px Mono';
      ctx.fillText(m.subtitle, 68 + w, 101);
      ctx.fillStyle =
        'rgba(4,12,26,' +
        Math.max(
          1 - ease(local / 0.2),
          ease((local - segment + 0.22) / 0.22),
          1 - ease(Math.abs(walk) / 0.145),
        ) +
        ')';
      ctx.fillRect(0, 0, 1280, 720);
      frames++;
    }
    draw(0);
    draw(2.05);
    const stream = canvas.captureStream(60),
      chunks = [];
    const recorder = new MediaRecorder(stream, {
      mimeType: 'video/mp4;codecs=avc1.42002A',
      videoBitsPerSecond: 6200000,
    });
    const ready = new Promise((r) => (recorder.onstop = r));
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.start();
    const start = performance.now();
    await new Promise((resolve, reject) => {
      function next(now) {
        try {
          const t = Math.min(total, Math.max(0, (now - start) / 1000));
          draw(t);
          if (t < total) requestAnimationFrame(next);
          else resolve();
        } catch (e) {
          reject(e);
        }
      }
      requestAnimationFrame(next);
    });
    recorder.stop();
    await ready;
    const movie = await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result.split(',')[1]);
      r.readAsDataURL(new Blob(chunks, { type: 'video/mp4' }));
    });
    return { movie, heights, frames };
  });
  if (heights.some((y) => y < 3)) throw new Error('Incomplete route ' + heights);
  await writeFile('docs/vector-arenas.mp4', Buffer.from(movie, 'base64'));
  console.log('Filmed', frames, 'frames at peak elevations', heights);
} finally {
  await browser.close();
}
