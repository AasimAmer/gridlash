import { Vector3 } from 'three';
import { WINDOW } from './overdrive.js';
import { visible } from './physics.js';
import { clock } from './match.js';

const _proj = new Vector3(),
  _eye = new Vector3();
const STREAK_LABELS = ['', '', 'DOUBLE KILL', 'TRIPLE KILL', 'QUAD KILL', 'RAMPAGE', 'UNSTOPPABLE'];
import { hint } from './controls.js';
import { WEAPONS, CIRCUIT } from './config.js';
import { COLORS } from './stations.js';
import { MAPS } from './maps.js';
const $ = (id) => document.getElementById(id);
const put = (id, value) => {
  const e = $(id);
  if (e.textContent !== String(value)) e.textContent = value;
};
const pad = (v) => String(v).padStart(2, '0');
const radarBaseCache = new Map();
export class HUD {
  put(id, value) {
    const s = String(value);
    if (this.textCache && this.textCache[id] === s) return;
    const e = this.nodes?.[id] || $(id);
    if (!e) return;
    if (this.textCache) this.textCache[id] = s;
    if (e.textContent !== s) e.textContent = s;
  }
  prewarmRadar(mapId, area) {
    if (!mapId || !area) return null;
    let base = radarBaseCache.get(mapId);
    if (!base) {
      base = this.buildRadarBase(area);
      if (base) radarBaseCache.set(mapId, base);
    }
    return base;
  }
  buildRadarBase(area) {
    if (typeof document === 'undefined') return null;
    const base = document.createElement('canvas');
    base.width = base.height = 180;
    const c = base.getContext('2d');
    if (!c) return null;
    c.translate(90, 90);
    const scale = 85 / area.depth;
    c.fillStyle = '#0e2244';
    c.fillRect(-90, -90, 180, 180);
    c.strokeStyle = 'rgba(66, 242, 255, 0.22)';
    c.lineWidth = 1;
    for (const r of [34, 68]) {
      c.beginPath();
      c.arc(0, 0, r, 0, Math.PI * 2);
      c.stroke();
    }
    c.beginPath();
    c.moveTo(-88, 0);
    c.lineTo(88, 0);
    c.moveTo(0, -88);
    c.lineTo(0, 88);
    c.stroke();
    c.fillStyle = 'rgba(220, 240, 255, 0.08)';
    c.fillRect(-area.bounds * scale, -85, area.bounds * 2 * scale, 170);
    c.strokeStyle = 'rgba(66, 242, 255, 0.36)';
    c.lineWidth = 1;
    c.strokeRect(-area.bounds * scale, -85, area.bounds * 2 * scale, 170);
    for (const { min, max, slope, deck } of area.colliders) {
      if (min.y > 5) continue;
      if (slope || deck) {
        const x = min.x * scale,
          z = min.z * scale,
          w = (max.x - min.x) * scale,
          d = (max.z - min.z) * scale;
        c.fillStyle = slope
          ? 'rgba(31, 111, 138, 0.72)'
          : min.y > 0
            ? 'rgba(54, 232, 255, 0.18)'
            : 'rgba(54, 232, 255, 0.36)';
        c.fillRect(x, z, w, d);
        c.strokeStyle = 'rgba(54, 232, 255, 0.78)';
        c.lineWidth = 0.85;
        c.strokeRect(x, z, w, d);
        if (slope) {
          c.save();
          c.translate(x + w / 2, z + d / 2);
          c.rotate((slope.axis === 'x' ? Math.PI / 2 : Math.PI) + (slope.grade > 0 ? 0 : Math.PI));
          c.beginPath();
          c.moveTo(-3.2, 1.6);
          c.lineTo(0, -1.6);
          c.lineTo(3.2, 1.6);
          c.lineWidth = 1.6;
          c.strokeStyle = '#d9ff2e';
          c.stroke();
          c.restore();
        }
        continue;
      }
      c.fillStyle = max.y < 1.5 ? 'rgba(115, 133, 159, 0.56)' : 'rgba(218, 230, 244, 0.78)';
      c.fillRect(min.x * scale, min.z * scale, (max.x - min.x) * scale, (max.z - min.z) * scale);
    }
    return base;
  }
  bindings(map) {
    const label = (id) => hint(map, id);
    this.reloadKey = label('KeyR');
    this.controls = map;
    this.swapKey = label('KeyQ');
    const fragKey = $('frag-key');
    if (fragKey) fragKey.textContent = label('Grenade');
    const dashKey = $('dash-key');
    if (dashKey) dashKey.textContent = label('Dash');
    const sonarKey = $('sonar-key');
    if (sonarKey) sonarKey.textContent = label('Sonar');
    document
      .querySelectorAll('.weapon-slot>span')
      .forEach((node, i) => (node.textContent = label('Digit' + (i + 1))));
    const hints = [
      ['ShiftLeft', 'SPRINT'],
      ['Space', 'JUMP'],
      ['KeyC', 'CROUCH / SLIDE'],
      ['KeyQ', 'QUICK SWAP'],
      ['KeyP', 'MENU'],
    ];
    document
      .querySelectorAll('.bottom-help span')
      .forEach((node, i) => (node.textContent = label(hints[i][0]) + ' ' + hints[i][1]));
  }
  reset(game) {
    this.show();
    this.dead = false;
    $('hud').classList.toggle('overdrive', !!(game.run || game.mpOverdrive));
    $('chain').hidden = !(game.run || game.mpOverdrive);
    this.guide = !game.online && !this.guided;
    this.touch = game.touch?.enabled;
    if (this.guide) this.guided = true;
    this.moved = this.fired = this.aimed = false;
    this.tutorial();
    $('hud').classList.remove('dead');
    $('death-screen').hidden = true;
    this.angle = 0;
    $('killfeed').replaceChildren();
    this.put('hud-map', MAPS.find((m) => m.id === game.map).name);
    this.put('hud-mode', (game.ffa ? 'FFA · ' : '') + game.mode.name.toUpperCase());
    const roleLabel = document.querySelector('.health-label span');
    if (roleLabel) roleLabel.textContent = game.ffa ? 'FFA / OPERATOR' : 'BLUE / OPERATOR';
    this.boostTime = 0;
    this.nextRadar = 0;
    this.fps = 0;
    this.clock = 0;
    this.frames = 0;
    this.healthGhost = game.player.health || 100;
    this.reduced =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.hudX = 0;
    this.hudY = 0;
    this.killTime = this.hitTime = this.hurtTime = this.noticeTime = this.streakTime = this.medalTime = 0;
    this.popups = [];
    this.popupCursor = 0;
    const pool = $('dmg-popups');
    if (pool) for (const el of pool.children) el.style.opacity = 0;
    const bars = $('enemy-bars');
    if (bars) for (const el of bars.children) el.style.opacity = 0;
    $('streak-banner')?.classList.remove('show', 'gold', 'crimson');
    $('medal-toast')?.classList.remove('show');
    if ($('control-hud')) $('control-hud').hidden = !game.control;
    if ($('perf-hud')) {
      const showPerf =
        !!game.settings?.perfOverlay ||
        (typeof location !== 'undefined' && location.search.includes('debug=1'));
      $('perf-hud').hidden = !showPerf;
    }
    this.ctx = $('minimap').getContext('2d');
    this.fovGrad = null;
    this.sweepGrad = null;
    if (this.ctx) {
      const fov = this.ctx.createRadialGradient(0, 0, 2, 0, 0, 28);
      fov.addColorStop(0, 'rgba(217, 255, 46, 0.28)');
      fov.addColorStop(1, 'rgba(54, 232, 255, 0)');
      this.fovGrad = fov;
      const sw = this.ctx.createRadialGradient(0, 0, 4, 0, 0, 96);
      sw.addColorStop(0, 'rgba(66, 242, 255, 0.04)');
      sw.addColorStop(1, 'rgba(217, 255, 46, 0.18)');
      this.sweepGrad = sw;
    }
    this.els = {
      hud: $('hud'),
      minimapWrap: document.querySelector('.minimap-wrap'),
      vitals: document.querySelector('.vitals'),
      ammoPanel: document.querySelector('.ammo-panel'),
      hpBar: $('health-bar'),
      hpGhost: $('health-ghost'),
      shieldTrack: $('shield-track'),
      shieldBar: $('shield-bar'),
      shieldPill: $('shield-pill'),
      reloadProg: $('reload-progress'),
      ammoReserveWrap: $('ammo')?.nextElementSibling || null,
      scope: $('scope'),
      crosshair: $('crosshair'),
      hitMarker: $('hit-marker'),
      killNotice: $('kill-notice'),
      damageFlash: $('damage-flash'),
      damageAngle: $('damage-angle'),
      buff: $('buff'),
      perf: $('perf-hud'),
      enemyBars: $('enemy-bars'),
      chain: $('chain'),
      ctrlHud: $('control-hud'),
      dashHud: $('dash-hud'),
      fragHud: $('frag-hud'),
      sonarHud: $('sonar-hud'),
      board: $('scoreboard'),
      netStat: $('net-stat'),
      streakBanner: $('streak-banner'),
      medalToast: $('medal-toast'),
    };
    this.textCache = {};
    const nodeIds = [
      'fps',
      'hud-map',
      'hud-mode',
      'blue-score',
      'red-score',
      'match-time',
      'match-goal',
      'buff',
      'health',
      'kills-label',
      'deaths-label',
      'ammo',
      'reserve',
      'reload-indicator',
      'center-title',
      'center-sub',
      'ctrl-label',
      'ctrl-state',
      'eliminator',
      'respawn-time',
      'net-stat',
    ];
    this.nodes = Object.fromEntries(nodeIds.map((id) => [id, $(id)]));
    this.prev = {};
    this.lastHudX = 0;
    this.lastHudY = 0;
    this.nextPerf = 0;
    this.area = game.arena;
    this.radarBase = this.prewarmRadar(game.map, game.arena) || this.buildRadarBase(game.arena);
    this.noticeTitle = this.noticeBody = '';
    this.put('fps', '');
    const netStat = $('net-stat');
    if (netStat) {
      netStat.hidden = !game.online;
      netStat.className = '';
      if (game.online) netStat.lastElementChild.textContent = '-- MS';
    }
    $('scoreboard').hidden = true;
  }
  tutorial() {
    const guide = $('learn');
    guide.hidden = !this.guide;
    if (this.guide) {
      const key = (id) => hint(this.controls, id);
      const tasks = [
        [this.moved, this.touch ? 'Stick' : ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map(key).join(' '), 'Move'],
        [this.aimed, this.touch ? 'Scope' : key('Aim'), 'Aim'],
        [this.fired, this.touch ? 'Fire' : key('Fire'), 'Attack'],
      ];
      for (const [i, [done, keys, name]] of tasks.entries()) {
        const node = guide.children[i];
        node.classList.toggle('done', done);
        node.firstElementChild.textContent = done ? '✓' : keys;
        node.lastElementChild.textContent = name;
      }
    }
  }
  show() {
    $('hud').classList.remove('hidden');
  }
  hide() {
    $('hud').classList.add('hidden');
  }
  weapon(id, mode) {
    this.put('weapon-name', WEAPONS[id].name);
    this.put('weapon-type', WEAPONS[id].type.toUpperCase());
    document.querySelectorAll('.weapon-slot').forEach((el) => {
      el.classList.toggle('active', el.dataset.weapon === id);
      el.classList.toggle('locked', mode === 'circuit' && el.dataset.weapon !== id);
    });
  }
  feed(by, target, blue) {
    const el = document.createElement('div');
    el.className = 'feed-item';
    el.style.borderColor = blue ? '#419eff' : '#ff5059';
    el.textContent = by + '   ›   ' + target;
    $('killfeed').prepend(el);
    if ($('killfeed').children.length > 4) $('killfeed').lastChild.remove();
    setTimeout(() => el.remove(), 3000);
  }
  kill(name, head, streak, earned) {
    this.killTime = 1.36;
    this.put('kill-type', head ? 'Headshot' : 'Eliminated');
    this.put('kill-target', name);
    this.put('kill-streak', earned ? '+' + earned : streak > 1 ? streak + '×' : '');
    const badge = $('kill-notice');
    badge.classList.toggle('head', head);
    this.replay(badge);
    this.hit(head, true);
  }
  replay(node) {
    for (const anim of node.getAnimations()) if (anim.animationName) anim.currentTime = 0;
  }
  streak(count) {
    const banner = $('streak-banner');
    if (!banner || count < 2) return;
    this.streakTime = 1.9;
    const label = STREAK_LABELS[Math.min(count, STREAK_LABELS.length - 1)];
    banner.firstElementChild.textContent = label;
    banner.lastElementChild.textContent = count + '× CHAIN ELIMINATION';
    banner.classList.remove('gold', 'crimson');
    if (count >= 4) banner.classList.add('crimson');
    else if (count === 3) banner.classList.add('gold');
    banner.classList.add('show');
  }
  medal(def) {
    const el = $('medal-toast');
    if (!el || !def) return;
    this.medalTime = 2.4;
    el.firstElementChild.textContent = def.title;
    el.firstElementChild.style.color = def.color || '#ffe066';
    el.lastElementChild.textContent = `${def.desc} · +${def.xp} XP`;
    el.style.borderColor = def.color || '#ffe066';
    el.classList.add('show');
  }
  hit(head, fatal = false, amount = 0) {
    this.hitDuration = this.hitTime = fatal ? 0.34 : 0.2;
    const marker = $('hit-marker');
    marker.classList.toggle('head', head);
    marker.classList.toggle('confirmed', fatal);
    if (amount > 0) {
      const pool = $('dmg-popups');
      if (pool && pool.children.length) {
        const idx = this.popupCursor++ % pool.children.length;
        const el = pool.children[idx];
        el.textContent = (head ? 'CRIT ' : '-') + Math.round(amount);
        el.className = (head ? 'head ' : '') + (fatal ? 'fatal' : '');
        const side = idx % 2 === 0 ? 1 : -1;
        this.popups[idx] = {
          el,
          age: 0,
          dur: fatal ? 0.72 : head ? 0.62 : 0.48,
          x: side * (26 + (idx % 3) * 14),
          y: -18 - (idx % 2) * 10,
          vx: side * (24 + (idx % 3) * 10),
          vy: -56 - (head ? 14 : 0),
          scale: head || fatal ? 1.18 : 1.0,
        };
      }
    }
  }
  death(p, finishing, mpSurvival = false) {
    const dead = !p.health;
    if (this.dead !== dead) {
      this.dead = dead;
      $('death-screen').hidden = !dead;
      $('hud').classList.toggle('dead', dead);
      this.boostTime = this.killTime = this.hitTime = this.noticeTime = 0;
      if (this.popups) {
        for (const p of this.popups) if (p) p.el.style.opacity = 0;
        this.popups.length = 0;
      }
      if (!dead) this.hurtTime = 0;
      else if (this.els) {
        if (this.els.minimapWrap) this.els.minimapWrap.style.transform = '';
        if (this.els.vitals) this.els.vitals.style.transform = '';
        if (this.els.ammoPanel) this.els.ammoPanel.style.transform = '';
      }
    }
    if (!dead) return;
    this.put('eliminator', p.death?.killer || 'Opponent');
    $('respawn').hidden = finishing;
    $('final-death').hidden = !finishing;
    if (mpSurvival && !finishing) {
      this.put('respawn-time', 'NEXT ROUND');
      $('respawn-progress').style.transform = 'scaleX(0)';
      return;
    }
    const remaining = Math.max(0, p.respawn);
    this.put('respawn-time', (Math.ceil(10 * remaining) / 10).toFixed(1) + 's');
    $('respawn-progress').style.transform =
      'scaleX(' + Math.min(1, remaining / (p.death?.duration || 3)) + ')';
  }
  notice(title, body, duration) {
    this.noticeTitle = title;
    this.noticeBody = body;
    this.noticeTime = duration;
  }
  hurt(player, source) {
    this.hurtTime = 0.52;
    if (source) this.angle = Math.atan2(source.x - player.pos.x, player.pos.z - source.z);
  }
  pickup(kind, amount) {
    this.boostTime = 1.6;
    this.boostText = kind === 'health' ? '+' + Math.ceil(amount) + ' HP' : 'Speed boost';
    $('buff').style.color = COLORS[kind];
  }
  radar(p, actors, game) {
    const c = this.ctx;
    if (!c) return;
    if (!this.radarBase) this.radarBase = this.buildRadarBase(this.area);
    if (this.radarBase) c.drawImage(this.radarBase, 0, 0);
    else c.clearRect(0, 0, 180, 180);
    c.save();
    c.translate(90, 90);
    const scale = 85 / this.area.depth;
    // Subtle rotating lidar sweep wedge (desktop only; skipped on touch & reduced motion).
    if (!this.reduced && !this.touch) {
      const sweep = (game.elapsed * 1.15) % (Math.PI * 2);
      c.save();
      c.rotate(sweep);
      c.beginPath();
      c.moveTo(0, 0);
      c.arc(0, 0, 96, -0.52, 0);
      c.closePath();
      const grad = this.sweepGrad;
      if (grad) {
        c.fillStyle = grad;
        c.fill();
      }
      c.strokeStyle = 'rgba(217, 255, 46, 0.45)';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(96, 0);
      c.stroke();
      c.restore();
    }
    this.area.stations.forEach(({ x, z, kind }, i) => {
      if (game.ready[i] > game.elapsed) return;
      c.fillStyle = COLORS[kind];
      const cx = x * scale,
        cy = z * scale;
      if (kind === 'health') {
        c.fillRect(cx - 3.5, cy - 1, 7, 2);
        c.fillRect(cx - 1, cy - 3.5, 2, 7);
      } else if (kind === 'pad') {
        c.strokeStyle = COLORS.pad;
        c.lineWidth = 1.6;
        c.beginPath();
        c.arc(cx, cy, 2.9, 0, Math.PI * 2);
        c.stroke();
      } else c.fillRect(cx - 2, cy - 2, 4, 4);
    });
    if (game.control?.zone) {
      const z = game.control.zone;
      c.save();
      c.strokeStyle =
        game.control.state === 'blue'
          ? '#36e8ff'
          : game.control.state === 'red'
            ? '#ff2e54'
            : game.control.state === 'contested'
              ? '#ffb82e'
              : '#f2f6fc';
      c.lineWidth = 1.6;
      c.strokeRect((z.x - 4.6) * scale, (z.z - 4.6) * scale, 9.2 * scale, 9.2 * scale);
      c.restore();
    }
    for (const actor of actors)
      if (actor.health) {
        const scanned = actor.team === 'red' && (actor.scannedUntil || 0) > game.elapsed;
        const ax = actor.pos.x * scale,
          az = actor.pos.z * scale;
        if (scanned) {
          const pulse = 6.5 + Math.sin(game.elapsed * 9) * 2.2;
          c.beginPath();
          c.arc(ax, az, pulse, 0, Math.PI * 2);
          c.strokeStyle = 'rgba(54, 232, 255, 0.72)';
          c.lineWidth = 1.3;
          c.stroke();
        }
        c.beginPath();
        c.arc(ax, az, scanned ? 5 : 4.2, 0, Math.PI * 2);
        c.fillStyle = actor.team === 'red' ? '#ff2e54' : '#36e8ff';
        c.fill();
        c.strokeStyle = scanned ? '#d9ff2e' : '#f2f6fc';
        c.lineWidth = scanned ? 1.8 : 1;
        c.stroke();
        const dy = actor.pos.y - p.pos.y;
        if (Math.abs(dy) > 1.65) {
          const s = Math.sign(dy);
          c.beginPath();
          c.moveTo(ax - 3, az - 6 * s);
          c.lineTo(ax, az - 8.5 * s);
          c.lineTo(ax + 3, az - 6 * s);
          c.stroke();
        }
      }
    c.translate(p.pos.x * scale, p.pos.z * scale);
    c.rotate(-p.yaw);
    // Player FOV cone (cached gradient).
    let fov = this.fovGrad;
    if (!fov) {
      fov = c.createRadialGradient(0, 0, 2, 0, 0, 28);
      fov.addColorStop(0, 'rgba(217, 255, 46, 0.28)');
      fov.addColorStop(1, 'rgba(54, 232, 255, 0)');
      this.fovGrad = fov;
    }
    c.fillStyle = fov;
    c.beginPath();
    c.moveTo(0, 0);
    c.arc(0, 0, 28, -Math.PI / 2 - 0.56, -Math.PI / 2 + 0.56);
    c.closePath();
    c.fill();
    // Crisp Phosphor-Volt player chevron.
    c.beginPath();
    c.moveTo(0, -10);
    c.lineTo(7, 7);
    c.lineTo(0, 3.8);
    c.lineTo(-7, 7);
    c.closePath();
    c.fillStyle = '#d9ff2e';
    c.fill();
    c.lineWidth = 1.6;
    c.strokeStyle = '#05070b';
    c.stroke();
    c.restore();
  }
  update(game, dt, scope) {
    const { player: p, mode, elapsed, actors } = game;
    const inv = p.inventory[p.weapon],
      spec = WEAPONS[p.weapon],
      wave = mode.id === 'survival' && !game.online,
      mpSurv = mode.id === 'survival' && game.online;
    this.clock += dt;
    this.frames++;
    if (this.clock >= 0.5) {
      this.put('fps', Math.round(this.frames / this.clock) + ' FPS');
      if (game.online) {
        const netStat = $('net-stat');
        if (netStat) {
          netStat.hidden = false;
          const rtt = game.net?.rtt;
          const isRelay = game.net?.transport === 'relay';
          if (rtt == null) {
            netStat.className = '';
            netStat.lastElementChild.textContent = isRelay ? 'RELAY --' : '-- MS';
          } else {
            const ms = Math.round(rtt);
            netStat.className = ms < 65 ? 'good' : ms < 170 ? 'fair' : 'poor';
            netStat.lastElementChild.textContent = (isRelay ? 'RELAY ' : '') + ms + ' MS';
          }
        }
      }
      this.frames = 0;
      this.clock = 0;
    }
    if (elapsed >= this.nextRadar) {
      this.radar(p, actors, game);
      this.nextRadar = elapsed + (this.touch ? 0.14 : 0.1);
    }
    const team = p.team,
      other = team === 'blue' ? 'red' : 'blue';
    const run = game.run;
    if (this.guide) {
      const moved = p.motion > 0.15,
        aimed = p.aim > 0.1,
        fired = p.shotAge < 0.5;
      if (elapsed > 9 || p.deaths || (this.moved && this.fired && this.aimed)) {
        this.guide = false;
        this.tutorial();
      } else if ((moved && !this.moved) || (aimed && !this.aimed) || (fired && !this.fired)) {
        this.moved ||= moved;
        this.fired ||= fired;
        this.aimed ||= aimed;
        this.tutorial();
      }
    }
    if (run) {
      const remaining = Math.ceil(mode.seconds - elapsed);
      this.put('blue-score', run.score);
      this.put('red-score', (run.expires > elapsed ? run.chain : 1) + '×');
      this.put('match-time', clock(remaining));
      this.put(
        'match-goal',
        (run.surge ? 'DOUBLE POINTS' : 'SCORE') +
          '   /   ' +
          (run.score >= run.target ? 'TARGET MET' : 'GOAL ' + run.target),
      );
      $('chain').firstChild.style.transform = 'scaleX(' + Math.max(0, (run.expires - elapsed) / WINDOW) + ')';
      $('hud').classList.toggle('surge', run.surge);
    } else if (game.ffa) {
      const myScore = Math.floor(p.score ?? p.kills);
      const rivalScore = Math.floor(
        Math.max(0, ...actors.map((a) => a.score ?? a.kills ?? 0)),
      );
      const sorted = [myScore, ...actors.map((a) => Math.floor(a.score ?? a.kills ?? 0))].sort((a, b) => b - a);
      const rank = sorted.indexOf(myScore) + 1;
      const total = sorted.length;
      if (game.mpOverdrive) {
        const od = game.mpOverdrive;
        this.put('blue-score', myScore);
        this.put('red-score', rivalScore);
        this.put('match-time', clock(Math.ceil(od.remaining)));
        this.put(
          'match-goal',
          (od.surge ? '2× SURGE' : `FFA #${rank}/${total}`) +
            (od.chainLeft > 0 ? `   ·   ${od.chain}× CHAIN` : '   ·   HIGHEST SCORE'),
        );
        $('chain').firstChild.style.transform = 'scaleX(' + Math.max(0, od.chainLeft / WINDOW) + ')';
        $('hud').classList.toggle('surge', od.surge);
      } else {
        this.put('blue-score', pad(myScore));
        this.put('red-score', pad(rivalScore));
        this.put('match-time', clock(elapsed));
        this.put(
          'match-goal',
          game.control
            ? `FFA #${rank}/${total}   ·   FIRST TO ${mode.goal}`
            : mpSurv
              ? `ROUND ${game.mpRound || 1}   ·   FFA #${rank}/${total}   ·   FIRST TO ${mode.goal}`
              : mode.id === 'circuit'
                ? p.kills >= mode.goal - 1
                  ? 'FINAL STAGE'
                  : `FFA #${rank}/${total}   ·   NEXT ${WEAPONS[CIRCUIT[(p.kills + 1) % CIRCUIT.length]].name}`
                : `FFA #${rank}/${total}   ·   FIRST TO ${mode.goal}`,
        );
      }
    } else if (game.mpOverdrive) {
      const od = game.mpOverdrive;
      const remaining = Math.ceil(od.remaining);
      this.put('blue-score', game.scores[team]);
      this.put('red-score', game.scores[other]);
      this.put('match-time', clock(remaining));
      this.put(
        'match-goal',
        (od.surge ? 'DOUBLE POINTS' : 'OVERDRIVE') +
          '   ·   ' +
          (od.chainLeft > 0 ? od.chain + '× CHAIN' : 'HIGHEST SCORE'),
      );
      $('chain').firstChild.style.transform = 'scaleX(' + Math.max(0, od.chainLeft / WINDOW) + ')';
      $('hud').classList.toggle('surge', od.surge);
    } else if (game.control) {
      this.put('blue-score', pad(Math.floor(game.control.blue)));
      this.put('red-score', pad(Math.floor(game.control.red)));
      this.put('match-time', clock(elapsed));
      this.put('match-goal', 'CONTROL  ·  FIRST TO ' + mode.goal);
    } else {
      this.put('blue-score', pad(wave ? game.wave : game.online ? game.scores[team] : p.kills));
      this.put(
        'red-score',
        pad(
          wave
            ? actors.filter((a) => a.health || a.returning).length + game.reserves
            : game.online
              ? game.scores[other]
              : p.deaths,
        ),
      );
      this.put('match-time', clock(elapsed));
      this.put(
        'match-goal',
        wave
          ? 'WAVE / ' + mode.goal + '    ·    BOTS LEFT'
          : mpSurv
            ? 'ROUND ' + (game.mpRound || 1) + '   ·   FIRST TO ' + mode.goal
            : mode.id === 'circuit'
              ? p.kills >= mode.goal - 1
                ? 'FINAL STAGE'
                : 'NEXT  ' +
                  WEAPONS[CIRCUIT[(p.kills + 1) % CIRCUIT.length]].name +
                  '   /   FIRST TO ' +
                  mode.goal
              : 'FIRST TO ' + mode.goal,
      );
    }
    const els = this.els || {};
    const prev = this.prev || (this.prev = {});
    const setStyle = (key, el, prop, val) => {
      if (el && prev[key] !== val) {
        prev[key] = val;
        el.style[prop] = val;
      }
    };
    const setProp = (key, el, prop, val) => {
      if (el && prev[key] !== val) {
        prev[key] = val;
        el.style.setProperty(prop, val);
      }
    };
    const setCls = (key, el, cls, on) => {
      if (el && prev[key] !== on) {
        prev[key] = on;
        el.classList.toggle(cls, on);
      }
    };
    this.boostTime -= dt;
    const buffEl = els.buff || $('buff');
    const buffCol = this.boostTime <= 0 ? COLORS.speed : null;
    if (buffCol && buffEl) setStyle('buffCol', buffEl, 'color', buffCol);
    this.put(
      'buff',
      this.boostTime > 0
        ? this.boostText
        : p.boost > 0
          ? (run?.chain === 4 && run.expires > elapsed ? 'OVERDRIVE  ' : 'SPEED  ') + Math.ceil(p.boost) + 's'
          : '',
    );

    this.put('health', Math.ceil(p.health));
    const hudEl = els.hud || $('hud');
    const hpBar = els.hpBar || $('health-bar');
    const hpW = Math.round(p.health * 10) / 10 + '%';
    const hpCol = p.health <= 30 ? '#ff2e54' : '#36e8ff';
    setStyle('hpW', hpBar, 'width', hpW);
    setStyle('hpCol', hpBar, 'background', hpCol);
    if (this.healthGhost == null || p.health >= this.healthGhost) this.healthGhost = p.health;
    else this.healthGhost = Math.max(p.health, this.healthGhost - dt * 42);
    const hpGhost = els.hpGhost || $('health-ghost');
    setStyle('hpGhost', hpGhost, 'width', Math.round(Math.max(0, Math.min(100, this.healthGhost)) * 10) / 10 + '%');
    const shHp = Math.ceil(p.shieldHp || 0);
    setCls('crit', hudEl, 'critical', p.health > 0 && p.health <= 30);
    setCls('over', hudEl, 'overcharged', shHp > 0);
    setCls('lowA', hudEl, 'low-ammo', !!spec.mag && inv.ammo > 0 && inv.ammo <= Math.ceil(spec.mag * 0.25));
    setCls('empA', hudEl, 'empty-ammo', !!spec.mag && inv.ammo === 0);
    if (!this.reduced && !this.touch && !this.dead) {
      if (innerWidth >= 960) {
        const targetX = Math.max(-3, Math.min(3, -(p.vel?.x || 0) * 0.28));
        const targetY = Math.max(-3, Math.min(3, (p.recoil || 0) * 3.2 - (p.vel?.y || 0) * 0.16));
        const k = 1 - Math.exp(-dt * 12);
        this.hudX += (targetX - this.hudX) * k;
        this.hudY += (targetY - this.hudY) * k;
        const hx = Math.round(this.hudX * 5) / 5;
        const hy = Math.round(this.hudY * 5) / 5;
        if (Math.abs(hx - (this.lastHudX || 0)) >= 0.2 || Math.abs(hy - (this.lastHudY || 0)) >= 0.2) {
          this.lastHudX = hx;
          this.lastHudY = hy;
          const tail = `translate3d(${hx}px,${hy}px,0)`;
          if (els.minimapWrap) els.minimapWrap.style.transform = `perspective(900px) rotateY(5deg) ${tail}`;
          if (els.vitals) els.vitals.style.transform = `perspective(900px) rotateY(6deg) ${tail}`;
          if (els.ammoPanel) els.ammoPanel.style.transform = `perspective(900px) rotateY(-6deg) ${tail}`;
        }
      } else if (this.lastHudX || this.lastHudY) {
        this.lastHudX = 0;
        this.lastHudY = 0;
        if (els.minimapWrap) els.minimapWrap.style.transform = '';
        if (els.vitals) els.vitals.style.transform = '';
        if (els.ammoPanel) els.ammoPanel.style.transform = '';
      }
    }
    const shTrack = els.shieldTrack || $('shield-track');
    const shPill = els.shieldPill || $('shield-pill');
    if (shTrack) {
      const hideSh = shHp <= 0;
      if (shTrack.hidden !== hideSh) shTrack.hidden = hideSh;
      setStyle('shW', els.shieldBar || $('shield-bar'), 'width', Math.min(100, (shHp / 50) * 100).toFixed(1) + '%');
    }
    if (shPill) {
      const hideSp = shHp <= 0;
      if (shPill.hidden !== hideSp) shPill.hidden = hideSp;
      if (shHp > 0 && prev.shTxt !== shHp) {
        prev.shTxt = shHp;
        shPill.textContent = '+' + shHp;
      }
    }
    this.put('kills-label', p.kills + ' KILLS');
    this.put('deaths-label', p.deaths + ' DEATHS');
    this.put('ammo', spec.mag ? pad(inv.ammo) : '∞');
    this.put('reserve', spec.mag ? inv.reserve : '');
    const resWrap = els.ammoReserveWrap || $('ammo').nextElementSibling;
    if (resWrap && resWrap.hidden !== !spec.mag) resWrap.hidden = !spec.mag;
    this.put(
      'reload-indicator',
      p.reload >= 0
        ? 'RELOADING'
        : p.charging && p.weapon === 'railgun'
          ? p.overhold > 0.02
            ? 'OVERCHARGE'
            : 'CHARGING'
          : p.weapon === 'shotgun' && (p.charge || 0) >= 0.96
            ? 'CHOKE LOCK'
            : spec.mag
              ? !inv.ammo && !inv.reserve
                ? this.touch
                  ? 'EMPTY'
                  : 'EMPTY  ·  ' + this.swapKey + ' SWITCH'
                : inv.ammo < spec.mag
                  ? this.touch
                    ? 'RELOAD'
                    : '[' + this.reloadKey + ']  RELOAD'
                  : spec.auto
                    ? 'AUTO'
                    : 'SEMI-AUTO'
              : 'MELEE',
    );
    if (this.touch) {
      const reload = game.touch.buttons.reload;
      reload.classList.toggle('low-ammo', p.reload < 0 && !!inv.reserve && inv.ammo <= spec.mag * 0.25);
      reload.classList.toggle('loading', p.reload >= 0);
      if (p.reload >= 0) reload.style.setProperty('--fill', p.reload * 360 + 'deg');
    }
    const reloadEl = els.reloadProg || $('reload-progress');
    const showRel = p.reload >= 0 ? 'block' : 'none';
    setStyle('relD', reloadEl, 'display', showRel);
    if (p.reload >= 0) setStyle('relW', reloadEl.firstChild, 'width', (p.reload * 100).toFixed(1) + '%');
    const lens = els.scope || $('scope'),
      crosshair = els.crosshair || $('crosshair');
    setCls('lensH', lens, 'hidden', !scope);
    if (scope) {
      setStyle('lensO', lens, 'opacity', Math.min(1, scope * 1.6).toFixed(3));
      setProp('lensA', lens, '--aperture', scope.toFixed(3));
    }
    setStyle('xhO', crosshair, 'opacity', p.health ? (1 - Math.min(1, scope * 3)).toFixed(2) : '0');
    setProp('xhA', crosshair, '--aim', p.aim.toFixed(2));
    const chgVal = p.weapon === 'railgun' || p.weapon === 'shotgun' ? Math.max(0, Math.min(1, p.charge || 0)) : 0;
    setProp('xhC', crosshair, '--charge', chgVal.toFixed(2));
    setCls('xhMax', crosshair, 'charge-max', chgVal >= 0.9);
    if (crosshair.dataset.weapon !== p.weapon) crosshair.dataset.weapon = p.weapon;
    // Fixed-precision optical reticle (no dynamic expansion on motion/recoil).
    if (crosshair.style.transform) crosshair.style.transform = '';
    this.killTime -= dt;
    this.hurtTime -= dt;
    this.hitTime -= dt;
    this.noticeTime -= dt;
    if (this.streakTime > 0) {
      this.streakTime -= dt;
      if (this.streakTime <= 0) (els.streakBanner || $('streak-banner'))?.classList.remove('show');
    }
    if (this.medalTime > 0) {
      this.medalTime -= dt;
      if (this.medalTime <= 0) (els.medalToast || $('medal-toast'))?.classList.remove('show');
    }
    const ctrlHud = els.ctrlHud || $('control-hud');
    if (ctrlHud && game.control) {
      const hideCtrl = !p.health;
      if (ctrlHud.hidden !== hideCtrl) ctrlHud.hidden = hideCtrl;
      const ctrlCls = game.control.state || 'neutral';
      if (prev.ctrlCls !== ctrlCls) {
        prev.ctrlCls = ctrlCls;
        ctrlHud.className = ctrlCls;
      }
      this.put('ctrl-label', game.control.zone.label);
      const label = `${ctrlCls.toUpperCase()} · ${Math.max(0, Math.ceil(game.control.timer))}S`;
      this.put('ctrl-state', label);
      setStyle(
        'ctrlScale',
        ctrlHud.children[1].firstElementChild,
        'transform',
        'scaleX(' + Math.max(0, Math.min(1, game.control.progress)).toFixed(3) + ')',
      );
    }
    const dash = els.dashHud || $('dash-hud');
    if (dash) {
      const ch = p.dashCharges ?? 2;
      setCls('dashR', dash, 'ready', ch > 0);
      const pips = dash.lastElementChild.children;
      setCls('dash0', pips[0], 'on', ch >= 1);
      setCls('dash1', pips[1], 'on', ch >= 2);
    }
    const frag = els.fragHud || $('frag-hud');
    if (frag) {
      const cd = p.grenadeCd || 0;
      const ready = cd <= 0;
      setCls('fragR', frag, 'ready', ready);
      const label = ready ? 'FRAG' : Math.ceil(cd) + 'S';
      if (prev.fragL !== label) {
        prev.fragL = label;
        frag.children[1].textContent = label;
      }
      setStyle(
        'fragS',
        frag.children[2].firstElementChild,
        'transform',
        'scaleX(' + Math.max(0, Math.min(1, 1 - cd / 9)).toFixed(3) + ')',
      );
    }
    const sonar = els.sonarHud || $('sonar-hud');
    if (sonar) {
      const cd = p.sonarCd || 0;
      const ready = cd <= 0;
      setCls('sonarR', sonar, 'ready', ready);
      const label = ready ? 'SCAN' : Math.ceil(cd) + 'S';
      if (prev.sonarL !== label) {
        prev.sonarL = label;
        sonar.children[1].textContent = label;
      }
      setStyle(
        'sonarS',
        sonar.children[2].firstElementChild,
        'transform',
        'scaleX(' + Math.max(0, Math.min(1, 1 - cd / 16)).toFixed(3) + ')',
      );
    }
    const perf = els.perf || $('perf-hud');
    if (perf && !perf.hidden && game.view?.gl && elapsed >= (this.nextPerf || 0)) {
      this.nextPerf = elapsed + 0.25;
      const info = game.view.gl.info.render;
      const calls = game.view.lastRenderCalls ?? info.calls;
      const tris = game.view.lastRenderTriangles ?? info.triangles;
      const vfxCount = game.view.effects?.live?.length || 0;
      const avg = (game.view.frameAvgMs || 16).toFixed(1);
      const drs = Math.round((game.view.drs || 1) * 100);
      perf.textContent = `MS ${avg} · DRAWS ${calls} · TRIS ${tris}\nDRS ${drs}% · VFX ${vfxCount}/1400`;
    }
    // Project visible, damaged, targeted, or Recon-Sonar-TRACKED enemy health bars (zero allocations!).
    const barPool = $('enemy-bars');
    const cam = game.view?.camera;
    if (barPool && cam && p.health && !scope) {
      const w = innerWidth,
        h = innerHeight;
      let used = 0;
      for (const a of actors) {
        if (used >= barPool.children.length) break;
        if (!a.health || a.team === p.team) continue;
        const maxHp = a.maxHealth || 100;
        const damaged = a.health < maxHp;
        const scanned = (a.scannedUntil || 0) > elapsed;
        const distSq = a.pos.distanceToSquared(cam.position);
        if (distSq > (scanned ? 46 * 46 : 34 * 34)) continue;
        _proj.set(a.pos.x, a.pos.y + 2.12 * (a.scale || 1) - 0.38 * (a.duck || 0), a.pos.z);
        _proj.project(cam);
        if (_proj.z > 1 || Math.abs(_proj.x) > 0.92 || Math.abs(_proj.y) > 0.88) continue;
        const nearReticle = Math.hypot(_proj.x, _proj.y) < 0.28;
        if (!damaged && !nearReticle && !scanned) continue;
        if (!scanned) {
          if (elapsed >= (a._hudVisAt || 0)) {
            _eye.set(a.pos.x, a.pos.y + 1.5 - 0.35 * (a.duck || 0), a.pos.z);
            a._hudVis = visible(game.arena.colliders, cam.position, _eye);
            a._hudVisAt = elapsed + 0.1;
          }
          if (!a._hudVis) continue;
        }
        const el = barPool.children[used++];
        const hc = (el._hud ??= {});
        const sx = ((_proj.x * 0.5 + 0.5) * w).toFixed(1);
        const sy = ((-_proj.y * 0.5 + 0.5) * h).toFixed(1);
        const arch = a.archetype || '';
        const cls = 'eb ' + arch.toLowerCase() + (scanned ? ' tracked' : '');
        if (hc.cls !== cls) {
          hc.cls = cls;
          el.className = cls;
        }
        const tag = scanned ? 'TRACKED · ' + (arch || a.name || '') : arch || a.name || '';
        if (hc.tag !== tag) {
          hc.tag = tag;
          el.firstElementChild.textContent = tag;
        }
        const bar = el.lastElementChild;
        const ghost = Math.max(0, Math.min(1, Math.max(a.health, a.ghostHealth ?? a.health) / maxHp)).toFixed(3);
        const cur = Math.max(0, Math.min(1, a.health / maxHp)).toFixed(3);
        if (hc.ghost !== ghost) {
          hc.ghost = ghost;
          bar.firstElementChild.style.transform = `scaleX(${ghost})`;
        }
        if (hc.cur !== cur) {
          hc.cur = cur;
          bar.lastElementChild.style.transform = `scaleX(${cur})`;
        }
        const op = damaged ? '0.96' : '0.78';
        if (hc.op !== op) {
          hc.op = op;
          el.style.opacity = op;
        }
        const tr = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -100%)`;
        if (hc.tr !== tr) {
          hc.tr = tr;
          el.style.transform = tr;
        }
      }
      for (let i = used; i < barPool.children.length; i++) {
        const el = barPool.children[i];
        const hc = (el._hud ??= {});
        if (hc.op !== '0') {
          hc.op = '0';
          el.style.opacity = '0';
        }
      }
    } else if (barPool) {
      for (const el of barPool.children) el.style.opacity = '0';
    }
    this.death(p, !!game.finishing, mpSurv);
    const t = Math.max(0, this.hitTime / (this.hitDuration || 1));
    const marker = els.hitMarker || $('hit-marker');
    setStyle('hmO', marker, 'opacity', Math.min(1, t * 2.6).toFixed(2));
    setStyle(
      'hmT',
      marker,
      'transform',
      'translate(-50%,-50%) scale(' + (0.83 + 0.52 * t ** 4 + 0.16 * (1 - t) ** 2).toFixed(3) + ')',
    );
    if (this.popups) {
      for (let i = 0; i < this.popups.length; i++) {
        const pop = this.popups[i];
        if (!pop) continue;
        pop.age += dt;
        const u = pop.age / pop.dur;
        if (u >= 1) {
          pop.el.style.opacity = 0;
          this.popups[i] = null;
          continue;
        }
        const easeOut = 1 - (1 - u) ** 2.4;
        const px = pop.x + pop.vx * easeOut * 0.45;
        const py = pop.y + pop.vy * easeOut;
        const popScale = pop.scale * (u < 0.16 ? 0.72 + (u / 0.16) * 0.45 : 1.17 - (u - 0.16) * 0.22);
        pop.el.style.opacity = u < 0.12 ? u / 0.12 : Math.max(0, 1 - ((u - 0.35) / 0.65) ** 1.6);
        pop.el.style.transform = `translate(calc(-50% + ${px.toFixed(1)}px), calc(-50% + ${py.toFixed(1)}px)) scale(${popScale.toFixed(3)})`;
      }
    }
    setStyle('knO', els.killNotice || $('kill-notice'), 'opacity', Math.max(0, this.killTime * 3).toFixed(2));
    setStyle('dfO', els.damageFlash || $('damage-flash'), 'opacity', Math.max(0, this.hurtTime * 0.86).toFixed(2));
    const dmgAng = els.damageAngle || $('damage-angle');
    const daO = Math.max(0, this.hurtTime * 4);
    setStyle('daO', dmgAng, 'opacity', daO.toFixed(2));
    if (daO > 0.005) setStyle('daT', dmgAng, 'transform', 'rotate(' + (this.angle + p.yaw).toFixed(3) + 'rad)');
    const main = game.nextWave ? 'SECTOR CLEAR' : this.noticeTime > 0 ? this.noticeTitle : '';
    this.put('center-title', main);
    this.put(
      'center-sub',
      game.nextWave
        ? 'Wave ' + (game.wave + 1) + ' in ' + Math.ceil(game.nextWave)
        : main
          ? this.noticeBody
          : '',
    );
    const board = $('scoreboard');
    board.hidden = !p.health || !game.keys.has('Tab');
    if (!board.hidden) {
      const rows = game.online ? [...game.net.room.players] : [{ ...p, name: 'You' }];
      if (game.ffa) {
        rows.sort((a, b) => (b.score ?? b.kills) - (a.score ?? a.kills) || b.kills - a.kills);
        board.textContent =
          'FREE FOR ALL  ·  ' +
          mode.name.toUpperCase() +
          '    /    ' +
          game.map.toUpperCase() +
          '\n\n' +
          rows
            .map(
              (a, i) =>
                ('#' + (i + 1) + ' ').padEnd(4) +
                (a.name + ' ').padEnd(20) +
                Math.floor(a.score ?? a.kills) +
                ' PTS   ' +
                a.kills +
                ' K   ' +
                a.deaths +
                ' D',
            )
            .join('\n');
      } else {
        board.textContent =
          mode.name.toUpperCase() +
          '    /    ' +
          game.map.toUpperCase() +
          '\n\n' +
          rows.map((a) => (a.name + ' ').padEnd(22) + a.kills + ' K   ' + a.deaths + ' D').join('\n');
      }
    }
  }
}
