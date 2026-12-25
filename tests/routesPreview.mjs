// Capture the solo planner and the first-person handoff poses using the local client.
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
    const { Game } = await import('/src/game.js');
    const { resetBotMovement } = await import('/src/botMovement.js');
    const { updateContact } = await import('/src/botRoutes.js');
    const { Navigation } = await import('/src/physics.js');
    const { stepHandling, beginDraw, drawProgress } = await import('/src/handling.js');
    const vec = (x, y, z) => view.camera.position.clone().set(x, y, z);
    const g = Object.create(Game.prototype);
    const pos = vec(0, 0, 19),
      player = {
        pos,
        eye: pos.clone(),
        health: 100,
        shield: 0,
        weapon: 'rifle',
        gait: { sprint: 0 },
        shotAge: Infinity,
        aim: 0,
        aimVelocity: 0,
        reload: -1,
      };
    Object.assign(g, {
      view,
      player,
      profile: { speed: 3.35, accuracy: 0.38, delay: 0.8 },
      wave: 1,
      sound: { enemy() {} },
      injure() {},
    });
    // Keep the observer stationary. The game AI and body rig run normally.
    let last = -1,
      elapsed = 0,
      frames = 0,
      slot = 0;
    const total = 23,
      heights = [],
      slots = ['rifle', 'knife', 'hands', 'knife', 'pistol', 'marksman', 'sniper', 'rifle'];
    const titles = ['GRID', 'RELAY', 'FOUNDRY'];
    function draw(t) {
      const i = t < 8 ? 0 : t < 15 ? 1 : 2;
      const local = t - [0, 8, 15][i];
      if (last !== i) {
        last = i;
        const arena = view.level(MAPS[i].id);
        pos.fromArray(arena.spawns[0]);
        player.eye.copy(pos).y += 1.65;
        g.elapsed = 0;
        g.arena = arena;
        g.nav = new Navigation(arena);
        g.actors = [];
        g.contact = { pos: pos.clone(), time: 0, index: -1 };
        arena.botSpawns.forEach((at, id) => {
          const a = { id, team: 'red', pos: vec(...at) };
          g.spawnBot(a, at);
          resetBotMovement(a, Math.imul(id + 1, 2654435761) >>> 0);
          g.actors.push(a);
        });
        slot = 0;
        view.equip('rifle');
        elapsed = 0;
        heights[i] = 0;
      }
      const time = local * (i === 2 ? 0.54 : 1.22) + (i === 2 ? 5.8 : 2.7);
      while (g.elapsed < time) {
        const dt = Math.min(1 / 90, time - g.elapsed);
        g.elapsed += dt;
        updateContact(g);
        for (const a of g.actors) {
          g.updateBot(a, dt);
          heights[i] = Math.max(a.pos.y, heights[i]);
        }
      }
      let animation = null;
      if (i === 2) {
        const clock = local * 0.54;
        while (elapsed < clock) {
          const dt = Math.min(1 / 120, clock - elapsed);
          if (slot < slots.length - 1 && elapsed > 0.31 + slot * 0.564) {
            const id = slots[++slot];
            beginDraw(player, id, 74);
            player.weapon = id;
            view.equip(id, true);
          }
          stepHandling(player, false, dt, {});
          elapsed += dt;
        }
        const tr = player.transition;
        animation = {
          time: clock,
          draw: drawProgress(tr),
          equipAge: player.equipAge,
          equipFrom: player.equipFrom,
          stow: tr ? Math.min(1, tr.age / tr.exit) : 1,
        };
        view.look(player.eye, 0, 0, 74);
      } else {
        view.look(
          i === 0 ? vec(1.5, 18, 22 + local * 1.25) : vec(12 - local * 0.8, 9.6, 16 + local * 0.8),
          0,
          0,
          i === 0 ? 57 : 55,
        );
        view.camera.lookAt(i === 0 ? vec(0, 0, -3 + 2 * local) : vec(0, 2, -4 + 1.59 * local));
      }
      view.render(1 / 60, g.actors, g.elapsed, animation, i < 2);
      ctx.drawImage(view.gl.domElement, 0, 0);
      if (i !== 2) {
        for (const a of g.actors) {
          const q = a.pos.clone();
          q.y += 2.32;
          q.project(view.camera);
          const x = 640 * (1 + q.x),
            y = 360 * (1 - q.y);
          const status = {
            high: 'ASCEND',
            flank: 'FLANK',
            cover: 'TO COVER',
            hidden: 'IN COVER',
            peek: 'PEEK',
            hold: 'HOLD',
            move: 'STRAFE',
            pursuit: 'ADVANCE',
          }[a.steering.mode];
          if (!status || y < 50 || y > 690 || x < 42 || x > 1238) continue;
          ctx.fillStyle = '#091427d9';
          ctx.fillRect(x - 40, y - 16, 80, 21);
          ctx.font = '12px Mono';
          ctx.textAlign = 'center';
          ctx.fillStyle = ['high', 'flank'].includes(a.steering.mode) ? '#70f9ff' : 'white';
          ctx.fillText(status, x, y);
        }
      }
      ctx.textAlign = 'left';
      ctx.fillStyle = '#09162eef';
      ctx.fillRect(26, 26, 275, 76);
      ctx.fillStyle = '#75f4ff';
      ctx.fillRect(26, 26, 4, 76);
      ctx.font = '13px Mono';
      ctx.fillText('GRIDLASH    /    ' + titles[i], 45, 50);
      ctx.font = '30px Title';
      ctx.fillStyle = 'white';
      ctx.fillText(
        i === 2
          ? 'EQUIP   /   ' + (slots[slot] === 'hands' ? 'UNARMED' : slots[slot].toUpperCase())
          : 'BOT ROUTES',
        44,
        85,
      );
      ctx.fillStyle = 'rgba(5,14,31,' + Math.max(0, 1 - local * 5, 1 - ([8, 7, 8][i] - local) * 5) + ')';
      ctx.fillRect(0, 0, 1280, 720);
      frames++;
    }
    draw(0);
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
  await writeFile('docs/vector-routes-swaps.mp4', Buffer.from(movie, 'base64'));
  console.log('Filmed', frames, 'frames at peak elevations', heights);
} finally {
  await browser.close();
}
