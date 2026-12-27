import { addPoints, newRun, SURGE } from './overdrive.js';
import { collect } from './stations.js';
import { actionMap, hint, wheelCode } from './controls.js';
import { deathPose } from './match.js';
import { openingBots } from './maps.js';
import { Vector3 as V, Euler } from 'three';
import { CIRCUIT, WEAPONS, WEAPON_IDS, MODES, mpModeById } from './config.js';
import { ArenaView } from './render.js';
import {
  Navigation,
  clamp,
  damp,
  getCachedNavigation,
  prewarmPhysics,
  stepGrenade,
  trace,
  tracePierce,
  visible,
  wallDistance,
} from './physics.js';
import { resetMovement, stepMovement, triggerAirJump, lookImpulse, JUMP_BUFFER } from './movement.js';
import { updateContact } from './botRoutes.js';
import { resetBotMovement, steerBot } from './botMovement.js';
import { HUD } from './hud.js';
import { CONTACT } from './actions.js';
import { beginDraw, drawProgress, scopeAmount, stepHandling, zoomOffset } from './handling.js';
import { RELOAD_CUES } from './audio.js';
import { MEDALS } from './progression.js';

const profiles = {
  easy: { speed: 2.5, accuracy: 0.26, delay: 1.1, damage: 8 },
  normal: { speed: 3.35, accuracy: 0.38, delay: 0.8, damage: 11 },
  hard: { speed: 4.25, accuracy: 0.55, delay: 0.55, damage: 14 },
};
// Four distinct AAA tactical bot archetypes (balanced so every unit stays cleanly eliminable across all weapons).
const ARCHETYPES = [
  { label: 'STRIKER', weapon: 'rifle', hp: 100, scale: 1.0, burst: 3, rate: 0.22, dmgScale: 1.0, pref: 'flank' },
  { label: 'SNIPER', weapon: 'sniper', hp: 85, scale: 0.98, burst: 1, rate: 1.45, dmgScale: 1.45, pref: 'high' },
  { label: 'VANGUARD', weapon: 'marksman', hp: 125, scale: 1.06, burst: 2, rate: 0.42, dmgScale: 1.15, pref: 'flank' },
];
const JUGGERNAUT = {
  label: 'JUGGERNAUT',
  weapon: 'marksman',
  hp: 220,
  scale: 1.22,
  burst: 4,
  rate: 0.26,
  dmgScale: 1.25,
  pref: 'flank',
  boss: true,
};
const vec = (p) => new V(p.x, p.y, p.z);
const _bDir = new V(),
  _bEye = new V(),
  _bEnd = new V(),
  _bMuzzle = new V(),
  _bLine = new V(),
  _bImpact = new V(),
  _hitOff = new V(),
  _fRand = new V(),
  _fNeg = new V(),
  _fBlast = new V(),
  _fTarget = new V();
const stock = () =>
  Object.fromEntries(WEAPON_IDS.map((id) => [id, { ammo: WEAPONS[id].mag, reserve: WEAPONS[id].reserve }]));
const choose = (items) => items[Math.floor(Math.random() * items.length)];

