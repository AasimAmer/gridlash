// Render actual game voices and spatial processing in Chrome, without a microphone.
// Run with npm start, then node tests/audio.mjs [--preview].
import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage();
  const base = 'http://localhost:5173/';
  await page.route(base, (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }),
  );
  await page.goto(base);
  const result = await page.evaluate(async (preview) => {
    const { GameAudio, RELOAD_CUES } = await import('/src/audio.js');
    const { WEAPONS } = await import('/src/config.js');
    const { Vector3: V, Quaternion, Box3 } = await import('/node_modules/three/build/three.module.js');
    const rate = 44100;
    const camera = { position: new V(0, 1.65, 0), quaternion: new Quaternion() };
    const arena = { colliders: [] };
    const wall = new Box3(new V(-2, 0, -4), new V(-1, 4, 4));
    const actor = { pos: new V(), life: 1 };
    function setup(seconds) {
      const context = new OfflineAudioContext(2, Math.round(rate * seconds), rate);
      const sound = new GameAudio(context);
      sound.volume = 0.8;
      sound.listen(camera, arena, 'grid');
      return sound;
    }
    const levels = {};
    for (const name of ['left', 'turn', 'far', 'behind', 'wall', 'quiet', 'mute', 'pair', 'crouch', 'shot']) {
      camera.quaternion.setFromAxisAngle(new V(0, 1, 0), name === 'turn' ? Math.PI : 0);
      arena.colliders = name === 'wall' ? [wall] : [];
      const s = setup(0.5);
      if (name === 'mute') s.volume = 0;
      if (name === 'quiet') s.footsteps = 0;
      actor.crouch = name === 'crouch';
      const pos = new V(-4, 0.32, name === 'behind' ? 2 : -2);
      if (name === 'far') pos.set(-16, 0.32, -8);
      if (name === 'shot') s.enemy(pos);
      else s.botStep(actor, pos, 4, 1);
      if (name === 'pair') {
        s.botStep(actor, pos, 4, 1);
        s.botStep({ ...actor }, new V(4, 0.32, -2), 4, -1);
      }
      const voices = s.active.size;
      const out = await s.context.startRendering();
      const rms = (i) => Math.sqrt(out.getChannelData(i).reduce((sum, x) => sum + x * x, 0) / out.length);
      levels[name] = { left: rms(0), right: rms(1), voices };
    }
    // Turn during one long voice, then mute it while its tail is still audible.
    const moving = setup(0.6);
    moving.play('shot/sniper', 0.4, { position: new V(-5, 1.65, -2), range: 49 });
    const turn = moving.context.suspend(0.075).then(() => {
      camera.quaternion.setFromAxisAngle(new V(0, 1, 0), Math.PI);
      moving.listen(camera, arena, 'grid');
      return moving.context.resume();
    });
    const mute = moving.context.suspend(0.29).then(() => {
      moving.volume = 0;
      return moving.context.resume();
    });
    const track = await moving.context.startRendering();
    await Promise.all([turn, mute]);
    for (const [key, start, end] of [
      ['before', 0.01, 0.067],
      ['after', 0.15, 0.275],
      ['mutedTail', 0.47, 0.56],
    ]) {
      const energy = (ch) =>
        track
          .getChannelData(ch)
          .subarray(start * rate, end * rate)
          .reduce((sum, x) => sum + x * x, 0);
      levels[key] = { left: energy(0), right: energy(1) };
    }
    camera.quaternion.identity();
    if (!preview) return { levels };
    const s = setup(20);
    const c = s.context;
    const events = [];
    const at = (time, fn) => events.push([time, fn]);
    function equip(time, id) {
      at(time, () => s.equipCue(id, false));
      at(time + 0.08, () => s.equipCue(id, true));
    }
    for (const [id, t, count] of [
      ['pistol', 0.12, 2],
      ['rifle', 2.48, 5],
      ['marksman', 5.46, 2],
      ['sniper', 8.21, 1],
    ]) {
      equip(t, id);
      for (let i = 0; i < count; i++) at(t + 0.36 + i * WEAPONS[id].rate, () => s.shot(id));
      RELOAD_CUES[id].forEach((p, i) =>
        at(t + (id === 'sniper' ? 1.21 : 1.04) + p * WEAPONS[id].reload, () => s.reloadCue(id, i)),
      );
    }
    equip(11.6, 'knife');
    at(11.92, () => s.shot('knife'));
    at(11.99, () => s.contact('knife'));
    equip(12.31, 'hands');
    at(12.69, () => s.shot('hands'));
    at(12.76, () => s.contact('hands'));
    at(13.08, () => s.hit(false));
    at(13.4, () => s.hit(true));
    at(13.72, () => s.kill());
    for (let i = 0; i < 6; i++) at(14.26 + i * 0.24, () => s.step(1, 0, i % 2 ? 1 : -1, i < 3 ? 0 : 1));
    for (let i = 0; i < 15; i++)
      at(15.98 + i * 0.249, () => {
        const x = 1.25 * (i - 9);
        actor.pos.set(x, 0, -1.65);
        s.botStep(actor, new V(x, 0.32, -1.65), 4.8, i % 2 ? 1 : -1);
      });
    const tasks = events.map(([t, fn]) =>
      c.suspend(t).then(() => {
        fn();
        return c.resume();
      }),
    );
    const buffer = await c.startRendering();
    await Promise.all(tasks);
    const pcm = new Int16Array(buffer.length * 2);
    let peak = 0;
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < data.length; i++) {
        peak = Math.max(peak, Math.abs(data[i]));
        pcm[2 * i + ch] = Math.round(data[i] * 32767);
      }
    }
    let binary = '';
    const bytes = new Uint8Array(pcm.buffer);
    for (let i = 0; i < bytes.length; i += 16384)
      binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
    return { levels, rate, peak, clip: btoa(binary) };
  }, process.argv.includes('--preview'));
  const m = result.levels;
  console.table(m);
  assert(m.left.left > m.left.right * 1.25 && m.turn.right > m.turn.left * 1.25);
  assert(m.shot.left > m.shot.right * 1.25);
  assert(m.far.left < m.left.left / 3 && m.far.left > 0);
  assert(m.wall.left < m.left.left * 0.55 && m.wall.left > 0);
  assert(m.crouch.left < m.left.left / 2 && m.behind.left < m.left.left);
  assert.equal(m.mute.left + m.mute.right + m.quiet.left + m.quiet.right, 0);
  assert(m.before.left > m.before.right && m.after.right > m.after.left);
  assert(m.mutedTail.left + m.mutedTail.right < 1e-9);
  assert.equal(m.pair.voices, 2);
  assert(m.pair.right > m.left.right);
  if (result.clip) {
    assert(result.peak > 0.4 && result.peak < 1);
    const pcm = Buffer.from(result.clip, 'base64');
    const header = Buffer.alloc(44);
    header.write('RIFF');
    header.writeUInt32LE(pcm.length + 36, 4);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(2, 22);
    header.writeUInt32LE(result.rate, 24);
    header.writeUInt32LE(result.rate * 4, 28);
    header.writeUInt16LE(4, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(pcm.length, 40);
    await writeFile('docs/vector-sound.wav', Buffer.concat([header, pcm]));
    console.log('Rendered 20s stereo preview. Peak', result.peak);
  }
} finally {
  await browser.close();
}
