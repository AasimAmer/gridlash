import { WEAPON_IDS, WEAPONS } from './config.js';
import { gunIcon, icon } from './ui.js';

const actions = {
  menu: ['KeyP', 'Pause', '<path d="M8 5v14m8-14v14" stroke-width="4"/>'],
  full: ['Fullscreen', 'Toggle fullscreen', 'fullscreen'],
  scores: ['Tab', 'Hold for scores', 'chart'],
  aim: ['Aim', 'Aim', 'target'],
  fire: [
    'Fire',
    'Fire or strike',
    '<path d="m4 16 10-10 4-1 1 3-1 3L8 21zm7-7 5 5m-9-1 5 5M5 7l-2-2m5 0V2M5 10H2"/>',
  ],
  reload: ['KeyR', 'Reload', '<path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6"/><path d="M11 15V9l1-2 1 2v6z"/>'],
  jump: [
    'Space',
    'Jump',
    '<circle cx="14" cy="4" r="1.8" fill="currentColor"/><path d="m5 12 3-4 5-1 4 2 4-6M12 8l-2 6 6-1 2 5m-8-4-4 6H2"/>',
  ],
  crouch: [
    'KeyC',
    'Hold to crouch or slide',
    '<circle cx="14" cy="5" r="1.8" fill="currentColor"/><path d="m20 9-4 2-5-3-4 6 8-1 2 6m-10-5 4 4H5M3 10h3m-5 3h2"/>',
  ],
  swap: ['KeyQ', 'Last weapon', '<path d="M3 8h17l-4-4M21 16H4l4 4"/>'],
};
actions.alt = ['Fire', 'Second fire button', actions.fire[2]];

export function touchSettings(input) {
  return {
    speed: Number.isFinite(input?.speed) ? Math.min(2.5, Math.max(0.4, input.speed)) : 1,
    scale: Number.isFinite(input?.scale) ? Math.min(1.16, Math.max(0.85, input.scale)) : 1,
    hold: input?.hold === true,
    left: input?.left === true,
    alt: input?.alt !== false,
  };
}