export class Game {
  constructor(audio, net, callbacks) {
    this.sound = audio;
    this.net = net;
    this.callbacks = callbacks;
    this.hud = new HUD();
    this.keys = new Set();
    this.active = false;
    this.paused = false;
    this._animState = {};
    this._worldFx = {};
    this._zoneVec = new V();
    this._deathEye = new V();
    this.rafAvgMs = 16.67;
    this.pace60 = false;
    this.slowHighHzTime = 0;
    this.lastPresented = 0;
    this.lastRaf = 0;
    this._loadingRoom = null;
    this.bindInput();
    this.bindNetwork();
    this.frame = this.frame.bind(this);
  }
  async preloadAndStart(mode, map, settings, loadout, room = null, target, onProgress = null, shouldAbort = null) {
    const nextFrame = () =>
      new Promise((resolve) => {
        if (typeof document !== 'undefined' && document.hidden) setTimeout(resolve, 16);
        else if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
        else setTimeout(resolve, 0);
      });
    const doneStages = new Set();
    const report = (stage, pct, label) => {
      onProgress?.({ stage, pct, label, doneStages: [...doneStages] });
    };

    this._loadingRoom = room || null;
    try {
      // Stage 1: Arena geometry, static baking, sky dome, and HDR environment cubemap.
      report('arena', 10, 'BAKING ARENA GEOMETRY & LIGHTING');
      await nextFrame();
      if (shouldAbort?.()) return false;
      this.view ??= new ArenaView(this.sound);
      const viewport = document.querySelector('#viewport');
      if (viewport && this.view.gl.domElement.parentNode !== viewport) {
        viewport.append(this.view.gl.domElement);
      }
      const arena = this.view.level(map, settings.quality, { deferShaderWarm: true });
      doneStages.add('arena');
      report('arena', 28, 'ARENA STATIC GEOMETRY READY');

      // Stage 2: Spatial collider grid, cached navigation graph, and minimap canvas.
      await nextFrame();
      if (shouldAbort?.()) return false;
      report('physics', 34, 'INDEXING COLLIDERS & NAV GRAPH');
      prewarmPhysics(arena);
      getCachedNavigation(arena);
      this.hud.prewarmRadar(map, arena);
      doneStages.add('physics');
      report('physics', 44, 'PHYSICS & TACTICAL RADAR READY');

      // Stage 3: Preload all 8 first-person weapon rigs & 3P remote loadouts in 2-per-frame slices.
      const missingWeapons = WEAPON_IDS.filter(
        (id) => !this.view.weapons[id] || (id !== 'hands' && !this.view.remoteWeapons?.has(id)),
      );
      if (missingWeapons.length) {
        for (let i = 0; i < missingWeapons.length; i += 2) {
          if (shouldAbort?.()) return false;
          const batch = missingWeapons.slice(i, i + 2);
          const builtSoFar = Math.min(WEAPON_IDS.length, WEAPON_IDS.length - missingWeapons.length + i + batch.length);
          const pct = Math.round(44 + (builtSoFar / WEAPON_IDS.length) * 24);
          report('arsenal', pct, `PRELOADING WEAPON ARSENAL (${builtSoFar}/${WEAPON_IDS.length})`);
          await nextFrame();
          if (shouldAbort?.()) return false;
          for (const wid of batch) this.view.prewarmWeapon(wid);
        }
      }
      doneStages.add('arsenal');
      report('arsenal', 68, 'WEAPON ARSENAL READY');

      // Stage 4: Pre-build bot pool (shared meshes + LODs + skeletons) & combat audio bank.
      const needUnits = !this.view.units[5];
      if (needUnits) {
        report('units', 72, 'ASSEMBLING COMBATANT UNITS');
        await nextFrame();
        if (shouldAbort?.()) return false;
        this.view.prewarmUnits(3);
        await nextFrame();
        if (shouldAbort?.()) return false;
        this.view.prewarmUnits(6);
      }
      if (this.sound?.prewarmBatch && !this.sound.warmed) {
        report('units', 78, 'SYNTHESIZING COMBAT AUDIO BANK');
        let safety = 0;
        while (!this.sound.warmed && safety++ < 12) {
          await nextFrame();
          if (shouldAbort?.()) return false;
          if (this.sound.prewarmBatch(18)) break;
        }
      }
      doneStages.add('units');
      report('units', 84, 'UNITS & AUDIO BANK READY');

      // Stage 5: Pre-compile WebGL shaders (world, bot LODs, weapons, PostFX) & warm GPU upload.
      report('shaders', 90, 'COMPILING GPU SHADERS & SHADOWS');
      await nextFrame();
      if (shouldAbort?.()) return false;
      this.view.warmShaders(loadout, true);
      doneStages.add('shaders');
      report('shaders', 100, 'DEPLOYING OPERATOR');
      await nextFrame();
      if (shouldAbort?.()) return false;

      const latestRoom = this._loadingRoom || room;
      this._loadingRoom = null;
      this.beginRound(mode, map, settings, loadout, latestRoom, target);
      this.lastFrame = performance.now();
      this.render(0);
      this.resume();
      cancelAnimationFrame(this.raf);
      this.raf = requestAnimationFrame(this.frame);
      return true;
    } finally {
      this._loadingRoom = null;
    }
  }
  start(mode, map, settings, loadout, room = null, target) {
    this.view ??= new ArenaView(this.sound);
    document.querySelector('#viewport').append(this.view.gl.domElement);
    this.beginRound(mode, map, settings, loadout, room, target);
    this.lastFrame = performance.now();
    this.render(0);
    this.resume();
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.frame);
  }
  beginRound(mode, map, settings, loadout, room = null, target) {
    this.reason = null;
    this.reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.arena = this.view.level(map, settings.quality);
    prewarmPhysics(this.arena);
    this.nav = getCachedNavigation(this.arena);
    this.ready = this.arena.stations.map(() => 0);
    this.mode = (room ? mpModeById(mode) : null) || MODES.find((m) => m.id === mode);
    if (room?.scoreLimit) this.mode = { ...this.mode, goal: room.scoreLimit };
    this.online = !!room;
    this.ffa = !!room?.ffa;
    this.winnerName = null;
    this.standings = null;
    this.run = !this.online && mode === 'overdrive' ? newRun(this.mode, settings.difficulty, target) : null;
    this.mpOverdrive =
      this.online && mode === 'overdrive'
        ? { remaining: this.mode.seconds || 90, chain: 0, chainLeft: 0, surge: false, lastCountdown: 6 }
        : null;
    this.mpRound = this.online && mode === 'survival' ? room.round || 1 : 0;
    this.scores = room?.scores ? { ...room.scores } : { blue: 0, red: 0 };
    this.interpDelay = 0.068;
    this.snapInterval = 0.033;
    this._lastSnapRecvAt = 0;
    this.serverClock = 0;
    this.lastServerTime = 0;
    this.reconcileErr = new V();
    this.lastSent = null;
    this.lastSentAt = -1;
    this.map = map;
    this.settings = settings;
    this.sound?.setMobile?.(!!this.touch?.enabled, settings.quality);
    this.configureInput();
    this.profile = profiles[this.run?.difficulty ?? settings.difficulty];
    this.loadout = loadout;
    this.player = {
      pos: new V(),
      eye: new V(),
      velocity: new V(),
      kills: 0,
      deaths: 0,
      score: 0,
      team: 'blue',
      streak: 0,
      best: 0,
      heads: 0,
      frags: 0,
      railKills: 0,
      dashKills: 0,
      captures: 0,
      medals: [],
    };
    this.elapsed = 0;
    this.wave = 1;
    this.bossSpawnedWave = 0;
    this.nextWave = 0;
    this.nextSend = 0;
    this.wheelTime = 0;
    this.hitstop = 0;
    this.grenades = [];
    this.actors = [];
    this.powerCore =
      !this.online && this.arena.powerCore
        ? { active: false, nextAt: 15, pos: new V(this.arena.powerCore.x, this.arena.powerCore.y, this.arena.powerCore.z) }
        : null;
    this.sonar = { active: false, age: 0, origin: new V(), maxRadius: 42 };
    this.control =
      mode === 'control' && this.arena.controlZones?.length
        ? {
            zones: this.arena.controlZones,
            index: 0,
            zone: this.arena.controlZones[0],
            owner: null,
            state: 'neutral',
            progress: 0,
            blue: 0,
            red: 0,
            timer: 35,
            announced: false,
          }
        : null;
    this.active = true;
    this.paused = false;
    this.hud.reset(this);
    this.spawn(room?.players.find((p) => p.id === this.net.id));
    if (room) this.snapshot(room);
    else this.newWave();
  }
  updateSettings(settings) {
    this.settings = settings;
    this.sound?.setMobile?.(!!this.touch?.enabled, settings.quality);
    this.configureInput();
    this.profile = profiles[this.run?.difficulty ?? settings.difficulty];
    this.view.level(this.map, settings.quality);
  }
  spawn(serverPlayer) {
    const p = this.player;
    const coords = this.arena.spawns;
    let point = coords[0];
    const isCircuit = this.mode.id === 'circuit';
    if (serverPlayer) {
      p.pos.copy(vec(serverPlayer));
      p.team = serverPlayer.team;
      p.kills = serverPlayer.kills ?? p.kills;
      p.deaths = serverPlayer.deaths ?? p.deaths;
    } else {
      if (p.deaths) {
        const safest = (a) =>
          Math.min(...this.actors.filter((b) => b.health > 0).map((b) => b.pos.distanceTo(new V(...a))));
        point = [...coords].sort((a, b) => safest(b) - safest(a))[0];
      }
      p.pos.set(...point);
      this.contact = { pos: p.pos.clone(), time: this.elapsed, index: -1 };
      for (const actor of this.actors) {
        const s = actor.steering;
        if (!s) continue;
        s.route = s.destination = null;
        s.mode = 'start';
        s.inView = false;
        s.memory = s.seen = s.timer = 0;
        s.routeDelay = actor.id * 0.16;
        actor.aimTime = 0;
      }
    }
    Object.assign(p, {
      health: 100,
      death: null,
      boostUntil: 0,
      yaw: serverPlayer?.yaw ?? Math.atan2(p.pos.x, p.pos.z),
      pitch: 0,
      aim: 0,
      recoil: 0,
      kick: 0,
      kickVelocity: 0,
      shotAge: Infinity,
      shotCount: 0,
      attack: -1,
      transition: null,
      equipAge: Infinity,
      equipFrom: null,
      aimVelocity: 0,
      streak: 0,
      respawn: 0,
      shield: this.online ? 0 : 2,
      reload: -1,
      melee: 0,
      inspect: 0,
      charge: 0,
      charging: false,
      overhold: 0,
      chargeLockPlayed: false,
      railAutoFire: false,
      heat: 0,
      shotCharge: 1,
      shotFov: 0,
      grenadeCd: 0,
      sonarCd: 0,
      overcharge: 0,
      shieldHp: 0,
      dashBoostAge: Infinity,
      throwAge: Infinity,
      blastShake: 0,
      killSurge: 0,
      multiKills: 0,
      multiExpires: 0,
      camRoll: 0,
      slideSide: 1,
      cooldown: 0,
      inventory: stock(),
      last: 'knife',
      damaged: 0,
      weapon: isCircuit
        ? CIRCUIT[p.kills % CIRCUIT.length]
        : serverPlayer?.weapon && WEAPONS[serverPlayer.weapon]
          ? serverPlayer.weapon
          : this.loadout,
    });
    this.reconcileErr?.setScalar(0);
    this.lastSent = null;
    if (p.weapon === 'hands') p.equipAge = 1;
    if (p.weapon === 'knife') p.last = 'rifle';
    resetMovement(p);
    this.view.equip(p.weapon);
    this.touch?.weapon(p.weapon);
    this.resetInput();
    this.hud.weapon(p.weapon, this.mode.id);
  }
  newWave() {
    const starts = openingBots(this.map, this.mode.id);
    // Keep the last three waves full without rendering nine rigs simultaneously.
    const total = this.wave === 1 ? starts.length : this.wave + 1;
    const count = Math.min(6, total);
    this.reserves = total - count;
    this.actors = [];
    for (let i = 0; i < count; i++) {
      const actor = { name: 'BOT ' + String(i + 1).padStart(2, '0'), id: i, pos: new V(), team: 'red' };
      this.actors.push(actor);
      this.spawnBot(actor, this.wave === 1 ? starts[i] : null);
    }
    if (this.mode.id === 'survival') this.hud.notice('WAVE ' + this.wave, total + ' units incoming', 1.4);
  }
  spawnBot(a, initial) {
    const candidates = [...this.arena.botSpawns, ...this.arena.spawns, ...this.arena.patrolPoints];
    const choices = candidates
      .map((c) => {
        const pt = new V(...c);
        const distance = pt.distanceTo(this.player.pos);
        const spacing = Math.min(
          10,
          ...this.actors.filter((b) => b !== a && b.health).map((b) => b.pos.distanceTo(pt)),
        );
        const hidden = !visible(this.arena.colliders, this.player.eye, pt.clone().setY(pt.y + 1.45));
        // Prefer the far side of the current encounter without forcing
        // every replacement to travel the full length of the level.
        const score =
          Math.min(34, distance) +
          spacing +
          (hidden ? 8 : 0) -
          (distance < 23 ? 50 : 0) -
          (spacing < 4 ? 80 : 0);
        return { c, score };
      })
      .sort((a, b) => b.score - a.score);
    const safe = choices.filter((o) => o.score >= choices[0].score - 5);
    a.pos.set(...(initial || choose(safe).c));
    const isBoss =
      (this.mode?.id === 'survival' &&
        (this.wave === 4 || this.wave === 8) &&
        a.id === 1 &&
        this.bossSpawnedWave !== this.wave) ||
      (this.mode?.id === 'control' && a.id === 3 && !a.life);
    if (isBoss && this.mode?.id === 'survival') {
      this.bossSpawnedWave = this.wave;
      this.hud?.notice?.('JUGGERNAUT DEPLOYED', 'Heavy armored unit incoming', 2.2);
      if (!this.paused) this.sound?.bossSpawn?.();
    }
    const arch = isBoss ? JUGGERNAUT : ARCHETYPES[a.id % ARCHETYPES.length];
    const hp =
      this.settings?.difficulty === 'easy'
        ? isBoss
          ? 160
          : Math.min(100, arch.hp)
        : arch.hp;
    Object.assign(a, {
      health: hp,
      maxHealth: hp,
      ghostHealth: hp,
      ghostHold: 0,
      archetype: arch.label,
      arch,
      weapon: arch.weapon,
      scale: arch.scale,
      life: (a.life ?? 0) + 1,
      pitch: 0,
      disabledAt: null,
      returning: false,
      aimTime: 0,
      laser: 0,
      shot: 0.45,
      burst: 0,
      yaw: Math.atan2(a.pos.x - this.player.pos.x, a.pos.z - this.player.pos.z),
      stagger: 0,
      respawn: 0,
    });
    resetBotMovement(a);
    if (a.steering) a.steering.preference = arch.pref;
  }
  updateBot(a, dt) {
    if (!a.health) {
      if ((this.mode.id !== 'survival' || a.returning) && (a.respawn -= dt) <= 0) this.spawnBot(a);
      return;
    }
    const p = this.player,
      pr = this.profile;
    const dir = _bDir.subVectors(p.pos, a.pos);
    dir.y = 0;
    const distance = dir.length();
    if (distance > 1e-6) dir.multiplyScalar(1 / distance);
    const eye = _bEye.copy(a.pos);
    eye.y += 1.54 - 0.405 * a.duck;
    const facing = -Math.sin(a.yaw) * dir.x - Math.cos(a.yaw) * dir.z;
    const aware = distance < 3.6 || facing > 0.22 || a.steering.seen > 0 || a.stagger > 0;
    let sight = false;
    if (aware && distance < 42) {
      if (a.stagger > 0 || distance < 5 || a._sightAt == null || this.elapsed >= a._sightAt) {
        sight = visible(this.arena.colliders, eye, p.eye);
        a._sightVal = sight;
        a._sightAt = this.elapsed + 0.033 + (a.id % 4) * 0.004;
      } else {
        sight = !!a._sightVal;
      }
    } else {
      a._sightVal = false;
    }
    a.stagger = Math.max(0, a.stagger - dt * 6);
    if (a.ghostHold > 0) a.ghostHold -= dt;
    else if (a.ghostHealth > a.health) a.ghostHealth = Math.max(a.health, a.ghostHealth - dt * 78);
    a.aimTime = sight ? a.aimTime + dt : 0;
    a.shot -= dt;
    const melee = !WEAPONS[p.weapon].mag;
    const pressure = this.run ? 1.08 : 1 + (this.wave - 1) * 0.05;
    steerBot(
      this,
      a,
      dt,
      dir,
      distance,
      sight,
      melee && a.id === 0,
      pressure * (distance > 30 && !sight ? 1.48 : 1),
    );
    const pitch = sight
      ? Math.atan2(p.eye.y - eye.y, Math.max(0.65, distance))
      : a.steering.seen
        ? a.pitch
        : 0;
    a.pitch = damp(a.pitch, pitch, 12, dt);
    const aligned =
      sight &&
      a.steering.mode !== 'hidden' &&
      a.duck <= 0.28 &&
      -Math.sin(a.yaw) * dir.x - Math.cos(a.yaw) * dir.z > 0.94 &&
      p.health > 0 &&
      a.stagger <= 0.72;
    const lockFrac = aligned ? clamp((a.aimTime - pr.delay * 0.38) / Math.max(0.18, pr.delay * 0.62), 0, 1) : 0;
    a.laser = damp(a.laser || 0, lockFrac, 14, dt);
    if (
      !sight ||
      a.steering.mode === 'hidden' ||
      a.duck > 0.28 ||
      -Math.sin(a.yaw) * dir.x - Math.cos(a.yaw) * dir.z < 0.97 ||
      a.aimTime < pr.delay + a.id * 0.075 ||
      a.shot > 0 ||
      !p.health ||
      p.shield > 0 ||
      a.stagger > 0.72
    )
      return;
    const arch = a.arch || ARCHETYPES[0];
    a.lastShot = this.elapsed;
    a.burst = (a.burst + 1) % arch.burst;
    a.shot = a.burst ? arch.rate : (1.1 + Math.random() * 0.85) / pressure;
    const chance =
      pr.accuracy * pressure * (distance > 20 ? 0.6 : 1) * (p.motion > 0.74 ? 0.72 : 1) * (melee ? 0.7 : 1);
    const hit = Math.random() < chance;
    const end = _bEnd.copy(p.eye);
    end.y -= 0.22;
    if (!hit) {
      end.x += dir.z * a.strafe * (0.75 + Math.random());
      end.z -= dir.x * a.strafe * (0.75 + Math.random());
      end.y += Math.random() - 0.5;
    }
    const muzzle = _bMuzzle.copy(a.pos).addScaledVector(dir, 0.84);
    muzzle.x -= dir.z * 0.073;
    muzzle.z += dir.x * 0.073;
    muzzle.y += 1.42 - 0.405 * a.duck + Math.sin(a.pitch) * 0.49;
    const line = _bLine.subVectors(end, muzzle).normalize();
    const wall = wallDistance(this.arena.colliders, muzzle, line, 80);
    const impact = _bImpact.copy(muzzle).addScaledVector(line, wall);
    const landed = hit && wall >= muzzle.distanceTo(end) - 0.03;
    this.view.trail(muzzle, landed ? end : impact, false, a.weapon);
    this.sound.enemy(eye, a.weapon === 'sniper' ? 'sniper' : a.weapon === 'marksman' ? 'marksman' : 'bot');
    if (landed) this.injure(Math.round(pr.damage * arch.dmgScale), a);
    else if (wall < 80) this.view.impact(impact);
  }
  injure(dmg, actor) {
    const p = this.player;
    if (!p.health) return;
    let remaining = dmg;
    if (p.shieldHp > 0) {
      const absorbed = Math.min(p.shieldHp, remaining);
      p.shieldHp -= absorbed;
      remaining -= absorbed;
    }
    p.health = clamp(p.health - remaining, 0, 100);
    p.damaged = 4;
    if (!this.paused) this.sound.hurt();
    this.hud.hurt(p, actor?.pos);
    if (p.health) return;
    this.sound.cut?.('slide');
    this.sound.cut?.('reload');
    this.sound.cut?.('equip');
    this.sound.cut?.('charge');
    p.charge = p.overhold = p.heat = p.shotFov = 0;
    p.charging = p.chargeLockPlayed = p.railAutoFire = false;
    p.deaths++;
    p.respawn = this.online ? 3 : 2.25;
    const offset = actor?.pos ? _hitOff.subVectors(actor.pos, p.pos) : null;
    const side = offset && offset.x * Math.cos(p.yaw) - offset.z * Math.sin(p.yaw) > 0 ? -1 : 1;
    p.death = { at: this.elapsed, killer: actor?.name || 'Opponent', side, duration: p.respawn };
    this.resetInput();
    if (this.online) return;
    this.hud.feed(actor.name, 'You', false);
    if (this.run) {
      this.run.expires = 0;
      this.run.chain = 0;
      // A respawn past the buzzer would promise another life that cannot happen.
      p.respawn = Math.min(p.respawn, this.mode.seconds - this.elapsed);
    } else if (this.mode.id === 'survival' || p.deaths >= this.mode.goal) this.finish(false);
  }
  awardMedal(id) {
    const def = MEDALS[id];
    const p = this.player;
    if (!def || !p) return;
    if (p.medals) p.medals.push(id);
    this.hud.medal?.(def);
    if (!this.paused) this.sound.medal?.();
  }
  score(actor, head, impactful = false, meta = null) {
    const p = this.player;
    p.kills++;
    p.best = Math.max(p.best, ++p.streak);
    if (head) p.heads++;
    p.multiKills = this.elapsed <= p.multiExpires ? p.multiKills + 1 : 1;
    p.multiExpires = this.elapsed + 4.5;
    const earned = this.online ? meta?.earned || 0 : this.run ? addPoints(this.run, this.elapsed, head) : 0;
    this.hud.kill(actor.name, head, meta?.chain || p.streak, earned);
    if (!this.paused) this.sound.kill(meta?.chain || this.run?.chain);
    if (p.multiKills >= 2) {
      this.hud.streak?.(p.multiKills);
      if (!this.paused) this.sound.streak?.(p.multiKills);
    }
    if (!this.online) {
      if (meta?.frag) {
        p.frags++;
        this.awardMedal('demolitionist');
      } else if (actor.arch?.boss) {
        this.awardMedal('apex');
      } else if (meta?.collateral) {
        this.awardMedal('collateral');
      } else if (head && meta?.distance >= 28) {
        this.awardMedal('deadeye');
      } else if (!p.grounded && p.pos.y > 0.6) {
        this.awardMedal('airborne');
      } else if (p.dashBoostAge < 1.3) {
        p.dashKills++;
        this.awardMedal('phantom');
      } else if (!WEAPONS[p.weapon].mag || (p.weapon === 'shotgun' && meta?.distance <= 8)) {
        this.awardMedal('cqb');
      }
      if (p.weapon === 'railgun' && !meta?.frag) p.railKills++;
    }
    if (!this.reduced && (head || impactful || !WEAPONS[p.weapon].mag || actor.arch?.boss)) {
      p.killSurge = 1;
      this.hitstop = 0.022;
    }
    if (this.online) return;
    actor.health = 0;
    actor.disabledAt = this.elapsed;
    actor.respawn = 2 + Math.random() * 1.4;
    this.hud.feed('You', actor.name, true);
    p.health = Math.min(100, p.health + 18);
    if (this.mode.id === 'survival') {
      if (this.reserves) {
        this.reserves--;
        actor.returning = true;
      } else if (!this.actors.some((b) => b.health || b.returning)) {
        if (this.wave === this.mode.goal) return this.finish(true);
        this.nextWave = 3;
      }
    } else if (this.run) {
      actor.respawn = 1.25;
      if (this.run.chain === 4) p.boostUntil = Math.max(p.boostUntil, this.run.expires);
    } else if (this.mode.id === 'control') {
      if (this.control) {
        this.control.blue = Math.min(this.mode.goal, this.control.blue + 2);
        if (this.control.blue >= this.mode.goal) this.finish(true);
      }
    } else if (p.kills >= this.mode.goal) this.finish(true);
    else if (this.mode.id === 'circuit') {
      const id = CIRCUIT[p.kills % CIRCUIT.length];
      p.inventory[id] = stock()[id];
      this.swap(id, true);
    }
  }
  swap(id, forced = false) {
    const p = this.player;
    if (!p.health || !WEAPONS[id] || id === p.weapon) return;
    if (!forced && this.mode.id === 'circuit') {
      this.hud.notice('GUN CIRCUIT', this.online ? 'Eliminate an opponent to switch' : 'Eliminate a bot to switch', 0.9);
      return;
    }
    beginDraw(p, id, this.settings.fov);
    p.last = p.weapon;
    p.weapon = id;
    p.reload = -1;
    p.melee = 0;
    p.inspect = 0;
    p.charge = 0;
    p.charging = false;
    p.overhold = 0;
    p.chargeLockPlayed = false;
    p.railAutoFire = false;
    p.heat = 0;
    p.shotCharge = 1;
    p.shotFov = 0;
    this.sound.cut?.('charge');
    p.attack = -1;
    p.kick = p.kickVelocity = 0;
    p.shotAge = Infinity;
    p.recoil = 0;
    this.view.equip(id, true);
    this.sound.equipCue?.(id, false);
    this.hud.weapon(id, this.mode.id);
    this.touch?.weapon(id);
    if (this.online) this.transmit(true);
  }
  reload() {
    const p = this.player,
      s = WEAPONS[p.weapon],
      inv = p.inventory[p.weapon];
    if (!p.health || p.reload >= 0 || !s.mag || inv.ammo === s.mag || !inv.reserve) return;
    p.reload = 0;
    p.inspect = 0;
    p.charge = 0;
    p.charging = false;
    p.overhold = 0;
    p.chargeLockPlayed = false;
    p.railAutoFire = false;
    this.sound.cut?.('charge');
    this.sound.reloadCue?.(p.weapon, 0);
    if (this.online) this.net.reload(p.weapon);
  }
  fire(chargePower = 1) {
    const p = this.player,
      s = WEAPONS[p.weapon],
      inv = p.inventory[p.weapon];
    if (!p.health || p.reload >= 0 || p.cooldown > 0) return;
    if (s.mag && !inv.ammo) {
      this.reload();
      return;
    }
    p.cooldown = s.rate;
    p.shield = 0;
    p.inspect = 0;
    if (!s.mag) {
      p.attack++;
      p.melee = 0.001;
      this.sound.shot(p.weapon, p.attack, p.pos.y);
      return;
    }
    this.sound.cut?.('charge');
    p.charging = false;
    p.railAutoFire = false;
    p.chargeLockPlayed = false;
    p.overhold = 0;
    this.sound.shot(p.weapon, p.attack, p.pos.y);
    inv.ammo--;
    p.shotAge = 0;
    p.shotCount++;
    this.resolveAttack(chargePower);
  }
  resolveAttack(chargePower = 1) {
    const p = this.player,
      s = WEAPONS[p.weapon];
    const dir = new V(0, 0, -1).applyEuler(new Euler(p.pitch + p.kick, p.yaw, 0, 'YXZ'));
    const spread =
      s.spread *
      (1 - p.aim * 0.97) *
      (0.24 + p.motion * 0.7 + p.recoil * 1.9 + (!p.grounded ? 1 : 0)) *
      (p.crouch ? 0.6 : 1);
    const overMul = p.overcharge > 0 ? 1.35 : 1.0;
    const muzzleStart = () =>
      new V(0.17 * (1 - p.aim), -0.13, -0.7).applyQuaternion(this.view.camera.quaternion).add(p.eye);
    const hurtActor = (actor, end, head, dmg, power, distance, meta) => {
      actor.health = Math.max(0, actor.health - dmg);
      actor.ghostHold = 0.2;
      actor.stagger = 1;
      actor.lastHit = this.elapsed;
      actor.hitSide =
        (end.x - actor.pos.x) * Math.cos(actor.yaw) - (end.z - actor.pos.z) * Math.sin(actor.yaw) > 0 ? 1 : -1;
      actor.hitBack = clamp(dir.x * Math.sin(actor.yaw) + dir.z * Math.cos(actor.yaw), -1, 1) || 1;
      actor.hitHead = head;
      actor.hitPower = power;
      actor.hitPos = end.clone();
      this.view.impact(end, actor.team, head);
      this.sound.hit(head);
      this.hud.hit(head, !actor.health, dmg);
      if (!actor.health) this.score(actor, head, power >= 1.5, { ...meta, distance });
    };

    // 1) SG-9 Plasma Scattergun: 8-pellet angular cone + ADS Plasma Choke + heat buildup!
    if (s.pellets) {
      const choke = clamp(p.charge || 0, 0, 1);
      p.charge = 0;
      p.chargeLockPlayed = false;
      p.heat = Math.min(1, (p.heat || 0) * 0.42 + 0.88 + choke * 0.22);
      p.shotCharge = 1 + choke * 0.35;
      p.shotFov = 3.1 + choke * 0.9;
      p.blastShake = Math.max(p.blastShake || 0, 0.22 + choke * 0.08);
      p.recoil = 1;
      p.kickVelocity += (0.025 + choke * 0.004) * Math.E * 32 * (1 - p.aim * 0.48);
      const start = muzzleStart();
      const right = new V(1, 0, 0).applyQuaternion(this.view.camera.quaternion);
      const camUp = new V(0, 1, 0).applyQuaternion(this.view.camera.quaternion);
      this.view.effects?.shotgunCone?.(start, dir, right, camUp, true, choke);
      if (!this.reduced) this.view.pulseShockwave?.(null, 0.28 + choke * 0.16, 2.8);
      if (this.online) {
        this.transmit(true);
        this.net.shoot({
          weapon: p.weapon,
          origin: p.eye.toArray(),
          direction: dir.toArray(),
          choke: Math.round(choke * 100) / 100,
          interpMs: Math.round((this.interpDelay || 0.068) * 1000),
        });
        return;
      }
      const tally = new Map();
      const spreadTighten = Math.max(0.32, 1 - p.aim * 0.28 - choke * 0.38);
      const falloffRange = s.falloff * (1 + choke * 0.45);
      let wallImpacts = 0;
      for (let i = 0; i < s.pellets; i++) {
        const a = (i / s.pellets) * Math.PI * 2 + Math.random() * 0.35;
        const r = i === 0 ? 0 : s.spread * (0.42 + 0.58 * Math.random()) * spreadTighten;
        const pDir = dir.clone().addScaledVector(right, Math.cos(a) * r).addScaledVector(camUp, Math.sin(a) * r * 0.85).normalize();
        const res = trace(this.arena.colliders, this.actors, p.eye, pDir, s);
        this.view.trail(start, res.end, true, p.weapon, true);
        if (res.hit) {
          const prev = tally.get(res.hit) || { dmg: 0, head: false, end: res.end, distance: res.distance };
          const falloff = Math.max(0.34, 1 - Math.max(0, res.distance - (7 + choke * 4)) / falloffRange);
          prev.dmg += Math.round(s.damage * falloff * (res.head ? s.head : 1) * overMul);
          prev.head ||= res.head;
          prev.end = res.end;
          prev.distance = Math.min(prev.distance, res.distance);
          tally.set(res.hit, prev);
        } else if (res.distance < s.range && wallImpacts < 4) {
          wallImpacts++;
          this.view.impact(res.end);
        }
      }
      for (const [actor, data] of tally) {
        hurtActor(actor, data.end, data.head, data.dmg, 1.54, data.distance);
      }
      return;
    }

    // 2) RG-7 Arc Railgun: Charge-scaled piercing hyper-velocity lance + helical shockwave + COLLATERAL!
    if (s.pierce) {
      const power = clamp(chargePower, 0.85, 1.25);
      p.charge = 0;
      p.heat = 1.0;
      p.shotCharge = power;
      p.shotFov = 4.2 * power;
      p.blastShake = Math.max(p.blastShake || 0, 0.26 * power);
      dir.addScaledVector(_fRand.randomDirection(), spread * Math.random()).normalize();
      p.recoil = 1;
      p.kickVelocity += 0.036 * power * Math.E * 32 * (1 - p.aim * 0.52);
      const start = muzzleStart();
      const res = tracePierce(this.arena.colliders, this.online ? [] : this.actors, p.eye, dir, s);
      this.view.effects?.railBeam?.(start, res.end, true, true, power);
      if (!this.reduced) this.view.pulseShockwave?.(null, 0.72 * power, 2.35);
      if (this.online) {
        this.transmit(true);
        this.net.shoot({
          weapon: p.weapon,
          origin: p.eye.toArray(),
          direction: dir.toArray(),
          power: Math.round(power * 100) / 100,
          interpMs: Math.round((this.interpDelay || 0.068) * 1000),
        });
        return;
      }
      if (res.wallDistance < s.range) {
        if (this.view.effects?.railImpact) {
          this.view.effects.railImpact(res.end, _fNeg.copy(dir).negate());
        } else {
          this.view.impact(res.end);
        }
        this.sound.impact?.(res.end, res.end.y > 0.06);
      }
      const collateral = res.hits.length >= 2;
      if (!this.reduced && (collateral || power >= 1.15) && res.hits.length) this.hitstop = 0.028;
      for (const h of res.hits) {
        const dmg = Math.round(s.damage * power * (h.head ? s.head : 1) * overMul);
        hurtActor(h.actor, h.point, h.head, dmg, 1.85, h.distance, { collateral });
      }
      return;
    }

    // 3) Standard hitscan firearms & melee.
    dir.addScaledVector(_fRand.randomDirection(), spread * Math.random()).normalize();
    const { end, distance, hit, head } = trace(
      this.arena.colliders,
      this.online ? [] : this.actors,
      p.eye,
      dir,
      s,
    );
    if (!s.mag && (hit || distance < s.range)) this.sound.contact?.(p.weapon, p.attack);
    if (s.mag) {
      p.recoil = 1;
      const impulse = { rifle: 0.009, pistol: 0.013, marksman: 0.016, sniper: 0.032 }[p.weapon];
      p.kickVelocity += impulse * Math.E * 32 * (1 - p.aim * 0.55);
      this.view.trail(muzzleStart(), end, true, p.weapon, true);
    }
    if (this.online) {
      this.transmit(true);
      this.net.shoot({
        weapon: p.weapon,
        origin: p.eye.toArray(),
        direction: dir.toArray(),
        interpMs: Math.round((this.interpDelay || 0.068) * 1000),
      });
    } else if (hit) {
      const dmg = Math.round(s.damage * (head ? s.head : 1) * overMul);
      const heavyBox = p.weapon === 'hands' && ((p.attack % 4) + 4) % 4 >= 2;
      const isHead = head || (p.weapon === 'hands' && ((p.attack % 4) + 4) % 4 === 3);
      const power =
        p.weapon === 'sniper'
          ? 1.55
          : heavyBox
            ? 1.65
            : p.weapon === 'knife'
              ? 1.22
              : p.weapon === 'marksman'
                ? 1.18
                : p.weapon === 'hands'
                  ? 1.05
                  : p.weapon === 'rifle'
                    ? 0.85
                    : 0.74;
      hurtActor(hit, end, isHead, dmg, power, distance);
    }
    if (!hit && distance < s.range) {
      this.view.impact(end);
      if (s.mag) this.sound.impact?.(end, end.y > 0.06);
    }
  }
  throwGrenade() {
    const p = this.player;
    if (!p.health || this.online || p.grenadeCd > 0 || this.grenades.length >= 4) return;
    p.grenadeCd = 9.0;
    p.throwAge = 0;
    p.inspect = 0;
    const dir = new V(0, 0, -1).applyEuler(new Euler(p.pitch, p.yaw, 0, 'YXZ')).normalize();
    const right = new V(1, 0, 0).applyEuler(new Euler(0, p.yaw, 0, 'YXZ'));
    const pos = p.eye.clone().addScaledVector(dir, 0.55).addScaledVector(right, -0.18);
    pos.y -= 0.14;
    const vel = dir.multiplyScalar(17.5).add(p.velocity.clone().multiplyScalar(0.35));
    vel.y += 3.4;
    this.grenades.push({ pos, vel, fuse: 1.65, beep: 0.42 });
    if (!this.paused) this.sound.grenadeThrow?.();
  }
  detonateGrenade(pos) {
    const p = this.player;
    this.view.explode?.(pos);
    if (!this.paused) this.sound.explosion?.(pos);
    const pDist = p.pos.distanceTo(pos);
    if (pDist < 15 && !this.reduced) {
      p.blastShake = Math.max(p.blastShake || 0, (1 - pDist / 15) ** 1.35);
    }
    const radius = 7.0;
    const blastEye = _fBlast.copy(pos);
    blastEye.y += 0.28;
    for (const a of this.actors) {
      if (!a.health || a.team === p.team) continue;
      const targetEye = _fTarget.copy(a.pos);
      targetEye.y += 1.05;
      const d = targetEye.distanceTo(blastEye);
      if (d > radius || !visible(this.arena.colliders, blastEye, targetEye)) continue;
      const falloff = 1 - (d / radius) * 0.78;
      const dmg = Math.round(130 * falloff);
      a.health = Math.max(0, a.health - dmg);
      a.ghostHold = 0.24;
      a.stagger = 1;
      a.lastHit = this.elapsed;
      a.hitSide =
        (pos.x - a.pos.x) * Math.cos(a.yaw) - (pos.z - a.pos.z) * Math.sin(a.yaw) > 0 ? 1 : -1;
      a.hitBack = 1;
      a.hitHead = false;
      a.hitPower = 1.85;
      a.hitPos = a.hitPos ? a.hitPos.copy(targetEye) : targetEye.clone();
      this.view.impact(targetEye, a.team, false);
      if (!this.paused) this.sound.hit(false);
      this.hud.hit(false, !a.health, dmg);
      if (!a.health) this.score(a, false, true, { frag: true });
    }
  }
  triggerDash() {
    const p = this.player;
    if (!p.health || p.dashCharges < 1 || p.dashTimer > 0) return;
    p.dashCharges--;
    p.dashTimer = 0.18;
    p.dashBoostAge = 0;
    p.dashFov = 1;
    const k = this.keys;
    const x = Number(k.has('KeyD')) - Number(k.has('KeyA'));
    const z = Number(k.has('KeyS')) - Number(k.has('KeyW'));
    const c = Math.cos(p.yaw),
      s = Math.sin(p.yaw);
    const fx = x || z ? x * c + z * s : -s;
    const fz = x || z ? z * c - x * s : -c;
    const len = Math.hypot(fx, fz) || 1;
    p.dashDir = { x: fx / len, z: fz / len };
    if (this.online) {
      this.net.dash();
      this.transmit(true);
    }
    if (!this.paused) this.sound.dash?.();
  }
  triggerSonar() {
    const p = this.player;
    if (!p.health || this.online || p.sonarCd > 0) return;
    p.sonarCd = 16;
    this.sonar.active = true;
    this.sonar.age = 0;
    this.sonar.origin.copy(p.eye);
    this.sonar.maxRadius = 42;
    if (!this.reduced) this.view.pulseShockwave?.(null, 0.42, 1.35);
    if (!this.paused) this.sound.sonar?.();
  }
  pickup({ kind, amount }) {
    this.hud.pickup?.(kind, amount);
    this.sound.pickup?.(kind);
  }
  tick(dt) {
    const p = this.player,
      k = this.keys;
    this.elapsed += dt;
    this._planTick = ((this._planTick || 0) + 1) | 0;
    if (this.run) {
      const remaining = this.mode.seconds - this.elapsed;
      if (remaining <= 1e-8) {
        this.elapsed = this.mode.seconds;
        return this.finish(this.run.score >= this.run.target);
      }
      if (remaining <= 5 && Math.ceil(remaining) !== Math.ceil(remaining + dt))
        this.sound.countdown?.(Math.ceil(remaining));
      if (!this.run.surge && remaining <= SURGE) {
        this.run.surge = true;
        this.hud.notice('DOUBLE POINTS', 'Final 15 seconds', 1.2);
      }
    }
    if (this.mpOverdrive) {
      this.mpOverdrive.remaining = Math.max(0, this.mpOverdrive.remaining - dt);
      if (this.mpOverdrive.chainLeft > 0) this.mpOverdrive.chainLeft = Math.max(0, this.mpOverdrive.chainLeft - dt);
      const rem = this.mpOverdrive.remaining;
      if (rem <= 5 && rem > 0) {
        const sec = Math.ceil(rem);
        if (sec < this.mpOverdrive.lastCountdown) {
          this.mpOverdrive.lastCountdown = sec;
          if (!this.paused) this.sound.countdown?.(sec);
        }
      }
      if (!this.mpOverdrive.surge && rem <= SURGE) {
        this.mpOverdrive.surge = true;
        this.hud.notice('DOUBLE POINTS', 'Final 15 seconds', 1.2);
      }
    }
    if (this.online) {
      if (this.reconcileErr && this.reconcileErr.lengthSq() > 1e-6) {
        const step = 1 - Math.exp(-16 * dt);
        p.pos.addScaledVector(this.reconcileErr, step);
        this.reconcileErr.multiplyScalar(1 - step);
        if (this.reconcileErr.lengthSq() < 1e-5) this.reconcileErr.setScalar(0);
      }
      this.stepRemoteActors(dt);
      if (this.control) this.control.timer = Math.max(0, this.control.timer - dt);
    }
    if (!p.health) {
      p.respawn = Math.max(0, p.respawn - dt);
      if (!p.respawn && !this.online) this.spawn();
      return;
    }
    p.shield = Math.max(0, p.shield - dt);
    p.damaged = Math.max(0, p.damaged - dt);
    if (!p.damaged && !this.online) p.health = Math.min(100, p.health + dt * 8);
    const spec = WEAPONS[p.weapon],
      inv = p.inventory[p.weapon];
    const turn = (Number(k.has('Right')) - Number(k.has('Left'))) * dt * 920;
    const tilt = (Number(k.has('Down')) - Number(k.has('Up'))) * dt * 720;
    if (turn || tilt) this.lookBy(turn, tilt);
    stepHandling(p, this.aiming, dt, this.sound);
    p.boost = Math.max(0, p.boostUntil - this.elapsed);
    stepMovement(
      p,
      k,
      this.arena,
      this.sound,
      dt,
      this.aiming,
      this.firing || this.tap > 0,
      this.touch?.axis,
    );
    if (!this.online) {
      const item = collect(this.arena.stations, this.ready, p, this.elapsed);
      if (item) this.pickup(item);
    }
    // Exact critically damped spring, independent of the simulation rate.
    p.shotAge += dt;
    const decay = Math.exp(-32 * dt);
    p.kick = (p.kick + p.kickVelocity * dt) * decay;
    p.kickVelocity *= decay;
    p.recoil = damp(p.recoil, 0, 17, dt);
    p.cooldown = Math.max(0, p.cooldown - dt);
    if (p.melee > 0) {
      const previous = p.melee;
      p.melee += dt / spec.rate;
      if (previous < CONTACT && p.melee >= CONTACT) this.resolveAttack();
      if (!this.active) return;
      if (p.melee >= 1) p.melee = 0;
    }
    if (p.reload >= 0) {
      const old = p.reload;
      p.reload += dt / spec.reload;
      const cues = RELOAD_CUES[p.weapon];
      for (let i = 1; i < cues.length; i++) {
        if (old < cues[i] && p.reload >= cues[i]) this.sound.reloadCue?.(p.weapon, i);
      }
      if (p.reload >= 1) {
        const amount = Math.min(spec.mag - inv.ammo, inv.reserve);
        inv.ammo += amount;
        inv.reserve -= amount;
        p.reload = -1;
      }
    }
    p.heat = Math.max(0, (p.heat || 0) - dt * 0.45);
    p.shotFov = (p.shotFov || 0) * Math.exp(-14 * dt);

    // RG-7 Arc Railgun primary charge-up / overcharge / discharge loop (quick taps auto-spool to 0.88 & fire!).
    if (spec.charge) {
      if ((this.firing || this.tap > 0 || p.railAutoFire) && p.reload < 0 && p.cooldown <= 0 && inv.ammo > 0) {
        if (!p.charging) {
          p.charging = true;
          p.overhold = 0;
          p.chargeLockPlayed = false;
          if (!this.firing && this.tap > 0) p.railAutoFire = true;
          p.inspect = 0;
          if (!this.paused) this.sound.railCharge?.();
        }
        p.charge = Math.min(1, (p.charge || 0) + dt / spec.charge);
        if (p.charge >= 0.88 && !p.chargeLockPlayed) {
          p.chargeLockPlayed = true;
          if (!this.paused) this.sound.railReady?.();
        }
        if (p.railAutoFire && p.charge >= 0.88) {
          this.tap = 0;
          this.fire(1.0);
        } else if (p.charge >= 1) {
          p.overhold = (p.overhold || 0) + dt;
          if (p.overhold >= 0.55) this.fire(1.25);
        }
      } else if (p.charging) {
        if (p.charge >= 0.55 && p.reload < 0 && p.cooldown <= 0 && inv.ammo > 0) {
          const power = p.overhold > 0 ? 1.0 + Math.min(0.25, p.overhold * 0.46) : 0.85 + 0.25 * p.charge;
          this.fire(power);
        } else if (p.charge > 0.05 && p.reload < 0 && p.cooldown <= 0 && inv.ammo > 0) {
          p.railAutoFire = true;
        } else {
          p.charging = false;
          p.charge = 0;
          p.overhold = 0;
          p.chargeLockPlayed = false;
          p.railAutoFire = false;
          this.sound.cut?.('charge');
        }
      } else {
        p.charge = Math.max(0, (p.charge || 0) - dt * 3.8);
      }
      this.tap = 0;
    } else if (spec.choke) {
      // SG-9 ADS Plasma Choke charge loop (tightens 8-pellet spread & extends range while aiming!).
      if (p.aim > 0.35 && p.reload < 0 && inv.ammo > 0 && p.cooldown <= 0.18) {
        const prev = p.charge || 0;
        p.charge = Math.min(1, prev + dt / spec.choke);
        if (prev < 0.08 && p.charge >= 0.08 && !this.paused) this.sound.chokeCharge?.();
        if (p.charge >= 0.96 && !p.chargeLockPlayed) {
          p.chargeLockPlayed = true;
          if (!this.paused) this.sound.chokeReady?.();
        }
      } else {
        if ((p.charge || 0) > 0.05 && p.aim < 0.2) this.sound.cut?.('charge');
        p.charge = Math.max(0, (p.charge || 0) - dt * 2.8);
        if (p.charge < 0.5) p.chargeLockPlayed = false;
      }
      if (this.tap > 0 || this.firing) {
        if (p.cooldown <= 0) {
          this.fire();
          this.tap = 0;
        } else this.tap -= dt;
      }
    } else if (this.tap > 0 || (this.firing && (spec.auto || !spec.mag))) {
      if (p.cooldown <= 0) {
        this.fire();
        this.tap = 0;
      } else this.tap -= dt;
    }
    if (p.inspect > 0) {
      if (this.aiming || this.firing || p.reload >= 0 || p.melee > 0 || p.gait.sprint > 0.15 || p.slide > 0) {
        p.inspect = 0;
      } else {
        const dur = spec.mag ? 1.75 : p.weapon === 'knife' ? 1.32 : 1.18;
        p.inspect += dt / dur;
        if (p.inspect >= 1) p.inspect = 0;
      }
    }
    p.grenadeCd = Math.max(0, (p.grenadeCd || 0) - dt);
    p.sonarCd = Math.max(0, (p.sonarCd || 0) - dt);
    p.overcharge = Math.max(0, (p.overcharge || 0) - dt);
    if (p.overcharge <= 0) p.shieldHp = Math.max(0, (p.shieldHp || 0) - dt * 6);
    p.dashTimer = Math.max(0, (p.dashTimer || 0) - dt);
    p.dashBoostAge = (p.dashBoostAge ?? Infinity) + dt;
    p.dashFov = (p.dashFov || 0) * Math.exp(-8.5 * dt);
    if (p.dashCharges < 2) {
      p.dashRecharge = (p.dashRecharge || 0) + dt;
      if (p.dashRecharge >= 3.8) {
        p.dashRecharge = 0;
        p.dashCharges++;
      }
    } else p.dashRecharge = 0;

    // Expanding Recon Sonar scan pulse marks enemies inside wave radius through walls!
    if (this.sonar?.active) {
      this.sonar.age += dt;
      const rad = 0.5 + clamp(this.sonar.age / 1.35, 0, 1) * this.sonar.maxRadius;
      for (const a of this.actors) {
        if (a.health && a.team !== p.team && a.pos.distanceTo(this.sonar.origin) <= rad) {
          a.scannedUntil = Math.max(a.scannedUntil || 0, this.elapsed + 5.5);
        }
      }
      if (this.sonar.age >= 1.35) this.sonar.active = false;
    }

    // Contested OVERCHARGE CORE pickup (+50 overshield + 12s 1.35x damage surge)!
    if (this.powerCore) {
      if (!this.powerCore.active && this.elapsed >= this.powerCore.nextAt) {
        this.powerCore.active = true;
        this.hud.notice?.('OVERCHARGE CORE', 'Active at arena center', 2.0);
      } else if (this.powerCore.active) {
        const cp = this.powerCore.pos;
        if (Math.abs(p.pos.y - cp.y) < 0.9 && Math.hypot(p.pos.x - cp.x, p.pos.z - cp.z) < 1.45) {
          this.powerCore.active = false;
          this.powerCore.nextAt = this.elapsed + 38;
          p.overcharge = 12;
          p.shieldHp = 50;
          this.hud.notice?.('OVERCHARGED', '+50 Shield · +35% Damage', 1.8);
          if (!this.reduced) this.view.pulseShockwave?.(null, 0.72, 1.85);
          if (!this.paused) this.sound.overcharge?.();
        }
      }
    }

    // Rotating Objective Control Mode loop (first to 100 pts)!
    if (this.control && !this.online) {
      const c = this.control;
      c.timer -= dt;
      if (c.timer <= 5 && !c.announced) {
        c.announced = true;
        this.hud.notice?.('SECTOR RELOCATING', 'Next zone in 5s', 1.4);
      }
      if (c.timer <= 0) {
        c.index = (c.index + 1) % c.zones.length;
        c.zone = c.zones[c.index];
        c.timer = 35;
        c.announced = false;
        c.owner = null;
        c.progress = 0;
        c.state = 'neutral';
        this.hud.notice?.('NEW SECTOR', c.zone.label, 1.6);
      }
      const z = c.zone;
      const inBlue = p.health > 0 && Math.abs(p.pos.y - z.y) < 1.8 && Math.hypot(p.pos.x - z.x, p.pos.z - z.z) <= 4.8;
      const inRed = this.actors.some(
        (a) => a.health > 0 && Math.abs(a.pos.y - z.y) < 1.8 && Math.hypot(a.pos.x - z.x, a.pos.z - z.z) <= 4.8,
      );
      if (inBlue && inRed) {
        c.state = 'contested';
      } else if (inBlue) {
        if (c.owner !== 'blue') {
          c.progress = Math.min(1, c.progress + dt / 2.2);
          c.state = 'capturing';
          if (c.progress >= 1) {
            c.owner = 'blue';
            c.state = 'blue';
            p.captures++;
            this.awardMedal('zonebreaker');
            if (!this.paused) this.sound.zoneCue?.(false);
          }
        } else {
          c.state = 'blue';
        }
      } else if (inRed) {
        if (c.owner !== 'red') {
          c.progress = Math.max(0, c.progress - dt / 2.2);
          c.state = 'capturing';
          if (c.progress <= 0) {
            c.owner = 'red';
            c.state = 'red';
            if (!this.paused) this.sound.zoneCue?.(true);
          }
        } else {
          c.state = 'red';
        }
      } else {
        c.state = c.owner || 'neutral';
      }
      if (c.state !== 'contested') {
        if (c.owner === 'blue') c.blue = Math.min(this.mode.goal, c.blue + dt * 2.0);
        else if (c.owner === 'red') c.red = Math.min(this.mode.goal, c.red + dt * 1.6);
      }
      if (c.blue >= this.mode.goal) return this.finish(true);
      if (c.red >= this.mode.goal) return this.finish(false);
    }

    p.throwAge = (p.throwAge ?? Infinity) + dt;
    p.blastShake = (p.blastShake || 0) * Math.exp(-9.5 * dt);
    p.killSurge = (p.killSurge || 0) * Math.exp(-8.5 * dt);
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i];
      if (stepGrenade(g, this.arena, dt) && !this.paused) this.sound.grenadeBounce?.(g.pos);
      g.fuse -= dt;
      g.beep -= dt;
      if (g.beep <= 0 && g.fuse > 0.05) {
        const urgency = clamp(1 - g.fuse / 1.65, 0, 1);
        g.beep = 0.36 - urgency * 0.25;
        if (!this.paused) this.sound.grenadeBeep?.(g.pos, urgency);
      }
      if (g.fuse <= 0) {
        this.grenades.splice(i, 1);
        this.detonateGrenade(g.pos);
        if (!this.active) return;
      }
    }
    if (!this.active) return;
    if (!p.cooldown && spec.mag && !inv.ammo && inv.reserve && spec === WEAPONS[p.weapon]) this.reload();
    if (this.online) {
      if (this.elapsed >= this.nextSend) {
        this.transmit();
        this.nextSend = this.elapsed + 1 / 30;
      }
    } else if (this.nextWave > 0) {
      this.nextWave -= dt;
      if (this.nextWave <= 0) {
        this.wave++;
        this.nextWave = 0;
        p.health = 100;
        p.grenadeCd = 0;
        p.inventory = stock();
        p.reload = -1;
        this.newWave();
      }
    } else {
      if (this.control?.zone) {
        this._zoneVec.set(this.control.zone.x, this.control.zone.y, this.control.zone.z);
        this.nav.update(this._zoneVec);
      } else {
        updateContact(this);
      }
      for (const a of this.actors) {
        if (!p.health) break;
        this.updateBot(a, dt);
      }
    }
  }
  render(dt, after = 0) {
    const p = this.player;
    const scope = p.health ? scopeAmount(p) : 0;
    const time = this.elapsed + after;
    const fov =
      this.settings.fov -
      zoomOffset(p, this.settings.fov) +
      (p.weapon === 'railgun' && p.charging ? -3.4 * (p.charge || 0) : 0) +
      (p.shotFov || 0) +
      (2.4 * p.gait.sprint +
        (this.reduced
          ? 0
          : 4.1 * p.gait.slide +
            (p.boost > 0 ? 1.8 : 0) +
            (p.killSurge || 0) * 2.2 +
            (p.dashFov || 0) * 6.0)) *
        (1 - p.aim);
    if (!p.health && p.death) {
      const pose = deathPose(time - p.death.at, p.death.side, this.reduced);
      const eye = this._deathEye.copy(p.eye);
      eye.y += (p.pos.y + 0.32 - eye.y) * pose.drop;
      this.view.look(eye, p.yaw, p.pitch * (1 - pose.fall) + pose.pitch, this.settings.fov, pose.roll);
    } else {
      if (Math.abs(p.gait.lateral) > 0.08 && p.gait.slide < 0.08) p.slideSide = Math.sign(p.gait.lateral);
      const shake = (p.blastShake || 0) * (this.reduced ? 0 : 1);
      const shakePitch = shake * Math.sin(time * 58) * 0.045;
      const shakeYaw = shake * Math.cos(time * 47) * 0.036;
      const shakeRoll = shake * Math.sin(time * 66) * 0.055;
      const targetRoll = this.reduced
        ? 0
        : -p.gait.lateral * 0.022 * (1 - p.aim * 0.72) + (p.slideSide || 1) * p.gait.slide * 0.068;
      p.camRoll = damp(p.camRoll || 0, targetRoll, 14, dt);
      this.view.look(
        p.eye,
        p.yaw + shakeYaw,
        p.pitch + p.kick * Math.exp(-20 * after) + shakePitch,
        fov,
        p.camRoll + shakeRoll,
      );
    }
    this.view.updateStations?.(time, this.ready);
    const anim = this._animState;
    anim.time = time;
    anim.move = p.motion;
    anim.aim = p.aim;
    anim.shotAge = p.shotAge + after;
    anim.shotCount = p.shotCount;
    anim.attack = p.attack;
    anim.gait = p.gait;
    anim.ammo = WEAPONS[p.weapon].mag ? p.inventory[p.weapon].ammo / WEAPONS[p.weapon].mag : -1;
    anim.charge = p.charge || 0;
    anim.charging = !!p.charging;
    anim.overhold = p.overhold || 0;
    anim.heat = p.heat || 0;
    anim.shotCharge = p.shotCharge ?? 1;
    anim.inspect = p.inspect || 0;
    anim.throwAge = p.throwAge ?? Infinity;
    anim.health = p.health;
    anim.speedFx =
      !this.reduced && p.health
        ? clamp(
            p.gait.sprint * 0.55 +
              p.gait.slide * 0.95 +
              (p.boost > 0 ? 0.45 : 0) +
              (p.dashFov || 0) * 1.1,
            0,
            1,
          ) * (1 - p.aim)
        : 0;
    anim.reload = p.reload;
    anim.draw = drawProgress(p.transition);
    anim.equipAge = p.equipAge;
    anim.equipFrom = p.equipFrom;
    anim.stow = p.transition ? Math.min(1, p.transition.age / p.transition.exit) : 1;
    anim.scope = scope;
    anim.melee = p.melee;
    const wfx = this._worldFx;
    wfx.powerCore = this.powerCore;
    wfx.control = this.control;
    wfx.sonar = this.sonar;
    wfx.reduced = this.reduced;
    this.view.render(dt, this.actors, time, anim, scope === 1 || !p.health, this.grenades, wfx);
    this.hud.update(this, dt, scope);
  }
  frame(now) {
    if (!this.active) return;
    const rafDelta = this.lastRaf ? now - this.lastRaf : 16.67;
    this.lastRaf = now;
    if (rafDelta > 1 && rafDelta < 60) {
      this.rafAvgMs += (rafDelta - this.rafAvgMs) * 0.06;
    }
    // Android high-refresh thermal guard: if display is >75Hz and sustained frame time
    // cannot hold 90/120Hz cleanly (>13.5ms for >1.2s), pace cleanly to locked 60 FPS!
    if (this.view?.perf?.enableThermalHalfSync && !this.pace60 && this.rafAvgMs < 13.0) {
      if ((this.view.frameAvgMs || 16) > 13.5) {
        this.slowHighHzTime += Math.min(rafDelta, 50) / 1000;
        if (this.slowHighHzTime > 1.2) this.pace60 = true;
      } else {
        this.slowHighHzTime = Math.max(0, this.slowHighHzTime - 0.03);
      }
    }
    if (this.pace60 && now - this.lastPresented < 15.2) {
      this.raf = requestAnimationFrame(this.frame);
      return;
    }
    const rawMs = now - this.lastFrame;
    this.lastPresented = now;
    if (this.view) {
      this.view.targetFrameMs = this.pace60 ? 16.67 : Math.max(8.33, Math.min(16.67, this.rafAvgMs));
    }
    const dt = clamp(rawMs / 1000, 0, 0.05);
    this.lastFrame = now;
    if (!this.paused) {
      if (this.hitstop > 0) {
        this.hitstop -= dt;
      } else {
        const steps = dt > 0.034 ? 2 : 1;
        for (let i = 0; i < steps && this.active; i++) this.tick(dt / steps);
      }
      if (this.active) this.render(dt);
    }
    if (this.active) this.raf = requestAnimationFrame(this.frame);
  }
  resetInput() {
    this.touch?.reset();
    this.keys.clear();
    this.pressed?.clear();
    if (this.player) {
      this.player.jump = 0;
      if (this.player.charging) {
        this.player.charging = false;
        this.player.charge = 0;
        this.player.overhold = 0;
        this.player.chargeLockPlayed = false;
        this.player.railAutoFire = false;
        this.sound?.cut?.('charge');
      }
    }
    this.firing = false;
    this.aiming = false;
    this.tap = 0;
  }
  pause() {
    if (!this.active || this.paused) return;
    this.paused = true;
    this.touch?.hide();
    this.sound.cut?.();
    this.resetInput();
    document.exitPointerLock?.();
    this.callbacks.pause();
  }
  resume() {
    if (!this.active) return;
    this.paused = false;
    this.resetInput();
    this.sound.start();
    this.lastFrame = performance.now();
    this.callbacks.resume();
    this.touch?.show();
    if (this.touch?.enabled) return;
    const canvas = this.view.gl.domElement;
    if (document.pointerLockElement !== canvas) {
      try {
        const p = canvas.requestPointerLock?.({ unadjustedMovement: true });
        if (p?.catch) p.catch(() => canvas.requestPointerLock?.()?.catch(() => this.enableDrag()));
      } catch {
        try {
          canvas.requestPointerLock?.()?.catch(() => this.enableDrag());
        } catch {
          this.enableDrag();
        }
      }
    }
  }
  enableDrag() {
    if (!this.active || this.paused || document.pointerLockElement) return;
    this.hud.notice(
      'Click to capture mouse',
      'Or drag to look · ' + hint(this.settings.bindings, 'KeyP') + ' to pause',
      2,
    );
  }
  finish(won) {
    if (!this.active) return;
    this.stop(true);
    this.callbacks.finish(won, this.player);
  }
  // The result is already committed. Only advance the presentation clock,
  // never simulation, input, score, respawns, or network sends.
  finalFrames(won, done) {
    if (this.paused || document.hidden || this.reason === 'opponent-left') return done();
    this.finishing = true;
    this.hud.show();
    const start = performance.now();
    let last = 0;
    const frame = (now) => {
      if (!this.finishing) return;
      const elapsed = Math.max(0, (now - start) / 1000);
      this.render(Math.min(0.08, elapsed - last), elapsed);
      last = elapsed;
      if (elapsed < (this.reduced ? 0.32 : won ? 0.85 : 1.02)) {
        this.raf = requestAnimationFrame(frame);
      } else {
        this.finishing = false;
        this.hud.hide();
        done();
      }
    };
    this.raf = requestAnimationFrame(frame);
  }
  stop(completed = false) {
    this.finishing = false;
    // Let the final hit and score cues ring out on the result screen.
    if (!completed) this.sound.cut?.();
    this.active = false;
    this.touch?.hide();
    this.resetInput();
    cancelAnimationFrame(this.raf);
    document.exitPointerLock?.();
    this.hud.hide();
  }
  configureInput() {
    this.inputs = actionMap(this.settings.bindings);
    this.pressed = new Set();
    this.hud.bindings?.(this.settings.bindings);
    if (this.hud.guide) this.hud.tutorial();
  }
  lookBy(x, y) {
    const p = this.player;
    const sens = 0.00215 * this.settings.sensitivity * (1 - p.aim * (p.weapon === 'sniper' ? 0.74 : 0.32));
    p.yaw -= x * sens;
    p.pitch = clamp(p.pitch - y * sens, -1.5, 1.5);
    lookImpulse(p, (x * sens) / 0.00215, (y * sens) / 0.00215);
  }
  press(code) {
    const id = this.inputs.get(code);
    if (id === 'KeyP' || code === 'Escape') return this.pause();
    if (!id || !this.player.health) return;
    this.pressed.add(code);
    if (this.keys.has(id)) return;
    this.keys.add(id);
    if (id === 'Fire') {
      this.firing = true;
      this.tap = 0.115;
    }
    if (id === 'Aim') this.aiming = true;
    if (id === 'Space') {
      if (this.player.grounded || this.player.gait.grace > 0) this.player.jump = JUMP_BUFFER;
      else if (!triggerAirJump(this.player, this.sound)) this.player.jump = JUMP_BUFFER;
    }
    if (id === 'Dash') this.triggerDash();
    if (id === 'Sonar') this.triggerSonar();
    if (id === 'KeyR') this.reload();
    if (id === 'KeyQ') this.swap(this.player.last);
    if (id === 'Grenade') this.throwGrenade();
    if (id === 'Inspect') {
      const p = this.player;
      if (p.reload < 0 && !p.melee && !this.aiming && !this.firing && p.gait.sprint < 0.15) {
        p.inspect = 0.001;
        this.sound.equipCue?.(p.weapon, true);
      }
    }
    if (id === 'Prev' || id === 'Next')
      this.swap(
        WEAPON_IDS[
          (WEAPON_IDS.indexOf(this.player.weapon) + (id === 'Prev' ? -1 : 1) + WEAPON_IDS.length) %
            WEAPON_IDS.length
        ],
      );
    if (id.startsWith('Digit')) this.swap(WEAPON_IDS[Number(id.at(-1)) - 1]);
  }
  release(code) {
    if (!this.pressed?.delete(code)) return;
    const id = this.inputs.get(code);
    for (const other of this.pressed) if (this.inputs.get(other) === id) return;
    this.keys.delete(id);
    if (id === 'Fire') this.firing = false;
    if (id === 'Aim') this.aiming = false;
  }
  bindInput() {
    const playing = () => this.active && !this.paused;
    window.addEventListener('keydown', (e) => {
      if (!playing() || e.metaKey || e.altKey) return;
      if (this.inputs.has(e.code) || e.code === 'Escape') e.preventDefault();
      if (!e.repeat) this.press(e.code);
    });
    window.addEventListener('keyup', (e) => this.release(e.code));
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && playing() && this.locked) this.pause();
      this.locked = !!document.pointerLockElement;
    });
    window.addEventListener('blur', () => {
      if (playing()) this.pause();
    });
    window.addEventListener('contextmenu', (e) => {
      if (playing()) e.preventDefault();
    });
    window.addEventListener('mousedown', (e) => {
      if (this.touch?.enabled || !playing() || e.target !== this.view.gl.domElement) return;
      if (!document.pointerLockElement) this.resume();
      e.preventDefault();
      this.press('Mouse' + e.button);
    });
    window.addEventListener('mouseup', (e) => this.release('Mouse' + e.button));
    window.addEventListener('mousemove', (e) => {
      if (!playing() || !this.player.health || (!document.pointerLockElement && !e.buttons)) return;
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.lookBy(e.movementX, e.movementY);
    });
    window.addEventListener(
      'wheel',
      (e) => {
        if (!playing() || this.elapsed < this.wheelTime || !e.deltaY) return;
        e.preventDefault();
        this.wheelTime = this.elapsed + 0.115;
        const code = wheelCode(e);
        this.press(code);
        this.release(code);
      },
      { passive: false },
    );
  }
  transmit(force = false) {
    const p = this.player;
    const round3 = (n) => Math.round(n * 1000) / 1000;
    const state = {
      x: round3(p.pos.x),
      y: round3(p.pos.y),
      z: round3(p.pos.z),
      yaw: round3(p.yaw),
      pitch: round3(p.pitch),
      weapon: p.weapon,
      crouched: p.gait.duck >= 0.5,
      sliding: p.slide > 0,
      sprint: Math.round(p.gait.sprint * 100) / 100,
      airborne: !p.grounded,
      aim: Math.round(p.aim * 100) / 100,
    };
    const prev = this.lastSent;
    if (
      !force &&
      prev &&
      this.elapsed - this.lastSentAt < 0.165 &&
      Math.abs(state.x - prev.x) < 0.002 &&
      Math.abs(state.y - prev.y) < 0.002 &&
      Math.abs(state.z - prev.z) < 0.002 &&
      Math.abs(state.yaw - prev.yaw) < 0.002 &&
      Math.abs(state.pitch - prev.pitch) < 0.002 &&
      state.weapon === prev.weapon &&
      state.crouched === prev.crouched &&
      state.sliding === prev.sliding &&
      state.sprint === prev.sprint &&
      state.airborne === prev.airborne &&
      state.aim === prev.aim
    ) {
      return;
    }
    this.lastSent = state;
    this.lastSentAt = this.elapsed;
    this.net.sendState(state);
  }
  stepRemoteActors(dt) {
    this.serverClock += dt;
    const baseDelay = Math.max(0.062, (this.snapInterval || 0.033) * 1.25);
    const targetDelay = clamp(baseDelay + ((this.net.jitter || 0) / 1000) * 1.4, 0.062, 0.24);
    this.interpDelay = damp(this.interpDelay || 0.068, targetDelay, 4, dt);
    const renderTime = this.serverClock - this.interpDelay;
    for (const actor of this.actors) {
      const buf = actor.buffer;
      if (!buf?.length) {
        actor.motion = Math.min(1, actor.pos.distanceTo(actor.target) * 2.1);
        actor.pos.lerp(actor.target, 1 - Math.exp(-22 * dt));
        const diff = actor.rotation - actor.yaw;
        actor.yaw += Math.atan2(Math.sin(diff), Math.cos(diff)) * (1 - Math.exp(-25 * dt));
        continue;
      }
      const prevX = actor.pos.x,
        prevZ = actor.pos.z;
      const last = buf[buf.length - 1];
      if (renderTime >= last.time) {
        const extra = Math.min(0.1, renderTime - last.time);
        if (buf.length >= 2 && extra > 0) {
          const prev = buf[buf.length - 2];
          const span = Math.max(0.016, last.time - prev.time);
          const vx = clamp((last.x - prev.x) / span, -16, 16);
          const vy = clamp((last.y - prev.y) / span, -14, 14);
          const vz = clamp((last.z - prev.z) / span, -16, 16);
          const fade = Math.exp(-4 * extra);
          actor.pos.set(
            last.x + vx * extra * fade,
            last.y + vy * extra * fade,
            last.z + vz * extra * fade,
          );
        } else {
          actor.pos.set(last.x, last.y, last.z);
        }
        const diff = last.yaw - actor.yaw;
        actor.yaw += Math.atan2(Math.sin(diff), Math.cos(diff)) * (1 - Math.exp(-22 * dt));
        actor.pitch = last.pitch;
      } else if (renderTime <= buf[0].time) {
        const first = buf[0];
        actor.pos.set(first.x, first.y, first.z);
        actor.yaw = first.yaw;
        actor.pitch = first.pitch;
      } else {
        for (let i = 1; i < buf.length; i++) {
          if (buf[i].time >= renderTime) {
            const s0 = buf[i - 1],
              s1 = buf[i];
            const span = Math.max(0.0001, s1.time - s0.time);
            const u = clamp((renderTime - s0.time) / span, 0, 1);
            actor.pos.set(
              s0.x + (s1.x - s0.x) * u,
              s0.y + (s1.y - s0.y) * u,
              s0.z + (s1.z - s0.z) * u,
            );
            const diff = s1.yaw - s0.yaw;
            actor.yaw = s0.yaw + Math.atan2(Math.sin(diff), Math.cos(diff)) * u;
            actor.pitch = s0.pitch + (s1.pitch - s0.pitch) * u;
            break;
          }
        }
      }
      const moved = Math.hypot(actor.pos.x - prevX, actor.pos.z - prevZ) / Math.max(dt, 0.001);
      actor.motion = damp(actor.motion || 0, clamp(moved / 9.2, 0, 1), 16, dt);
    }
  }
  snapshot(room) {
    const me = room.players.find((b) => b.id === this.net.id);
    if (!me) return;
    this.scores = room.scores;
    const p = this.player;
    p.kills = me.kills;
    p.deaths = me.deaths;
    p.score = me.score ?? p.kills;
    p.health = me.health;
    if (room.stationWait) this.ready = room.stationWait.map((wait) => this.elapsed + wait);
    if (me.boost != null) p.boostUntil = this.elapsed + me.boost;
    if (me.respawnAt && room.time) p.respawn = Math.max(0, (me.respawnAt - room.time) / 1000);
    if (me.inventory && p.reload < 0 && !p.cooldown && me.weapon === p.weapon && !this.firing) {
      if (!p.inventory) p.inventory = {};
      for (const k in me.inventory) {
        const src = me.inventory[k];
        if (!src) continue;
        if (p.inventory[k]) {
          p.inventory[k].ammo = src.ammo;
          p.inventory[k].reserve = src.reserve;
        } else {
          p.inventory[k] = { ammo: src.ammo, reserve: src.reserve };
        }
      }
    }

    if (room.control && this.control) {
      const c = room.control;
      const prevIndex = this.control.index;
      const prevOwner = this.control.owner;
      this.control.index = c.index;
      this.control.zone = this.control.zones[c.index] || this.control.zone;
      this.control.timer = c.timer;
      this.control.progress = c.progress;
      if (this.ffa) {
        const myScore = p.score;
        const topRival = Math.max(
          0,
          ...room.players.filter((b) => b.id !== this.net.id).map((b) => b.score ?? 0),
        );
        this.control.blue = myScore;
        this.control.red = topRival;
        this.control.owner = c.ownerId ? (c.ownerId === this.net.id ? 'blue' : 'red') : null;
        this.control.state =
          c.state === 'owned' ? (c.ownerId === this.net.id ? 'blue' : 'red') : c.state;
      } else {
        const other = p.team === 'blue' ? 'red' : 'blue';
        this.control.blue = c[p.team];
        this.control.red = c[other];
        this.control.owner = c.owner ? (c.owner === p.team ? 'blue' : 'red') : null;
        this.control.state =
          c.state === 'blue' || c.state === 'red' ? (c.state === p.team ? 'blue' : 'red') : c.state;
      }
      if (c.index !== prevIndex) {
        this.control.announced = false;
        this.hud.notice?.('NEW SECTOR', this.control.zone.label, 1.6);
      } else if (this.control.owner && this.control.owner !== prevOwner && !this.paused) {
        this.sound.zoneCue?.(this.control.owner === 'red');
      }
    }
    if (this.mpOverdrive && room.remaining != null) {
      this.mpOverdrive.remaining = room.remaining;
      this.mpOverdrive.chain = room.chain ?? 0;
      this.mpOverdrive.chainLeft = room.chainLeft ?? 0;
    }
    if (room.round != null && this.online && this.mode.id === 'survival') {
      this.mpRound = room.round;
    }

    const recvNow = performance.now();
    if (this._lastSnapRecvAt > 0) {
      const iv = clamp((recvNow - this._lastSnapRecvAt) / 1000, 0.025, 0.18);
      this.snapInterval = (this.snapInterval || 0.033) * 0.8 + iv * 0.2;
    }
    this._lastSnapRecvAt = recvNow;

    let snapTime = this.serverClock;
    if (room.time) {
      if (!this.lastServerTime) {
        this.lastServerTime = room.time;
        this.serverClock = this.interpDelay;
        snapTime = this.serverClock;
      } else {
        const sDelta = clamp((room.time - this.lastServerTime) / 1000, 0, 0.35);
        this.lastServerTime = room.time;
        const projected = Math.max(this.serverClock - 0.02, this.lastSnapTime ? this.lastSnapTime + sDelta : this.serverClock);
        snapTime = projected;
        const drift = projected - this.serverClock;
        if (Math.abs(drift) > 0.25) this.serverClock = projected;
        else this.serverClock += drift * 0.12;
      }
      this.lastSnapTime = snapTime;
    }

    this.actors = room.players
      .filter((b) => b.id !== this.net.id)
      .map((b) => {
        const friend = !this.ffa && b.team === p.team;
        const actor = this.actors.find((a) => a.id === b.id) || {
          id: b.id,
          pos: vec(b),
          yaw: b.yaw,
          motion: 0,
          buffer: [],
        };
        const justRespawned = !actor.health && b.health;
        const teleported = Math.hypot(b.x - actor.pos.x, b.y - actor.pos.y, b.z - actor.pos.z) > 6;
        if (justRespawned || teleported) {
          actor.pos.copy(vec(b));
          actor.yaw = b.yaw;
          actor.buffer = [{ time: snapTime, x: b.x, y: b.y, z: b.z, yaw: b.yaw, pitch: b.pitch }];
          if (justRespawned) {
            actor.life = (actor.life ?? 0) + 1;
            actor.disabledAt = null;
          }
        } else {
          if (actor.health && !b.health) actor.disabledAt = this.elapsed;
          actor.buffer ??= [];
          const tail = actor.buffer[actor.buffer.length - 1];
          if (!tail || snapTime > tail.time) {
            actor.buffer.push({ time: snapTime, x: b.x, y: b.y, z: b.z, yaw: b.yaw, pitch: b.pitch });
            if (actor.buffer.length > 12) actor.buffer.shift();
          }
        }
        if (actor.target) actor.target.set(b.x, b.y, b.z);
        else actor.target = vec(b);
        return Object.assign(actor, {
          name: b.name,
          team: friend ? 'blue' : 'red',
          weapon: b.weapon,
          reload:
            b.health && b.reloadingUntil > room.time && WEAPONS[b.weapon]?.reload
              ? clamp(1 - (b.reloadingUntil - room.time) / (WEAPONS[b.weapon].reload * 1000), 0, 1)
              : -1,
          health: b.health,
          rotation: b.yaw,
          pitch: b.pitch,
          crouch: b.crouched,
          sliding: b.sliding,
          sprint: b.sprint,
          airborne: b.airborne,
          aim: b.aim ?? 0,
          kills: b.kills,
          deaths: b.deaths,
          score: b.score ?? b.kills,
        });
      });
  }
  bindNetwork() {
    const on = (type, fn) =>
      this.net.addEventListener(type, (e) => {
        if (this.online && this.active) fn(e.detail);
      });
    on('pickup', (item) => {
      if (!this.paused) this.pickup(item);
    });
    this.net.addEventListener('snapshot', (e) => {
      if (this._loadingRoom) {
        this._loadingRoom = e.detail;
        return;
      }
      if (this.online && this.active) this.snapshot(e.detail);
    });
    on('respawn', (p) => {
      if (p.id === this.net.id) this.spawn(p);
    });
    on('round', (d) => {
      if (d.scores) this.scores = d.scores;
      const roundWon = this.ffa ? d.winnerId === this.net.id : d.winner === this.player.team;
      this.hud.notice(roundWon ? 'ROUND WON' : 'ROUND LOST', 'Next round shortly', 2.2);
    });
    on('roundStart', (d) => {
      this.mpRound = d.round;
      this.scores = d.room.scores;
      this.lastServerTime = 0;
      const me = d.room.players.find((b) => b.id === this.net.id);
      if (me) this.spawn(me);
      this.snapshot(d.room);
      this.hud.notice('ROUND ' + d.round, 'Eliminate the opposing squad', 1.8);
    });
    on('correction', (p) => {
      const target = vec(p);
      const delta = target.clone().sub(this.player.pos);
      const dist = delta.length();
      if (dist < 0.08) return;
      if (dist >= 2.5) {
        this.player.pos.copy(target);
        this.reconcileErr?.setScalar(0);
      } else {
        this.reconcileErr.add(delta);
      }
    });
    on('ammo', (d) => {
      const p = this.player;
      if (d.weapon === p.weapon && !this.firing && p.reload < 0 && !p.cooldown)
        p.inventory[p.weapon] = { ammo: d.ammo, reserve: d.reserve };
    });
    on('damage', (d) => {
      const target = this.actors.find((a) => a.id === d.id);
      if (target) {
        target.lastHit = this.elapsed;
        target.hitHead = !!d.headshot;
        target.hitPower = d.headshot ? 1.35 : 0.95;
        target.hitBack = 1;
        target.hitPos = d.hitPoint ? new V(...d.hitPoint) : null;
        target.health = d.health;
        if (!d.health) target.disabledAt = this.elapsed;
        this.view.impact(
          target.pos.clone().add(new V(0, (d.headshot ? 1.7 : 1) - (target.crouch ? 0.405 : 0), 0)),
          target.team,
          d.headshot,
        );
      }
      if (d.attackerId === this.net.id) {
        this.hud.hit(d.headshot, d.health <= 0, d.damage || 0);
        if (!this.paused) this.sound.hit(d.headshot);
        if (!this.paused && !WEAPONS[this.player.weapon].mag)
          this.sound.contact(this.player.weapon, this.player.attack);
      }
      if (d.id === this.net.id)
        this.injure(
          this.player.health - d.health,
          this.actors.find((a) => a.id === d.attackerId),
        );
    });
    on('kill', (d) => {
      if (d.victimId === this.net.id && this.player.death) this.player.death.killer = d.killer;
      const friendly = this.ffa
        ? d.killerId === this.net.id
        : d.killerTeam
          ? d.killerTeam === this.player.team
          : d.killerId === this.net.id;
      this.hud.feed(d.killer, d.victim, friendly);
      if (d.killerId === this.net.id) {
        this.score({ name: d.victim }, d.headshot, false, { earned: d.earned, chain: d.chain });
        if (this.mode.id === 'circuit' && d.nextWeapon && WEAPONS[d.nextWeapon]) {
          this.player.inventory[d.nextWeapon] = stock()[d.nextWeapon];
          this.swap(d.nextWeapon, true);
        }
      }
    });
    on('shot', (d) => {
      if (d.id === this.net.id) return;
      const actor = this.actors.find((b) => b.id === d.id);
      if (actor) {
        actor.lastShot = this.elapsed;
        actor.weapon = d.weapon;
      }
      const start = new V(...d.origin);
      if (!this.paused) this.sound.enemy(start, d.weapon);
      if (!WEAPONS[d.weapon]?.mag) {
        if (actor) actor.attack = (actor.attack ?? -1) + 1;
        return;
      }
      const end = new V(...d.endpoint);
      const point = start.clone().lerp(end, Math.min(0.9, 0.7 / Math.max(0.01, start.distanceTo(end))));
      point.y -= 0.13;
      const blue = actor?.team === 'blue';
      if (d.weapon === 'railgun' && this.view.effects?.railBeam) {
        this.view.effects.railBeam(point, end, blue, false, d.power || 1);
      } else if (d.weapon === 'shotgun' && this.view.effects?.shotgunCone) {
        const dir = new V(...d.direction).normalize();
        const up = Math.abs(dir.y) > 0.9 ? new V(1, 0, 0) : new V(0, 1, 0);
        const right = new V().crossVectors(dir, up).normalize();
        const camUp = new V().crossVectors(right, dir).normalize();
        this.view.effects.shotgunCone(point, dir, right, camUp, blue, d.choke || 0);
      } else {
        this.view.trail(point, end, blue, d.weapon);
      }
      if (start.distanceTo(end) < WEAPONS[d.weapon].range - 0.01) this.view.impact(end);
    });
    on('ended', (d) => {
      this.reason = d.reason;
      this.winnerName = d.winnerName || null;
      this.standings = d.standings || null;
      this.snapshot(d.room);
      const won = this.ffa ? d.winnerId === this.net.id : d.winner === this.player.team;
      this.finish(won);
    });
  }
}
