import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { GameAudio, spatialMix, RELOAD_CUES } from '../src/audio.js';
import { synthesize, RATE } from '../src/soundDesign.js';
import { WEAPONS } from '../src/config.js';

test('Every animation cue produces a finite sample with a clean release', () => {
  const keys = [
    'jump',
    'land',
    'click',
    'win','defeat','health','speed','slide','pad',
    'hit',
    'head',
    'hurt',
    'kill',
    'knife',
    'knife/thrust',
    'hands',
    'hands/heavy',
    'slash',
    'slash/thrust',
    'punch',
    'punch/heavy',
    'casing/ground/light',
    'casing/ground/heavy',
    'casing/metal/light',
    'casing/metal/heavy',
    'impact/wall',
    'impact/metal',
    'grenade/throw',
    'grenade/beep',
    'grenade/boom',
    'streak',
    'dash',
    'airjump',
    'sonar',
    'overcharge',
    'charge/railgun',
    'ready/railgun',
    'charge/shotgun',
    'ready/shotgun',
    'zone/capture',
    'zone/lost',
    'boss',
    'medal',
    'shot/bot',
  ];
  for (const surface of ['ground', 'metal']) {
    for (const player of ['local', 'remote']) keys.push('step/' + surface + '/' + player);
  }
  for (const [id, w] of Object.entries(WEAPONS)) {
    keys.push('equip/' + id + '/out', 'equip/' + id + '/ready');
    if (!w.mag) continue;
    keys.push('shot/' + id);
    RELOAD_CUES[id].forEach((_, i) => keys.push('reload/' + id + '/' + i));
  }
  for (const key of keys) {
    const sample = synthesize(key);
    assert(sample.every(Number.isFinite), key);
    assert(
      sample.some((x) => Math.abs(x) > 0.07),
      key,
    );
    assert(Math.abs(sample.at(-1)) < 0.001, key);
  }
});

test('Each loadout has its own tail and repeated shots vary', () => {
  const lengths = new Set();
  for (const id of Object.keys(RELOAD_CUES)) {
    const key = 'shot/' + id;
    const variants = [0, 1, 2, 3].map((i) => synthesize(key, i));
    lengths.add(variants[0].length);
    for (const [i, v] of variants.entries()) {
      assert(v.length > 0.15 * RATE && v.length < RATE);
      for (const previous of variants.slice(0, i)) assert(!v.every((x, j) => x === previous[j]));
    }
  }
  assert.equal(lengths.size, Object.keys(RELOAD_CUES).length);
});

test('Spatial attenuation respects elevation, range and cover without singularities', () => {
  const mix = (x, y, z, block = false) => spatialMix(new Vector3(x, y, z), 26, block);
  assert.equal(mix(0, 0, 0).pan, 0);
  assert.equal(mix(0, 0, 0).gain, 1);
  assert.equal(mix(0, 26, 0).gain, 0);
  assert.equal(mix(0, 0, 29).gain, 0);
  assert(mix(-2, 0, -1).pan < 0 && mix(2, 0, -1).pan > 0);
  const front = mix(1, 0, -3);
  for (const m of [mix(1, 6, -3), mix(1, 0, 3), mix(1, 0, -3, true)]) {
    assert(m.gain < front.gain && m.cutoff < front.cutoff);
  }
});

test('Debounce follows each remote actor and resets on a fresh spawn', () => {
  const audio = new GameAudio({ currentTime: 1 });
  const calls = [];
  audio.play = (key, level, options) => calls.push({ key, level, ...options });
  const a = { pos: new Vector3(), life: 1 };
  const b = { pos: new Vector3(0, 2, 2), life: 1, crouch: true };
  for (const actor of [a, a, b]) audio.botStep(actor, actor.pos, 3, 1);
  assert.deepEqual(
    calls.map((c) => c.key),
    ['step/ground/remote', 'step/metal/remote'],
  );
  assert(calls[1].level < calls[0].level);
  a.life++;
  audio.botStep(a, a.pos, 3, 1);
  audio.context.currentTime += 0.12;
  audio.botStep(a, a.pos, 3, 1);
  audio.botStep(b, b.pos, 0, 1);
  audio.footsteps = 0;
  audio.botStep(b, b.pos, 3, 1);
  audio.step(1, 0, 1);
  assert.equal(calls.length, 5);
  assert.equal(calls.at(-1).key, 'step/ground/local');
});