// Independent pointer ownership lets the player steer, aim and fire together.
// Touch codes are separate from remappable keyboard and mouse bindings.
export class TouchPad {
  constructor(game) {
    this.game = game;
    this.enabled =
      matchMedia('(pointer: coarse)').matches ||
      (navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches);
    this.points = new Map();
    this.axis = { x: 0, z: 0, sprint: false };
    this.hud = document.getElementById('hud');
    const el = (this.el = document.createElement('div'));
    el.id = 'touch-pad';
    el.hidden = true;
    el.innerHTML =
      '<div class="stick" data-pad="stick"><b>SPRINT</b><i></i></div>' +
      Object.entries(actions)
        .map(
          ([role, [, label, svg]]) =>
            `<button type="button" aria-label="${label}" data-pad="${role}">${svg.startsWith('<') ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">' + svg + '</svg>' : icon(svg)}</button>`,
        )
        .join('');
    this.hud.append(el);
    this.stick = el.querySelector('.stick');
    this.thumb = el.querySelector('.stick i');
    this.buttons = Object.fromEntries(
      [...el.querySelectorAll('button')].map((node) => [node.dataset.pad, node]),
    );
    this.shotIcon = this.buttons.fire.innerHTML;
    this.hud.querySelectorAll('.weapon-slot').forEach((slot, i) => {
      slot.dataset.pad = 'Digit' + (i + 1);
      slot.setAttribute('aria-label', WEAPONS[WEAPON_IDS[i]].name);
    });
    this.configure();
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'mouse' && this.enabled && (!game.active || game.paused)) {
          this.enabled = false;
          this.configure();
        } else if (e.pointerType === 'touch' && !this.enabled) {
          this.enabled = true;
          this.configure();
          if (game.active && !game.paused) this.show();
        }
      },
      true,
    );
    this.hud.addEventListener('pointerdown', (e) => this.down(e));
    this.hud.addEventListener('pointermove', (e) => this.move(e), { passive: true });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.hud.addEventListener(name, (e) => this.up(e));
    }
    window.addEventListener('resize', () => {
      this.invalidateLayout();
      if (!this.el.hidden) this.reset();
    });
  }
  invalidateLayout() {
    this.stickHome = null;
  }
  measureStick() {
    if (this.stickHome) return this.stickHome;
    const prev = this.stick.style.transform;
    if (prev) this.stick.style.transform = '';
    const rect = this.stick.getBoundingClientRect();
    if (prev) this.stick.style.transform = prev;
    if (!rect.width) return { cx: innerWidth * 0.15, cy: innerHeight * 0.66, r: 46 };
    this.stickHome = {
      cx: rect.left + rect.width * 0.5,
      cy: rect.top + rect.height * 0.5,
      r: rect.width * 0.38,
    };
    return this.stickHome;
  }
  configure(input) {
    this.options = touchSettings(input ?? this.options);
    const { scale, alt, left } = this.options;
    document.body.classList.toggle('touch-ui', this.enabled);
    this.el.classList.toggle('southpaw', left);
    this.buttons.alt.hidden = !alt;
    this.el.style.setProperty('--pad-scale', scale);
    this.invalidateLayout();
  }
  show() {
    this.el.hidden = !this.enabled;
    this.hud.classList.toggle('touch-playing', this.enabled);
    this.invalidateLayout();
    this.weapon(this.game.player.weapon);
  }
  hide() {
    this.reset();
    this.el.hidden = true;
    // Keep the compact HUD through the end-of-match camera animation.
    // show() selects the appropriate layout again on the next resume.
  }
  weapon(id) {
    if (!this.enabled) return;
    this.buttons.reload.hidden = this.buttons.aim.hidden = !WEAPONS[id].mag;
    this.buttons.swap.hidden = this.game.mode.id === 'circuit';
    const graphic = WEAPONS[id].mag ? this.shotIcon : gunIcon(id);
    for (const button of [this.buttons.fire, this.buttons.alt]) button.innerHTML = graphic;
    this.buttons.fire.setAttribute(
      'aria-label',
      WEAPONS[id].mag ? 'Fire' : id === 'knife' ? 'Slash' : 'Punch',
    );
    this.unAim();
  }
  unAim() {
    this.game.release('Touch:aim');
    this.buttons.aim.classList.remove('held');
    this.buttons.aim.setAttribute('aria-pressed', 'false');
  }
  reset() {
    for (const point of this.points.values()) this.game.release('Touch:' + point.role);
    this.points.clear();
    for (const node of Object.values(this.buttons)) node.classList.remove('held');
    this.unAim();
    this.center();
  }
  center() {
    Object.assign(this.axis, { x: 0, z: 0, sprint: false });
    this.stick.classList.remove('moving', 'running');
    this.stick.style.transform = '';
    this.thumb.style.transform = '';
  }
  steer(dx, dy, r) {
    const length = Math.hypot(dx, dy);
    const amount = Math.max(0, Math.min(1, (length / r - 0.12) / 0.88));
    const dir = amount / (length || 1);
    this.axis.x = dx * dir;
    this.axis.z = dy * dir;
    this.axis.sprint = -dy > r * (this.axis.sprint ? 1 : 1.22) && -dy > Math.abs(dx) * 0.65;
    this.stick.classList.toggle('running', this.axis.sprint);
    this.thumb.style.transform = `translate3d(${(this.axis.x * r).toFixed(1)}px,${(this.axis.z * r).toFixed(1)}px,0)`;
  }
  setFullscreen(active) {
    const btn = this.buttons.full;
    if (!btn) return;
    btn.setAttribute('aria-pressed', String(!!active));
    btn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
    btn.innerHTML = icon(active ? 'exitFullscreen' : 'fullscreen');
  }
  down(e) {
    const game = this.game;
    if (this.el.hidden || !game.active || game.paused || e.button !== 0) return;
    e.preventDefault();
    const x = e.clientX,
      y = e.clientY;
    let role = e.target.closest('[data-pad]')?.dataset.pad;
    if (role === 'menu') return game.pause();
    if (role === 'full') return this.onFullscreen?.();
    if (!game.player.health) return;
    const busy = (role) => [...this.points.values()].some((point) => point.role === role);
    if (!role) {
      const edge = this.options.left ? innerWidth - x : x;
      role = edge < innerWidth * 0.4 && y > innerHeight * 0.33 && !busy('stick') ? 'stick' : 'look';
    }
    if (busy(role)) return;
    const point = { role, x, y };
    this.points.set(e.pointerId, point);
    this.el.setPointerCapture(e.pointerId);
    if (role === 'stick') {
      const home = this.measureStick();
      const r = (point.r = home.r);
      if (Math.hypot(x - home.cx, y - home.cy) <= r * 1.4) {
        point.x = home.cx;
        point.y = home.cy;
        this.stick.style.transform = '';
      } else {
        const ox = x - home.cx;
        const oy = y - home.cy;
        this.stick.style.transform = `translate3d(calc(-50% + ${ox.toFixed(1)}px),calc(-50% + ${oy.toFixed(1)}px),0)`;
      }
      this.stick.classList.add('moving');
      this.steer(x - point.x, y - point.y, r);
    } else if (role !== 'look') {
      const code = 'Touch:' + role;
      if (role === 'aim' && !this.options.hold && game.pressed.has(code)) return this.unAim();
      this.buttons[role]?.classList.add('held');
      if (role === 'aim') this.buttons.aim.setAttribute('aria-pressed', 'true');
      game.inputs.set(code, actions[role]?.[0] ?? role);
      game.press(code);
    }
  }
  move(e) {
    const point = this.points.get(e.pointerId);
    if (!point) return;
    const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    const samples = coalesced && coalesced.length ? coalesced : [e];
    if (point.role === 'stick') {
      const last = samples[samples.length - 1];
      this.steer(last.clientX - point.x, last.clientY - point.y, point.r);
      return;
    }
    if (point.role === 'look' || point.role === 'fire' || point.role === 'aim') {
      const scale = (1100 / Math.max(500, innerWidth)) * this.options.speed;
      let totalDx = 0;
      let totalDy = 0;
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        totalDx += s.clientX - point.x;
        totalDy += s.clientY - point.y;
        point.x = s.clientX;
        point.y = s.clientY;
      }
      if (totalDx || totalDy) this.game.lookBy(totalDx * scale, totalDy * scale);
    }
  }
  up(e) {
    const point = this.points.get(e.pointerId);
    if (!point) return;
    this.points.delete(e.pointerId);
    const { role } = point;
    if (role === 'stick') this.center();
    if (role === 'aim') {
      if (this.options.hold || e.type !== 'pointerup') this.unAim();
      return;
    }
    this.buttons[role]?.classList.remove('held');
    this.game.release('Touch:' + role);
  }
}
