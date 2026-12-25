// Capture the four real-time view models with the same Web Audio cues used in matches.
// Run against the local Vite server. No browser or microphone audio is recorded.
import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  args: ['--autoplay-policy=no-user-gesture-required'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const base = 'http://localhost:5173/';
  await page.route(base, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="margin:0"></body>' }),
  );
  await page.goto(base);
  const { movie, stats } = await page.evaluate(async () => {
    const { ArenaView } = await import('/src/render.js');
    const { WEAPONS } = await import('/src/config.js');
    const { GameAudio, RELOAD_CUES } = await import('/src/audio.js');
    for (const [family, file] of [
      ['Title', 'barlow-condensed-latin-700-italic'],
      ['Mono', 'ibm-plex-mono-latin-500-normal'],
    ]) {
      const name = file.split('-latin')[0];
      const font = new FontFace(
        family,
        'url(/node_modules/@fontsource/' + name + '/files/' + file + '.woff2)',
      );
      document.fonts.add(await font.load());
    }
    const audio = new GameAudio(),
      context = new AudioContext();
    await context.resume();
    const sink = context.createMediaStreamDestination();
    // Keep the audio stream alive during the silent lead-in. Otherwise
    // Chrome can timestamp the first sound as the start of the video.
    const silence = context.createConstantSource();
    silence.offset.value = 0;
    silence.connect(sink);
    silence.start();
    audio.context = new Proxy(context, {
      get(target, key) {
        if (key === 'destination') return sink;
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    audio.volume = 0.88;
    const view = new ArenaView(),
      canvas = document.createElement('canvas');
    view.level('grid', 'high');
    view.camera.position.set(0, 1.65, 17);
    view.camera.lookAt(0, 1.65, 0);
    canvas.width = 1280;
    canvas.height = 720;
    document.body.appendChild(canvas);
    const ctx = canvas.getContext('2d', { alpha: false });
    const ids = ['pistol', 'rifle', 'marksman', 'sniper'];
    const colors = ['#35e9ff', '#62ffdf', '#ffbd49', '#b2a3ff'];
    const lead = 0.58,
      tail = 0.66;
    const duration = ids.map((id) => WEAPONS[id].reload + lead + tail);
    const total = duration.reduce((a, b) => a + b, 0);
    function title(index, progress) {
      const spec = WEAPONS[ids[index]],
        color = colors[index];
      ctx.save();
      ctx.translate(38, 36);
      ctx.fillStyle = 'rgba(8,20,42,.92)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(273, 0);
      ctx.lineTo(273, 72);
      ctx.lineTo(253, 92);
      ctx.lineTo(0, 92);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 4, 92);
      ctx.font = '14px Mono';
      ctx.letterSpacing = '1px';
      ctx.fillText('GRIDLASH   /   RELOAD   0' + (index + 1) + '–04', 19, 26);
      ctx.font = '40px Title';
      ctx.letterSpacing = '0px';
      ctx.fillStyle = '#fff';
      ctx.fillText(spec.name, 18, 68);
      const offset = ctx.measureText(spec.name).width + 32;
      ctx.font = '15px Mono';
      ctx.fillStyle = '#cfdeef';
      ctx.fillText(spec.type.toUpperCase(), offset, 65);
      ctx.fillStyle = '#465872';
      ctx.fillRect(19, 78, 224, 3);
      ctx.fillStyle = color;
      ctx.fillRect(19, 78, 224 * Math.min(1, Math.max(0, progress)), 3);
      ctx.restore();
    }
    let prev = 0,
      active = -1,
      cue = 0,
      frames = 0,
      cues = 0,
      longest = 0;
    function draw(t) {
      let elapsed = t,
        index = 0;
      while (index < 3 && elapsed > duration[index]) elapsed -= duration[index++];
      const id = ids[index];
      if (active !== index) {
        view.equip(id);
        active = index;
        cue = 0;
      }
      const progress = (elapsed - lead) / WEAPONS[id].reload;
      const dt = t - prev;
      prev = t;
      frames++;
      longest = Math.max(dt, longest);
      const start = index ? 1 - elapsed / 0.14 : 0,
        end = index < 3 ? 1 - (duration[index] - elapsed) / 0.13 : 0;
      const switching = Math.max(0, start, end);
      view.render(
        dt,
        [],
        t,
        {
          time: t,
          move: 0,
          aim: 0,
          reload: progress >= 0 && progress <= 1 ? progress : -1,
          draw: 1 - switching,
        },
        false,
      );
      ctx.drawImage(view.gl.domElement, 0, 0, canvas.width, canvas.height);
      title(index, progress);
      // Compensate for the measured delay between Web Audio and the
      // encoded AAC track in the MP4. This applies only to the capture.
      const soundProgress = (elapsed - lead + 0.06) / WEAPONS[id].reload;
      while (soundProgress >= RELOAD_CUES[id][cue]) {
        audio.reloadCue(id, cue++);
        cues++;
      }
    }
    for (const id of ids) {
      view.equip(id);
      view.render(0.016, [], 0, { aim: 0, reload: 0.41 }, false);
    }
    draw(0);
    const stream = canvas.captureStream(60);
    stream.addTrack(sink.stream.getAudioTracks()[0]);
    const rec = new MediaRecorder(stream, {
      mimeType: 'video/mp4;codecs=avc1.42002A,mp4a.40.2',
      videoBitsPerSecond: 6200000,
      audioBitsPerSecond: 160000,
    });
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const collected = new Promise((resolve) => (rec.onstop = resolve));
    await new Promise((r) => requestAnimationFrame(r));
    rec.start();
    const zero = performance.now();
    await new Promise((resolve) => {
      function loop(time) {
        const t = Math.max(0, (time - zero) / 1000);
        draw(t);
        if (t < total) requestAnimationFrame(loop);
        else resolve();
      }
      requestAnimationFrame(loop);
    });
    rec.stop();
    await collected;
    silence.stop();
    await context.close();
    const blob = new Blob(chunks, { type: 'video/mp4' });
    const movie = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.readAsDataURL(blob);
    });
    return { movie, stats: { frames, total, cues, longest, size: blob.size } };
  });
  console.log(stats);
  await writeFile('docs/vector-reloads.mp4', Buffer.from(movie, 'base64'));
} finally {
  await browser.close();
}
