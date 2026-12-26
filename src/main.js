import { offerCode } from './direct.js';
import { bestKey, challengeCode, readChallenge, restoreBests } from './overdrive.js';
import './style.css';
import './selection.css';
import './combat.css';
import './rooms.css';
import { roomId, roomEntry, roomRoster, roomCaption, mpBriefHtml } from './rooms.js';
import { bindingsFrom, editControls } from './controls.js';
import { report, clock } from './match.js';
import { destination, options, rotation, layout, openSelection } from './selection.js';
import { menuBanner } from './portalBreaks.js';
import './release.css';
import './touch.css';
import { TouchPad, touchSettings } from './touch.js';
import {
  liveRooms,
  MODES,
  MP_MODES,
  mpGoal,
  mpModeById,
  modeById,
  DEFAULT_SAVE,
  WEAPONS,
  WEAPON_IDS,
  QUALITY_IDS,
  QUALITY_PRESETS,
} from './config.js';

function detectDefaultQuality() {
  return 'low';
}
import { MAPS } from './maps.js';
import { createUI, modal, closeModal, icon, toast } from './ui.js';
import { isFullscreen, toggleFullscreen, watchFullscreen } from './fullscreen.js';
import { GameAudio } from './audio.js';
import { ArenaView } from './render.js';
import { inspectOperators, inspectWeapons } from './operators.js';
import { applyWeaponSkin } from './equipment.js';
import { WEAPON_SKINS, skinUnlocked, rankFor, MEDALS, CHALLENGES } from './progression.js';
import { Game } from './game.js';
import { PlatformBridge } from './platform.js';
import { RoomClient } from './network.js';
import { clamp } from './physics.js';

const $ = (id) => document.getElementById(id);
const all = (selector) => document.querySelectorAll(selector);
const ui = createUI(),
  platform = new PlatformBridge(),
  net = new RoomClient(),
  sound = new GameAudio();
const game = new Game(sound, net, {
  pause: paused,
  resume: () => {
    screen = 'game';
    closeModal();
    platform.gameplayStart();
  },
  finish: results,
});
game.touch = new TouchPad(game);
const data = structuredClone(DEFAULT_SAVE);
document.documentElement.dataset.quality = data.settings.quality;
let mode = 'elimination',
  mapIndex = 0,
  screen = 'home',
  previousVolume = 0.5,
  ready = false;
const solo = MODES.filter((m) => m.id !== 'versus');
let roomMap, challenge;
let initialized = false,
  restoreVersion = 0;
const primary = (id, label) => `<button class="primary-button" id="${id}">${label}${icon('arrow')}</button>`;
const secondary = (id, label) => `<button class="secondary-button" id="${id}">${label}</button>`;
const summary = (pairs, extraClass = '') =>
  `<div class="summary-stats ${extraClass}">${pairs.map(([label, value]) => `<div><strong>${value}</strong><small>${label}</small></div>`).join('')}</div>`;
const name = () => platform.username || data.name;
const lockProfile = (locked) => {
  for (const button of all(
    '#profile, #sound, #deploy, #multiplayer, .destination, #quick-options button, [data-nav], #sign-in',
  ))
    button.disabled = locked;
};
const xp = () =>
  data.stats.kills * 10 + data.stats.wins * 75 + data.stats.matches * 15 + (data.stats.bonus || 0);
const level = () => 1 + Math.floor(xp() / 500);
let away = document.hidden,
  y8Next = false,
  breakConsumed = false;
const banners = menuBanner(platform, ui.overlay);
function focusState(out) {
  away = out || document.hidden;
  if (away && game.active && !game.paused) game.pause();
  soundLevel();
}
window.addEventListener('pagehide', (e) => {
  if (!e.persisted && net.peer && net.socket) {
    net.disconnect();
  }
});
window.addEventListener('blur', () => focusState(true));
window.addEventListener('focus', () => focusState(false));
document.addEventListener('visibilitychange', () => focusState(document.hidden));
async function videoBreak(placement) {
  if (platform.ads.pending || !platform.ads.available || game.active || document.hidden) return false;
  banners.clear();
  const app = $('app');
  const focus = document.activeElement;
  const blocker = document.createElement('div');
  blocker.className = 'break-pending';
  blocker.setAttribute('role', 'status');
  blocker.textContent = 'Loading ad…';
  document.body.append(blocker);
  app.inert = true;
  try {
    return await platform.ads.request(placement);
  } finally {
    blocker.remove();
    app.inert = false;
    if (focus?.isConnected) focus.focus({ preventScroll: true });
    soundLevel();
  }
}
function bonusXP(amount) {
  const actions = document.querySelector('.result-actions');
  const bar = document.createElement('div');
  bar.className = 'reward-row';
  bar.innerHTML =
    '<button id="reward">Watch ad · +' +
    amount +
    ' XP</button><button id="skip-reward">Continue without bonus</button>';
  actions.before(bar);
  $('skip-reward').onclick = () => {
    bar.remove();
    $('again').focus();
  };
  $('reward').onclick = async () => {
    const owner = platform.accountVersion;
    breakConsumed = true;
    const completed = await videoBreak('reward');
    bar.remove();
    if (completed && owner === platform.accountVersion) {
      data.stats.bonus = (data.stats.bonus || 0) + amount;
      profile();
      persist();
      if (actions.isConnected) {
        document.querySelector('.result-stats div:last-child').innerHTML =
          '<strong>+' + amount * 2 + '</strong>Double XP';
        $('again').focus();
      }
      toast('Bonus +' + amount + ' XP · Level ' + level());
    } else toast('No bonus awarded. You keep your match XP.');
  };
}

function dialog(id, title, caption, body, onClose = home, wide = false) {
  hideMp();
  $('browse').inert = true;
  screen = id;
  modal(title, caption, body, wide);
  banners.schedule(id);
  $('close-modal').onclick = onClose;
  if (!onClose) $('close-modal').hidden = true;
  ui.overlay.querySelector('section').setAttribute('role', 'dialog');
  ui.overlay.querySelector('section').setAttribute('aria-label', title);
  ui.menu.inert = true;
  ui.overlay.querySelector('input,button:not([hidden]):not(.close-button)')?.focus({ preventScroll: true });
}
function hideMp() {
  if (!ui.mp) return;
  ui.mp.hidden = true;
  ui.mp.replaceChildren();
  mpCloseHandler = null;
}
let mpCloseHandler = null;
let launchSeq = 0;
let tipCursor = 0;
const LOAD_TIPS = [
  'Press E to Energy Dash across open sightlines or dodge incoming fire.',
  'Hold crouch while sprinting to chain a low-profile tactical speed slide.',
  'Hold right-click with the RG-7 Arc Railgun to charge a piercing rail beam.',
  'Press T to trigger Recon Sonar and sweep enemy silhouettes through walls.',
  'Press G to bank plasma frags off arena walls and clear upper decks.',
  'Use floor launch pads to claim high-ground angles over central lanes.',
];

function showLoading(mapId, modeLabel, qualityLabel) {
  const el = ui.loading;
  if (!el) return;
  const idx = Math.max(0, MAPS.findIndex((m) => m.id === mapId));
  const arena = MAPS[idx] || MAPS[0];
  const bd = $('load-backdrop');
  if (bd) bd.style.backgroundImage = `url('./${arena.id}.jpg')`;
  if ($('load-sector')) $('load-sector').textContent = `SECTOR 0${idx + 1} · ${arena.type.toUpperCase()}`;
  if ($('load-map')) $('load-map').textContent = arena.name.toUpperCase();
  if ($('load-mode')) $('load-mode').textContent = modeLabel.toUpperCase();
  if ($('load-quality')) $('load-quality').textContent = qualityLabel.toUpperCase();
  if ($('load-tip')) $('load-tip').textContent = LOAD_TIPS[tipCursor++ % LOAD_TIPS.length];
  if ($('load-stage')) $('load-stage').textContent = 'INITIALIZING SYSTEMS…';
  if ($('load-pct')) $('load-pct').textContent = '0%';
  if ($('load-fill')) $('load-fill').style.transform = 'scaleX(0)';
  const chips = $('load-chips');
  if (chips) {
    for (const c of chips.children) c.className = '';
  }
  el.classList.remove('fading', 'hidden');
}

function updateLoading({ stage, pct, label, doneStages }) {
  if ($('load-stage') && label) $('load-stage').textContent = label;
  if ($('load-pct')) $('load-pct').textContent = `${Math.max(0, Math.min(100, Math.round(pct)))}%`;
  if ($('load-fill')) $('load-fill').style.transform = `scaleX(${Math.max(0, Math.min(1, pct / 100))})`;
  const chips = $('load-chips');
  if (chips) {
    const doneSet = new Set(doneStages || []);
    for (const c of chips.children) {
      const id = c.dataset.stage;
      c.classList.toggle('done', doneSet.has(id));
      c.classList.toggle('active', !doneSet.has(id) && id === stage);
    }
  }
}

function hideLoading(immediate = false) {
  const el = ui.loading;
  if (!el || el.classList.contains('hidden')) return;
  if (immediate) {
    el.classList.remove('fading');
    el.classList.add('hidden');
    return;
  }
  el.classList.add('fading');
  setTimeout(() => {
    if (el.classList.contains('fading')) {
      el.classList.add('hidden');
      el.classList.remove('fading');
    }
  }, 190);
}

function home() {
  launchSeq++;
  hideLoading(true);
  banners.clear();
  platform.clearMatch();
  hideBrowser();
  hideMp();
  refreshSetup();
  if (game.active || game.finishing) game.stop();
  platform.gameplayStop();
  if (net.room || screen === 'connecting') {
    if (!net.socket?.lan) platform.updateRoom(null);
    net.disconnect();
  }
  closeModal();
  screen = 'home';
  ui.menu.inert = false;
  ui.menu.classList.remove('hidden');
  profile();
  soundLevel();
}
function hideBrowser() {
  $('browse').hidden = true;
  $('browse').replaceChildren();
  $('browse').onkeydown = null;
}
function refreshSetup() {
  const m = MODES.find((entry) => entry.id === mode);
  const map = MAPS[mapIndex];
  const best = data.bests[bestKey(map.id, data.settings.difficulty)];
  $('mode-open').innerHTML = destination(
    'Solo mode',
    m,
    mode === 'overdrive' && best ? '90 seconds · Best ' + best.toLocaleString('en-US') : m.tag,
    solo,
  );
  $('map-open').innerHTML = destination(
    'Map',
    map,
    map.type.toLowerCase() + ' · ' + map.size.toLowerCase(),
    MAPS,
  );
  $('quick-options').innerHTML = options(mode, data);
}
function saveSetup(id, map) {
  mode = id;
  mapIndex = MAPS.indexOf(map);
  refreshSetup();
  if (data.mode === id && data.map === map.id) return;
  data.mode = id;
  data.map = map.id;
  persist();
}
function browse(tab, room = false) {
  banners.clear();
  const privateSetup = screen === 'connect';
  const code = privateSetup ? $('code').value : '';
  const lan = privateSetup && !!$('lan-active');
  closeModal();
  hideMp();
  ui.menu.inert = true;
  screen = 'browse';
  const returnTo = () => {
    hideBrowser();
    if (room) return lobby();
    if (privateSetup) return roomSetup(false, code, lan);
    home();
    $(tab + '-open').focus({ preventScroll: true });
  };
  openSelection($('browse'), {
    tab,
    mode: room || privateSetup ? 'versus' : mode,
    map: room || privateSetup ? roomMap : MAPS[mapIndex],
    data,
    room,
    privateSetup,
    onBack(id, map) {
      if (!room && !privateSetup && id !== 'versus') saveSetup(id, map);
      returnTo();
    },
    onPlay(id, map, join) {
      if (room) {
        if (map.id !== net.room.map) net.changeMap(map.id);
        returnTo();
        return;
      }
      hideBrowser();
      if (id === 'versus') {
        roomMap = map;
        roomSetup(join, code, lan);
      } else {
        saveSetup(id, map);
        play();
      }
    },
    onOption(id, done) {
      openOption(id, () => {
        closeModal();
        screen = 'browse';
        $('browse').inert = false;
        done();
      });
    },
  });
}
function openOption(id, back) {
  if (id === 'arsenal') return arsenal(back);
  if (id === 'room') return roomSetup(true);
  if (id === 'rotation') {
    dialog(
      'rotation',
      'Weapon rotation',
      'Gun circuit  /  18 eliminations',
      rotation() +
        '<p>Advance one slot per elimination. Complete this sequence three times to win.</p>' +
        primary('done', 'Back'),
      back,
      true,
    );
    $('done').onclick = back;
    return;
  }
  const descriptions = {
    easy: 'Slower bots with longer reaction times and lower damage.',
    normal: 'Balanced speed, accuracy and damage.',
    hard: 'Faster bots with sharper aim and higher damage.',
  };
  dialog(
    'difficulty',
    'Bot difficulty',
    'Solo matches',
    Object.entries(descriptions)
      .map(
        ([key, desc]) =>
          `<button class="tier" data-tier="${key}" aria-pressed="${key === data.settings.difficulty}"><strong>${key}</strong><span>${desc}</span>${icon('check')}</button>`,
      )
      .join(''),
    back,
  );
  for (const btn of all('[data-tier]'))
    btn.onclick = () => {
      data.settings.difficulty = btn.dataset.tier;
      persist();
      back();
    };
}
function soundLevel() {
  sound.footsteps = data.settings.footsteps;
  sound.volume = platform.muted || platform.ads.showing || away ? 0 : data.settings.volume;
  $('sound').innerHTML = icon(sound.volume ? 'volume' : 'soundOff');
  $('sound').setAttribute('aria-label', sound.volume ? 'Mute sound' : 'Enable sound');
}
function profile() {
  $('profile-name').textContent = name();
  $('level').textContent = 'LEVEL ' + String(level()).padStart(2, '0');
  document.querySelector('.xp i').style.width = (xp() % 500) / 5 + '%';
  $('profile').setAttribute(
    'aria-label',
    platform.username || !liveRooms ? 'View player stats' : 'Edit player profile',
  );
  $('sign-in').hidden = !(
    platform.ready &&
    !platform.user &&
    (platform.kind === 'y8' ||
      (platform.kind === 'crazygames' &&
        platform.sdk.user?.isUserAccountAvailable &&
        platform.sdk.user?.showAuthPrompt))
  );
  $('platform-status').textContent = platform.status;
  const avatar = platform.user?.profilePictureUrl || platform.user?.avatars?.medium_secure_url;
  const badge = document.querySelector('#profile .badge');
  if (avatar?.startsWith('https://')) {
    if (badge.firstElementChild?.src !== avatar) {
      const pic = new Image();
      pic.alt = '';
      pic.onerror = () => {
        badge.innerHTML = icon('star');
      };
      pic.src = avatar;
      badge.replaceChildren(pic);
    }
  } else if (badge.querySelector('img')) badge.innerHTML = icon('star');
}
async function persist() {
  if (!ready) return;
  const ok = await platform.save(data);
  if (!ok && platform.ready && !platform.status.includes('SIGN IN')) toast(platform.status);
  profile();
}
async function restore() {
  const version = ++restoreVersion;
  ready = false;
  lockProfile(true);
  const save = await platform.load();
  if (version !== restoreVersion) return;
  Object.assign(data, structuredClone(DEFAULT_SAVE), { loadout: 'rifle' });
  if (save) {
    data.bests = restoreBests(save.bests);
    const s = save.settings || {};
    data.settings.bindings = bindingsFrom(s.bindings);
    for (const [key, lo, hi] of [
      ['sensitivity', 0.2, 3],
      ['fov', 65, 105],
      ['volume', 0, 1],
      ['footsteps', 0, 1.5],
    ]) {
      if (Number.isFinite(s[key])) data.settings[key] = clamp(s[key], lo, hi);
    }
    if (['easy', 'normal', 'hard'].includes(s.difficulty)) data.settings.difficulty = s.difficulty;
    if (QUALITY_IDS.includes(s.quality)) data.settings.quality = s.quality;
    data.settings.perfOverlay = !!s.perfOverlay;
    for (const key of ['kills', 'deaths', 'wins', 'matches', 'heads', 'best', 'bonus', 'frags', 'railKills', 'dashKills', 'captures']) {
      data.stats[key] = Number.isSafeInteger(save.stats?.[key]) ? Math.max(0, save.stats[key]) : 0;
    }
    if (typeof save.name === 'string') data.name = save.name.trim().slice(0, 20) || 'Operator';
    data.loadout = WEAPON_IDS.includes(save.loadout) ? save.loadout : 'rifle';
    const skinObj = WEAPON_SKINS.find((sk) => sk.id === save.skin);
    data.skin = skinObj && skinUnlocked(skinObj, data.stats) ? skinObj.id : 'ceramic';
    data.medals = save.medals && typeof save.medals === 'object' ? { ...save.medals } : {};
  }
  data.skin ??= 'ceramic';
  data.medals ??= {};
  applyWeaponSkin(data.skin);
  data.settings.touch = touchSettings(save?.settings?.touch);
  game.touch.configure(data.settings.touch);
  if (!save?.settings?.quality) data.settings.quality = detectDefaultQuality(game.touch.enabled);
  document.documentElement.dataset.quality = data.settings.quality;
  data.mode = solo.some((m) => m.id === save?.mode) ? save.mode : 'elimination';
  data.map = MAPS.some((m) => m.id === save?.map) ? save.map : 'grid';
  if (!net.room && !game.active) {
    mode = data.mode;
    mapIndex = MAPS.findIndex((m) => m.id === data.map);
  }
  refreshSetup();
  ready = true;
  profile();
  soundLevel();
  lockProfile(false);
}
function editName() {
  if (platform.username || !liveRooms) return stats();
  dialog(
    'profile',
    'Profile',
    'Level ' + level() + '  /  ' + (xp() % 500) + ' of 500 XP',
    `<label class="field">DISPLAY NAME<input id="callsign" type="text" maxlength="20" autocomplete="off" /></label><p>Your display name appears in private rooms.</p>${primary('confirm', 'Save profile')}`,
  );
  $('callsign').value = data.name;
  $('confirm').onclick = () => {
    data.name = $('callsign').value.replace(/[<>]/g, '').trim() || 'Operator';
    persist();
    home();
  };
  $('callsign').onkeydown = (e) => {
    if (e.key === 'Enter') $('confirm').click();
  };
}
function stats() {
  const s = data.stats;
  const rank = rankFor(level());
  const medalsHtml = Object.values(MEDALS)
    .map((m) => {
      const count = data.medals?.[m.id] || 0;
      return `<div class="medal-card ${count ? 'earned' : 'locked'}" style="--accent:${m.color}"><strong>${m.title}</strong><small>${count ? '×' + count + ' earned' : m.desc}</small></div>`;
    })
    .join('');
  const challHtml = CHALLENGES.map((ch) => {
    const cur = Math.min(ch.target, s[ch.key] || 0);
    const pct = Math.round((cur / ch.target) * 100);
    return `<div class="chall-row"><span>${ch.label}</span><b>${cur} / ${ch.target}</b><i><em style="width:${pct}%"></em></i></div>`;
  }).join('');
  dialog(
    'stats',
    'Player stats',
    `<span style="color:${rank.color}">${rank.title}</span> · Level ${level()}  /  ${xp()} XP`,
    summary(
      [
        ['MATCHES', s.matches],
        ['WINS', s.wins],
        ['BEST STREAK', s.best || 0],
        ['KILLS', s.kills],
        ['DEATHS', s.deaths],
        ['HEADSHOTS', s.heads || 0],
      ],
      'stats-six',
    ) +
      '<h3 class="best-heading">Combat Medals</h3>' +
      `<div class="medals-grid">${medalsHtml}</div>` +
      '<h3 class="best-heading">Career Challenges</h3>' +
      `<div class="challenges-grid">${challHtml}</div>` +
      '<h3 class="best-heading">Overdrive bests · ' +
      data.settings.difficulty +
      '</h3>' +
      summary(
        MAPS.map((m) => [m.id.toUpperCase(), data.bests[bestKey(m.id, data.settings.difficulty)] || '—']),
        'bests-four',
      ) +
      '<p>Finish a match to record stats and unlock weapon finishes. Earn 10 XP per kill, 15 XP per match, 75 XP per win, plus medal bonuses.</p>' +
      primary('done', 'Back to lobby'),
    home,
    true,
  );
  $('done').onclick = home;
  function catalog() {
    if (screen !== 'stats') return;
    ui.overlay.querySelector('.stats-links')?.remove();
    const bar = document.createElement('div');
    bar.className = 'stats-links';
    for (const [available, label, awards] of [
      [platform.scoreTable, 'Overdrive rankings', false],
      [platform.achievements.length, 'Achievements', true],
    ]) {
      if (!available) continue;
      const button = document.createElement('button');
      button.className = 'secondary-button';
      button.textContent = label;
      button.onclick = () => {
        banners.clear();
        platform.openBoard(awards).catch(() => toast('Please try again later.'));
      };
      bar.append(button);
    }
    if (bar.childElementCount) $('done').before(bar);
  }
  catalog();
  if (platform.kind === 'y8') platform.catalogTask?.then(catalog);
}
function arsenal(back = home) {
  const active = data.loadout || 'rifle';
  let chosenSkin = data.skin || 'ceramic';
  let stage;
  const close = () => {
    applyWeaponSkin(data.skin || 'ceramic');
    stage?.dispose();
    stage = null;
    back();
  };
  const specText = (id) => {
    const w = WEAPONS[id];
    const dmg = w.pellets ? `${w.damage}×${w.pellets}` : w.damage;
    return `${dmg} DMG · ${w.mag ? w.mag + ' RDS' : w.range + 'M REACH'} · ${w.mag ? (w.auto ? 'AUTO' : w.pierce ? 'PIERCE' : 'SEMI') : 'MELEE'}`;
  };
  const skinButtons = WEAPON_SKINS.map((sk) => {
    const open = skinUnlocked(sk, data.stats);
    const activeSkin = sk.id === chosenSkin;
    return `<button class="skin-chip ${activeSkin ? 'selected' : ''} ${open ? '' : 'locked'}" data-skin="${sk.id}" aria-pressed="${activeSkin}" ${open ? '' : 'disabled'}>
      <i style="background:linear-gradient(135deg,${sk.swatch[0]},${sk.swatch[1]} 65%,${sk.swatch[2]})"></i>
      <span><strong>${sk.name}</strong><small>${open ? sk.tag : 'LOCKED · ' + sk.requirement.label}</small></span>
    </button>`;
  }).join('');
  dialog(
    'arsenal',
    'Arsenal',
    'Choose your starting weapon & finish',
    `<div class="arsenal-stage" id="arsenal-stage">
      <div class="stage-meta"><strong id="stage-name">${WEAPONS[active].name}</strong><small id="stage-spec">${specText(active)}</small></div>
      <span class="stage-hint">Drag to rotate 3D preview</span>
    </div>
    <div class="skin-bar" aria-label="Weapon finish">${skinButtons}</div>
    <div class="arsenal-grid">${WEAPON_IDS.map((id, i) => {
      const w = WEAPONS[id];
      const dmg = w.pellets ? `${w.damage}×${w.pellets}` : w.damage;
      const barPct = Math.min(100, w.pellets ? w.damage * 4.5 : w.damage);
      return `<button class="arsenal-card ${id === active ? 'selected' : ''}" data-loadout="${id}" aria-pressed="${active === id}"><small>0${i + 1} / ${w.type.toUpperCase()}</small><div class="weapon-preview"><img alt="" src="./${id}.webp"></div><h3>${w.name}</h3>
        <p>${dmg} dmg · ${w.mag ? w.mag + ' rds' : w.range + 'm reach'}<br>${w.mag ? (w.auto ? 'Automatic' : w.pierce ? 'Piercing' : 'Tap to fire') : 'Melee'}</p><div class="stat-bar"><span style="width:${barPct}%"></span></div></button>`;
    }).join(
      '',
    )}</div><p>Switch with 1–8 or the wheel. Gun Circuit rotates the classic six weapons.</p>${primary('confirm', 'Equip ' + WEAPONS[active].name)}`,
    close,
    true,
  );
  try {
    game.view ??= new ArenaView(sound);
    applyWeaponSkin(chosenSkin);
    stage = inspectWeapons(game.view, $('arsenal-stage'), active);
  } catch (error) {
    console.error(error);
    $('arsenal-stage').hidden = true;
  }
  let selected = active;
  for (const sb of all('[data-skin]'))
    sb.onclick = () => {
      chosenSkin = sb.dataset.skin;
      applyWeaponSkin(chosenSkin);
      for (const other of all('[data-skin]')) {
        other.classList.toggle('selected', other === sb);
        other.setAttribute('aria-pressed', other === sb);
      }
    };
  for (const b of all('[data-loadout]'))
    b.onclick = () => {
      selected = b.dataset.loadout;
      for (const other of all('[data-loadout]')) {
        other.classList.toggle('selected', other === b);
        other.setAttribute('aria-pressed', b === other);
      }
      $('stage-name').textContent = WEAPONS[selected].name;
      $('stage-spec').textContent = specText(selected);
      stage?.select(selected);
      $('confirm').firstChild.textContent = 'Equip ' + WEAPONS[selected].name;
    };
  $('confirm').onclick = () => {
    data.loadout = selected;
    data.skin = chosenSkin;
    applyWeaponSkin(data.skin);
    persist();
    close();
    toast(WEAPONS[selected].name + ' equipped');
  };
}
function touchControls(back) {
  const initial = touchSettings(data.settings.touch);
  dialog(
    'controls',
    'Touch controls',
    'Mobile layout',
    `<div class="pad-help">
      <p><b>Move</b> Drag the stick or start on the movement side. Push past the top ring to sprint. Hold crouch during a sprint to slide.</p>
      <p><b>Look and fire</b> Swipe to look. Drag the large fire button to track a target while shooting. Tap a weapon below to equip it.</p>
    </div>
    <div class="settings-grid">
    <label class="field">LOOK SPEED<input id="pad-speed" type="range" min="0.4" max="2.5" step="0.05"></label>
    <label class="field">BUTTON SIZE<input id="pad-scale" type="range" min="0.85" max="1.16" step="0.01"></label>
    <label class="field">AIM<select id="pad-hold"><option value="false">Tap to toggle</option><option value="true">Hold to aim</option></select></label>
    <label class="field">MOVE STICK<select id="pad-left"><option value="false">Left side</option><option value="true">Right side</option></select></label>
    <label class="field">SECOND FIRE BUTTON<select id="pad-alt"><option value="true">On</option><option value="false">Off</option></select></label>
    </div>
    <div class="modal-actions">${secondary('pad-defaults', 'Reset')}${secondary('physical', 'Keyboard & mouse')}${primary('done', 'Apply')}</div>`,
    back,
    true,
  );
  const load = (values) => {
    for (const key of Object.keys(values)) $('pad-' + key).value = values[key];
  };
  load(initial);
  $('pad-defaults').onclick = () => load(touchSettings());
  $('physical').onclick = () => controls(back, true);
  $('done').onclick = () => {
    const value = (key) => $('pad-' + key).value;
    data.settings.touch = touchSettings({
      speed: +value('speed'),
      scale: +value('scale'),
      left: value('left') === 'true',
      hold: value('hold') === 'true',
      alt: value('alt') === 'true',
    });
    game.touch.configure(data.settings.touch);
    persist();
    back();
  };
}
function controls(back = home, physical = false) {
  if (game.touch.enabled && !physical) return touchControls(back);
  dialog(
    'controls',
    'Controls',
    'Keyboard & mouse',
    `<p class="bind-tip">Sprint and hold crouch to slide. Release to stop or jump to exit. Mouse look and Esc to pause are always available.</p>
    <div class="bindings"></div><p id="binding-info" role="status"></p>
    <div class="bind-footer">${secondary('reset-keys', 'Reset defaults')}${primary('done', 'Apply controls')}</div>`,
    back,
    true,
  );
  editControls(ui.overlay.querySelector('.modal'), data.settings, (bindings) => {
    data.settings.bindings = bindings;
    if (game.active) game.configureInput();
    persist();
    back();
  });
}
function settings(back = home) {
  const s = data.settings;
  const audioKeys = ['volume', 'footsteps'];
  const sliders = ['sensitivity', 'fov', ...audioKeys];
  const slider = (key, label, min, max, step) =>
    `<label class="field ${audioKeys.includes(key) ? '' : 'full'}"><span class="setting-title">${label}<output id="${key}-value"></output></span><input type="range" id="${key}" min="${min}" max="${max}" step="${step}" value="${s[key]}"></label>`;
  dialog(
    'settings',
    'Settings',
    'Game preferences',
    `<div class="settings-grid">${slider('sensitivity', game.touch.enabled ? 'AIM SENSITIVITY' : 'MOUSE SENSITIVITY', 0.2, 3, 0.05)}${slider('fov', 'FIELD OF VIEW', 65, 105, 1)}${slider('volume', 'MASTER VOLUME', 0, 1, 0.01)}${slider('footsteps', 'OTHER FOOTSTEPS', 0, 1.5, 0.05)}
    <label class="field">BOT DIFFICULTY<select id="difficulty"><option value="easy">Easy</option><option value="normal">Normal</option><option value="hard">Hard</option></select></label>
    <label class="field">GRAPHICS<select id="quality">${QUALITY_IDS.map((id) => `<option value="${id}">${QUALITY_PRESETS[id].label}</option>`).join('')}</select></label>
    <label class="field">PERFORMANCE HUD<select id="perf-overlay"><option value="false">Off</option><option value="true">On</option></select></label></div>
    ${primary('confirm', 'Apply settings')}`,
    back,
  );
  $('difficulty').value = game.active && game.run ? game.run.difficulty : s.difficulty;
  $('difficulty').disabled = game.active && (!!game.run || game.online);
  $('quality').value = s.quality;
  $('perf-overlay').value = String(!!s.perfOverlay);
  for (const key of sliders) {
    const update = () =>
      ($(key + '-value').value = audioKeys.includes(key)
        ? Math.round($(key).value * 100) + '%'
        : $(key).value + (key === 'fov' ? '°' : '×'));
    $(key).oninput = update;
    update();
  }
  $('confirm').onclick = () => {
    for (const key of sliders) s[key] = +$(key).value;
    s.quality = $('quality').value;
    document.documentElement.dataset.quality = s.quality;
    s.perfOverlay = $('perf-overlay').value === 'true';
    if (!$('difficulty').disabled) s.difficulty = $('difficulty').value;
    if (game.active) game.updateSettings(s);
    soundLevel();
    persist();
    back();
  };
}
function play(room = null, duel = null) {
  if (platform.ads.pending) return;
  banners.clear();
  if (!room && platform.kind === 'y8' && platform.ads.available && !breakConsumed) {
    const placement = y8Next ? 'next' : 'start';
    const current = screen;
    sound.start();
    videoBreak(placement).then(() => {
      if (screen !== current || game.active) return;
      if (document.hidden || !document.hasFocus() || navigator.userActivation?.isActive === false) {
        dialog('match-ready', 'Match ready', 'Gridlash', primary('ready-play', 'Enter arena'));
        $('ready-play').onclick = () => launchMatch(room, duel);
      } else launchMatch(room, duel);
    });
    return;
  }
  launchMatch(room, duel);
}
async function launchMatch(room, duel) {
  const seq = ++launchSeq;
  breakConsumed = false;
  y8Next = false;
  challenge = duel;
  hideBrowser();
  hideMp();
  screen = 'loading';
  ui.menu.classList.add('hidden');
  closeModal();
  // Unlock Web Audio synchronously inside the user gesture before async preload slices.
  sound.start();
  const matchMode = room ? room.mode || 'elimination' : duel ? 'overdrive' : mode;
  const matchMap = room?.map || duel?.map || MAPS[mapIndex].id;
  const matchSettings = duel ? { ...data.settings, difficulty: duel.difficulty } : data.settings;
  const matchLoadout = data.loadout || 'rifle';
  const modeInfo = (room ? mpModeById(matchMode) : null) || MODES.find((m) => m.id === matchMode);
  const modeLabel = (room?.ffa ? 'FFA · ' : '') + (modeInfo?.name || matchMode);
  const qualityLabel = QUALITY_PRESETS[matchSettings.quality]?.label || matchSettings.quality || 'Performance';
  showLoading(matchMap, modeLabel, qualityLabel);
  try {
    const started = await game.preloadAndStart(
      matchMode,
      matchMap,
      matchSettings,
      matchLoadout,
      room,
      duel ? duel.score + 25 : undefined,
      (progress) => {
        if (seq === launchSeq) updateLoading(progress);
      },
      () => seq !== launchSeq,
    );
    if (!started || seq !== launchSeq) return;
    screen = 'game';
    hideLoading(false);
    platform.matchStarted(game.mode.id, game.map, game.settings.difficulty);
    if (document.hidden) game.pause();
  } catch (error) {
    if (seq !== launchSeq) return;
    console.error(error);
    home();
    $('hud').classList.add('hidden');
    toast('Could not start 3D rendering. Enable WebGL 2 in your browser and retry.');
  }
}
function syncFullscreen(active = isFullscreen()) {
  const homeBtn = $('fullscreen');
  if (homeBtn) {
    homeBtn.innerHTML = icon(active ? 'exitFullscreen' : 'fullscreen');
    homeBtn.setAttribute('aria-pressed', String(active));
    homeBtn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
  }
  const mpBtn = $('mp-fullscreen');
  if (mpBtn) {
    mpBtn.innerHTML = icon(active ? 'exitFullscreen' : 'fullscreen');
    mpBtn.setAttribute('aria-pressed', String(active));
    mpBtn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
  }
  const pauseBtn = $('toggle-fs');
  if (pauseBtn) pauseBtn.textContent = active ? 'Exit fullscreen' : 'Fullscreen';
  game.touch?.setFullscreen?.(active);
}
function showIosFullscreenGuide(back) {
  dialog(
    'ios-fullscreen',
    'Full screen on iPhone',
    'Safari iOS tip',
    `<p>iPhone Safari hides element fullscreen, so Gridlash expanded to fill your viewport. For zero-bar true fullscreen:</p>
    <ol class="ios-fs-steps">
      <li>Tap the <b>Share</b> button in Safari&apos;s toolbar.</li>
      <li>Choose <b>Add to Home Screen</b> and tap <b>Add</b>.</li>
      <li>Launch <b>Gridlash</b> from your Home Screen icon.</li>
    </ol>
    ${primary('ios-fs-done', 'Got it')}`,
    back,
  );
  $('ios-fs-done').onclick = back;
}
async function requestFullscreen(fromScreen) {
  const resumeTarget = () => {
    if (fromScreen === 'game') {
      closeModal();
      game.resume();
    } else if (fromScreen === 'pause') {
      paused();
    } else if (fromScreen === 'connect' || fromScreen === 'lobby') {
      if (net.room) lobby();
      else roomSetup();
    } else {
      home();
    }
  };
  await toggleFullscreen({
    onIosGuide: () => {
      if (fromScreen === 'game' && game.active && !game.paused) game.pause();
      showIosFullscreenGuide(resumeTarget);
    },
    onToast: toast,
  });
  syncFullscreen();
}
function paused() {
  platform.gameplayStop();
  const note = game.online ? 'Match continues in room ' + net.room.code : 'Simulation paused';
  dialog(
    'pause',
    game.online ? 'Match menu' : 'Paused',
    game.mode.name + ' / ' + game.map + ' · ' + note,
    `<button id="pause-map" class="room-preview" style="background-image:linear-gradient(90deg,#070a0ff0,#070a0f80 55%,transparent),url('./${game.map}.jpg')">${game.map} layout ${icon('map')}</button><p>${game.mode.description}</p>${primary('resume', 'Resume')}<div class="modal-actions">${secondary('prefs', 'Settings')}${secondary('help', 'Controls')}${secondary('toggle-fs', isFullscreen() ? 'Exit fullscreen' : 'Fullscreen')}${secondary('quit', 'Leave match')}</div>`,
    () => game.resume(),
  );
  $('pause-map').onclick = () => {
    dialog(
      'floor-plan',
      game.map,
      game.mode.name + ' / Starting positions',
      `<div class="diagram">${layout(game.map, game.mode.id, game.online)}</div><div class="station-key"><span>＋ 40 HP</span><span>↯ Speed · 8s</span><span>⇈ Launch pad</span></div>` +
        primary('done', 'Back to match menu'),
      paused,
    );
    $('done').onclick = paused;
  };
  $('resume').onclick = () => game.resume();
  $('prefs').onclick = () => settings(paused);
  $('help').onclick = () => controls(paused);
  $('toggle-fs').onclick = () => requestFullscreen('pause');
  $('quit').onclick = home;
}
function results(won, p) {
  platform.gameplayStop();
  const s = data.stats;
  if (game.run) {
    const run = game.run,
      key = bestKey(game.map, run.difficulty);
    run.record = run.score > (data.bests[key] || 0);
    if (run.record) data.bests[key] = run.score;
    run.best = data.bests[key] || 0;
  }
  s.matches++;
  s.wins += won ? 1 : 0;
  s.kills += p.kills;
  s.deaths += p.deaths;
  s.heads = (s.heads || 0) + p.heads;
  s.frags = (s.frags || 0) + (p.frags || 0);
  s.railKills = (s.railKills || 0) + (p.railKills || 0);
  s.dashKills = (s.dashKills || 0) + (p.dashKills || 0);
  s.captures = (s.captures || 0) + (p.captures || 0);
  s.best = Math.max(s.best || 0, p.best);
  data.medals ??= {};
  let medalXp = 0;
  for (const mId of p.medals || []) {
    data.medals[mId] = (data.medals[mId] || 0) + 1;
    medalXp += MEDALS[mId]?.xp || 0;
  }
  if (medalXp) s.bonus = (s.bonus || 0) + medalXp;
  persist();
  platform
    .matchEnded({
      mode: game.mode.id,
      won,
      score: game.run?.score || 0,
      record: game.run?.record,
      kills: p.kills,
      best: p.best,
      wins: s.wins,
    })
    .catch(() => {});
  game.finalFrames(won, () => {
    y8Next = !game.online;
    showResults(won, p);
    if (document.hidden || away || game.paused) return;
    const result = $('outcome-title');
    const current = () => result.isConnected && screen === 'results' && !document.hidden && !away;
    if (game.online) {
      // Let the last shot and stray taps clear before a multiplayer break.
      // Recheck the room and this exact result before touching the SDK.
      if (platform.ads.automaticResult(game, net)) {
        setTimeout(() => {
          if (current() && platform.ads.automaticResult(game, net)) videoBreak('next');
        }, 1600);
      }
      return;
    }
    const offerBonus = () => {
      if (current() && game.elapsed >= 30 && platform.ads.offerReward(s.matches))
        bonusXP(report(game, won).xp);
    };
    // CrazyGames controls the midgame frequency. Only offer a separate,
    // opt-in reward on eligible results where no interstitial played.
    if (platform.ads.automaticResult(game, net)) {
      videoBreak('next').then((played) => {
        if (!played) offerBonus();
      });
    } else offerBonus();
  });
}
// Y8 solo interstitials need a player gesture even at the end of a match.
// Consume the placement here so the next Play doesn't request a second ad.
async function leaveResults(next) {
  if (
    !game.online &&
    platform.kind === 'y8' &&
    y8Next &&
    !breakConsumed &&
    game.elapsed >= 20 &&
    platform.ads.available
  ) {
    const result = $('outcome-title');
    breakConsumed = true;
    await videoBreak('next');
    if (!result.isConnected || screen !== 'results') return;
  }
  next();
}
function showResults(won, p) {
  screen = 'results';
  if (won) sound.win();
  else sound.defeat();
  const { xp: xpEarned, waves, clear, ours, theirs, reasonText } = report(game, won);
  const back = game.online ? lobby : () => play(null, challenge);
  const title = won ? 'Victory' : 'Defeat';
  const leveledUp = level() > 1 + Math.floor((xp() - xpEarned) / 500);
  const run = game.run;
  const score = run
    ? `<div class="result-score run-score"><div><strong>${run.score.toLocaleString('en-US')}</strong> Pts</div><div>${run.record ? 'New best' : 'Best ' + run.best} · ${run.difficulty}</div></div>`
    : waves
      ? `<div class="waves-cleared"><strong>${clear} / ${game.mode.goal}</strong> Waves cleared<div>${Array.from({ length: game.mode.goal }, (_, i) => `<i class="${i < clear ? 'cleared' : i === clear ? 'failed' : ''}"></i>`).join('')}</div></div>`
      : `<div class="result-score"><div>${game.ffa ? 'You' : game.online ? 'Your team' : 'You'} <strong>${ours}</strong></div><b>–</b><div><strong>${theirs}</strong> ${game.ffa ? 'Top rival' : game.online ? 'Opponents' : 'Bots'}</div></div>`;
  const standingsHtml =
    game.ffa && game.standings?.length
      ? `<div class="ffa-standings">${game.standings
          .slice(0, 6)
          .map(
            (row, i) =>
              `<div class="${row.id === net.id ? 'me' : ''}"><b>#${i + 1}</b><span></span><strong>${row.score}</strong><small>${row.kills}/${row.deaths}</small></div>`,
          )
          .join('')}</div>`
      : '';
  ui.overlay.innerHTML = `<section class="outcome ${run ? 'time-attack' : ''} ${won ? 'won' : 'lost'}" role="dialog" aria-labelledby="outcome-title">
    <header><svg viewBox="0 0 90 64" aria-hidden="true"><path transform="translate(24 7) skewX(-12)" fill="currentColor" d="M0 0H23V22H0zM29 0H52V22H29zM0 28H23V50H0zM29 28H52V50H29z"/></svg>
    Match complete<i></i><span>${game.ffa ? 'FREE FOR ALL · ' : ''}${game.mode.name} &nbsp; / &nbsp; ${game.map} &nbsp; / &nbsp; ${clock(game.elapsed)}</span></header>
    <div class="result-body">
      <div class="outcome-title"><h2 id="outcome-title">${title}</h2>${icon(won ? 'trophy' : 'skull')}</div>
      <p>${reasonText}</p>
      ${score}${standingsHtml}
      <div class="result-stats">${[
        ['Kills', p.kills],
        ['Deaths', p.deaths],
        ['Headshots', p.heads],
        ['Best streak', p.best],
        [leveledUp ? 'Level up · ' + level() : 'XP earned', '+' + xpEarned],
      ]
        .map(([label, value]) => `<div><strong>${value}</strong>${label}</div>`)
        .join('')}</div>
      <div class="result-actions">${primary('again', game.online ? 'Return to room' : 'Play again')}${game.online ? '' : run?.score ? secondary('copy-score', 'Copy challenge') : secondary('change-setup', 'Change setup')}${secondary('quit', 'Main menu')}</div>
    </div>
  </section>`;
  ui.overlay.classList.remove('hidden');
  if (game.ffa && game.standings?.length) {
    ui.overlay.querySelectorAll('.ffa-standings span').forEach((node, i) => {
      node.textContent = game.standings[i]?.name || '';
    });
  }
  $('again').focus({ preventScroll: true });
  $('again').onclick = back;
  if ($('copy-score'))
    $('copy-score').onclick = () =>
      copy(
        'Beat my ' +
          run.score +
          ' points in Gridlash Overdrive · ' +
          game.map +
          ' / ' +
          run.difficulty +
          ' · Challenge code ' +
          challengeCode(game.map, run),
      );
  if ($('change-setup'))
    $('change-setup').onclick = () =>
      leaveResults(() => {
        home();
        browse('mode');
      });
  $('quit').onclick = () => leaveResults(home);
}
function challengeMenu(back = home) {
  const day = Math.floor(Date.now() / 86400000);
  const arena = MAPS[day % MAPS.length];
  const target = 1250 + 250 * (day % 5);
  dialog(
    'challenges',
    'Challenges',
    'Overdrive   /   90 seconds',
    `
    <div class="daily-card" style="background-image:linear-gradient(90deg,#06090fe8,#06090f55 72%,#06090f1a),url('./${arena.id}.jpg')">
    <small>Daily run · ${arena.name}</small><strong>${target.toLocaleString('en-US')} PTS</strong><span>Normal · Changes at midnight UTC</span></div>
    ${primary('daily-play', 'Play daily run')}
    <form id="code-duel">
    <label class="field">FRIEND CHALLENGE<input type="text" autocomplete="off" maxlength="256" placeholder="Paste a score code" id="code"></label>
    <p id="challenge-tip" role="status">Finish an Overdrive run to copy your score code. Paste a friend’s code here to beat their score.</p>
    ${secondary('join-room', 'Play challenge')}</form>`,
    back,
  );
  $('daily-play').onclick = () => play(null, { map: arena.id, difficulty: 'normal', score: target - 25 });
  $('code').oninput = () => {
    const duel = readChallenge($('code').value);
    $('challenge-tip').textContent = duel
      ? duel.map.toUpperCase() + ' · ' + duel.difficulty + ' · Beat ' + duel.score + ' points.'
      : 'Paste an Overdrive code or the whole challenge message.';
  };
  $('code-duel').onsubmit = (e) => {
    e.preventDefault();
    const duel = readChallenge($('code').value);
    if (duel) return play(null, duel);
    $('challenge-tip').textContent = 'Check the code. It should look like VX-G-N-1500.';
    $('code').select();
  };
}

function multiplayer() {
  roomMap = MAPS[mapIndex];
  roomSetup();
}
let teamSize = 4;
let roomMode = 'elimination';
let roomFfa = false;
let mpShowLayout = false;
function roomDialog(id, title, room, body, close = home) {
  banners.clear();
  closeModal();
  hideBrowser();
  screen = id;
  mpCloseHandler = close;
  ui.menu.classList.add('hidden');
  ui.menu.inert = true;
  const arenaId = room?.map || roomMap?.id || MAPS[mapIndex].id;
  ui.mp.hidden = false;
  ui.mp.innerHTML = `<div class="mp-scenery"><img alt="" src="./${arenaId}.jpg" data-art="${arenaId}"></div>
    <section class="multiplayer-panel mp-${id} modal" role="region" aria-label="${title}">
      <header class="mp-header">
        <button type="button" class="mp-back" id="close-modal" aria-label="Back">${icon('left')}<span>${id === 'lobby' ? 'Leave' : 'Lobby'}</span></button>
        <div class="mp-title-block">
          <div class="eyebrow">${roomCaption(room, roomMode, roomFfa)}</div>
          <h2>${title}</h2>
        </div>
        <div class="mp-head-right">
          <button type="button" class="mp-fs" id="mp-fullscreen" aria-label="${isFullscreen() ? 'Exit fullscreen' : 'Enter fullscreen'}" aria-pressed="${isFullscreen()}" title="Fullscreen">${icon(isFullscreen() ? 'exitFullscreen' : 'fullscreen')}</button>
          <span class="mp-esc-hint"><kbd>Esc</kbd> Back</span>
        </div>
      </header>
      <div class="mp-body">${body}</div>
    </section>`;
  $('close-modal').onclick = close;
  if (!close) $('close-modal').hidden = true;
  if ($('mp-fullscreen')) $('mp-fullscreen').onclick = () => requestFullscreen(id);
  ui.mp.querySelector('input,button:not([hidden]):not(.mp-back)')?.focus({ preventScroll: true });
}
function roomSetup(join = false, code = '', lan = false) {
  roomMap ??= MAPS[mapIndex];
  const tabs = net.peer
    ? `<div class="transports">
    <button id="internet" aria-pressed="${!lan}">${icon('team')} Online room</button>
    <button id="local" aria-pressed="${lan}">${icon('layers')} Direct LAN</button>
    <button id="challenges">${icon('timer')} Challenges</button>
  </div>`
    : '';
  const note = net.peer
    ? `<div class="peer-note" ${lan ? 'id="lan-active"' : ''}>${icon('shield')}${lan ? 'Same network · Pair one friend at a time without a server. Keep the host tab open.' : 'Peer to peer · The host must stay. Play with trusted friends. Peers may see your IP address.'}</div>`
    : '';
  roomDialog('connect', 'Multiplayer', null, tabs + roomEntry(roomMap, teamSize, roomMode, roomFfa, mpShowLayout) + note);
  if (net.peer) {
    $('internet').onclick = () => roomSetup();
    $('local').onclick = () => roomSetup(false, '', true);
    $('challenges').onclick = () => challengeMenu(() => roomSetup(join, code, lan));
  }
  const input = $('code');
  if (lan) {
    document.querySelector('label[for=code]').textContent = 'Host invite code';
    input.autocapitalize = 'off';
    input.maxLength = 2048;
    input.placeholder = 'Paste GL2-… code';
    input.spellcheck = false;
    $('join-room').querySelector('span').textContent = 'Get reply';
    $('create-room').firstChild.textContent = 'Create LAN room';
  } else {
    input.autocapitalize = 'characters';
  }
  const syncBrief = () => {
    const brief = $('mp-brief');
    if (brief) {
      brief.dataset.format = roomFfa ? 'ffa' : 'teams';
      brief.innerHTML = mpBriefHtml(roomMap, roomMode, roomFfa, mpShowLayout);
      const toggle = $('mp-layout-toggle');
      if (toggle)
        toggle.onclick = () => {
          mpShowLayout = !mpShowLayout;
          syncBrief();
        };
    }
    const eye = ui.mp.querySelector('.eyebrow');
    if (eye) eye.innerHTML = roomCaption(null, roomMode, roomFfa);
    const sizeLegend = $('size-legend');
    if (sizeLegend) sizeLegend.textContent = roomFfa ? 'Max players' : 'Max players per team';
    all('.size-picks label span').forEach((el, i) => {
      const n = i + 1;
      el.textContent = roomFfa ? `${n * 2}P` : `${n}v${n}`;
    });
    for (const m of MP_MODES) {
      const badge = ui.mp.querySelector(`[data-mode-badge="${m.id}"]`);
      if (!badge) continue;
      const goal = mpGoal(m.id, roomFfa);
      badge.textContent =
        m.id === 'circuit'
          ? `${goal} STAGES`
          : m.id === 'control'
            ? `${goal} PTS`
            : m.id === 'overdrive'
              ? `${m.seconds}S CHAIN`
              : m.id === 'survival'
                ? `${goal} ROUNDS`
                : `${goal} KILLS`;
    }
  };
  const syncLayoutBtn = $('mp-layout-toggle');
  if (syncLayoutBtn)
    syncLayoutBtn.onclick = () => {
      mpShowLayout = !mpShowLayout;
      syncBrief();
    };
  const preview = () => {
    if (lan) {
      input.classList.add('long-code');
      let ok = false;
      try {
        ok = !!offerCode(input.value);
      } catch {}
      input.classList.toggle('valid', ok);
      input.removeAttribute('aria-invalid');
      $('challenge-tip').textContent = ok
        ? 'Short invite code ready. Tap Get reply to generate your reply code.'
        : 'Ask your host to tap Pair player, paste their short code here, then send back your reply code.';
      $('room-error').textContent = '';
      return;
    }
    const duel = readChallenge(input.value);
    const id = roomId(input.value);
    if (id) input.value = id;
    else if (duel) input.value = challengeCode(duel.map, duel);
    input.classList.toggle('long-code', input.value.length > 6);
    input.classList.toggle('valid', !!(duel || id));
    input.removeAttribute('aria-invalid');
    $('join-room').querySelector('span').textContent = duel ? 'Play challenge' : 'Join room';
    $('challenge-tip').textContent = duel
      ? `Overdrive · ${duel.map.toUpperCase()} / ${duel.difficulty} · Beat ${duel.score} points in 90 seconds.`
      : id
        ? 'Room ID ready. Join to see the lobby and arena.'
        : 'Enter the host’s six-character ID. You can also paste an Overdrive challenge code here.';
    $('room-error').textContent = '';
  };
  input.value = code;
  input.oninput = preview;
  preview();
  if (join) input.focus();
  $('paste-code').onclick = async () => {
    try {
      const value = await navigator.clipboard.readText();
      if (!input.isConnected) return;
      input.value = value;
      preview();
    } catch {
      if (!input.isConnected) return;
      $('challenge-tip').textContent = game.touch.enabled
        ? 'Long-press the box and tap Paste.'
        : 'Paste directly into the field using Ctrl+V or ⌘V.';
    }
    input.focus();
  };
  for (const item of all('input[name=mp-format]'))
    item.onchange = () => {
      roomFfa = item.value === 'ffa';
      syncBrief();
    };
  for (const item of all('input[name=mp-mode]'))
    item.onchange = () => {
      roomMode = item.value;
      syncBrief();
    };
  for (const btn of all('[data-quick-map]'))
    btn.onclick = () => {
      const found = MAPS.find((m) => m.id === btn.dataset.quickMap);
      if (!found) return;
      roomMap = found;
      for (const other of all('[data-quick-map]')) other.setAttribute('aria-pressed', other === btn);
      const heroBtn = $('setup-map');
      heroBtn.dataset.arena = found.id;
      heroBtn.querySelector('span').innerHTML = `<small>Arena · ${found.type}</small>${found.id}`;
      const bg = ui.mp.querySelector('.mp-scenery img');
      if (bg) {
        bg.src = `./${found.id}.jpg`;
        bg.dataset.art = found.id;
      }
      syncBrief();
    };
  for (const item of all('input[name=size]'))
    item.onchange = () => {
      teamSize = Number(item.value);
    };
  $('setup-map').onclick = () => browse('map');
  $('create-room').onclick = () => connect(undefined, lan);
  $('join-form').onsubmit = (e) => {
    e.preventDefault();
    if (lan) {
      try {
        return connect(offerCode(input.value), input.value.trim());
      } catch (err) {
        $('room-error').textContent = err?.message || 'Paste the full invite code from Pair player.';
        input.setAttribute('aria-invalid', 'true');
        return;
      }
    }
    const duel = readChallenge(input.value);
    if (duel) return play(null, duel);
    const id = roomId(input.value);
    if (!id) {
      $('room-error').textContent =
        'Use a six-character room ID (0–9, A–F), an invite link or a challenge code.';
      input.setAttribute('aria-invalid', 'true');
      input.select();
      return;
    }
    connect(id);
  };
}
let requestId = 0;
async function connect(code, lan = false) {
  if (code && !roomId(String(code))) return roomSetup(true);
  if (code) code = roomId(String(code));
  if (screen === 'connecting') net.disconnect();
  const request = ++requestId;
  roomMap ??= MAPS[mapIndex];
  const previous = $('code')?.value || '';
  const cancel = () => {
    requestId++;
    net.disconnect();
    roomSetup(!!code, lan ? '' : code || previous, !!lan);
  };
  roomDialog(
    'connecting',
    code ? 'Joining room' : 'Creating room',
    null,
    `<div class="connection-state" role="status"><span id="connect-step">${lan ? 'Preparing local connection…' : net.peer ? (code ? 'Connecting to host…' : 'Reserving your room ID…') : 'Connecting to the room server…'}</span><button id="cancel-room">Cancel</button></div>`,
    cancel,
  );
  $('cancel-room').onclick = cancel;
  try {
    if (code) await net.join(code, name(), lan);
    else await net.create(name(), roomMap.id, teamSize, lan, roomMode, roomFfa);
  } catch (error) {
    if (screen === 'connecting' && request === requestId) {
      net.disconnect();
      roomSetup(!!code, lan ? '' : code || previous, !!lan);
      $('room-error').textContent = error.message;
      if (code && !lan) {
        $('code').classList.remove('valid');
        $('challenge-tip').textContent = 'Check the ID with the host or try again.';
        $('code').select();
      }
    }
  }
}
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied to clipboard');
    return;
  } catch {}
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
    document.body.append(area);
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    area.remove();
    if (ok) {
      toast('Copied to clipboard');
      return;
    }
  } catch {}
  window.prompt('Copy to share', text);
}
net.addEventListener('status', ({ detail }) => {
  if (screen === 'connecting' && $('connect-step')) $('connect-step').textContent = detail;
});
net.addEventListener('reply', ({ detail }) => {
  if (screen !== 'connecting') return;
  const cancel = $('cancel-room').onclick;
  roomDialog(
    'connecting',
    'Send reply code',
    null,
    `<div class="lan-pair-card lan-reply-card">
      <div class="pair-step">Direct LAN · Step 2 of 2 <span class="pair-meta">${detail.length} chars · valid 3 min</span></div>
      <p>Send this short reply code back to the host. Keep this screen open until you join the lobby.</p>
      <textarea readonly id="pair-text" rows="3" aria-label="Your reply"></textarea>
      <div class="pair-actions">${primary('copy-reply', 'Copy reply code')}${secondary('cancel-room', 'Cancel')}</div>
    </div>`,
    cancel,
  );
  $('pair-text').value = detail;
  $('copy-reply').onclick = () => copy(detail);
  $('cancel-room').onclick = cancel;
});
async function pairPlayer() {
  const socket = net.socket;
  const cancel = () => {
    socket.cancelOffer();
    lobby();
  };
  roomDialog(
    'pair',
    'Pair player',
    net.room,
    `<div class="lan-pair-grid">
      <div class="lan-pair-card">
        <div class="pair-step">Step 1 · Share invite <span class="pair-meta" id="pair-len"></span></div>
        <p>Send this short code to one friend. They paste it under Direct LAN and send back a reply code.</p>
        <textarea readonly id="pair-text" rows="3" aria-label="Invite" placeholder="Generating short code…"></textarea>
        ${secondary('copy-pair', 'Copy invite code')}
      </div>
      <div class="lan-pair-card">
        <div class="pair-step">Step 2 · Connect player</div>
        <div class="pair-answer-head"><label for="peer-answer">Their reply code</label><button type="button" id="paste-answer">Paste</button></div>
        <input id="peer-answer" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="2048" placeholder="Paste GL2-… reply">
        <p role="status" id="pair-status">Keep this screen open until your friend joins.</p>
        ${primary('accept-pair', 'Connect player')}
      </div>
    </div>`,
    cancel,
  );
  const out = $('pair-text'),
    lenEl = $('pair-len'),
    answerEl = $('peer-answer'),
    button = $('accept-pair'),
    status = $('pair-status'),
    share = $('copy-pair'),
    pasteBtn = $('paste-answer');
  share.disabled = button.disabled = true;
  share.onclick = () => copy(out.value);
  pasteBtn.onclick = async () => {
    try {
      const value = await navigator.clipboard.readText();
      if (!answerEl.isConnected) return;
      answerEl.value = value.trim();
      answerEl.focus();
    } catch {
      if (!status.isConnected) return;
      status.textContent = game.touch.enabled
        ? 'Long-press the reply box and tap Paste.'
        : 'Paste directly using Ctrl+V or ⌘V.';
      answerEl.focus();
    }
  };
  try {
    out.value = await socket.offer();
    if (lenEl) lenEl.textContent = `${out.value.length} chars · valid 3 min`;
    share.disabled = button.disabled = false;
  } catch (err) {
    status.textContent = err?.message || 'Pairing failed. Close and retry with LAN access enabled.';
    return;
  }
  button.onclick = async () => {
    button.disabled = true;
    try {
      await socket.answer(answerEl.value);
      status.textContent = 'Connecting to player…';
      setTimeout(() => {
        if (status.isConnected)
          status.textContent = 'Still waiting. Check the local network or close and try a new invite.';
      }, 12000);
    } catch (err) {
      button.disabled = false;
      status.textContent = err?.message || 'Check the reply code or start a new pairing.';
    }
  };
}
function lobby() {
  if (!net.room) return home();
  const r = net.room,
    isHost = r.hostId === net.id;
  const previous = screen === 'lobby' && document.activeElement.id;
  const refresh = screen === 'lobby';
  roomMap = MAPS.find((m) => m.id === r.map);
  roomMode = r.mode || 'elimination';
  roomFfa = !!r.ffa;
  const valid = r.ffa
    ? r.players.length >= 2
    : ['blue', 'red'].every((t) => r.players.some((p) => p.team === t));
  roomDialog('lobby', 'Private room', r, roomRoster(r, net.id));
  if (refresh) ui.mp.querySelector('section').style.animation = 'none';
  for (const row of all('[data-member]')) row.textContent = r.players[row.dataset.member].name;
  const side = $('switch-team');
  if (side) side.onclick = () => net.send('team', { team: side.dataset.team });
  $('room-ffa').onchange = (e) => net.changeFfa(e.target.value === 'ffa');
  $('room-map').onchange = (e) => net.changeMap(e.target.value);
  $('room-mode').onchange = (e) => net.changeMode(e.target.value);
  $('room-size').onchange = (e) => net.changeSize(Number(e.target.value), !!r.ffa);
  $('copy-id').onclick = () => copy(r.code);
  $('copy-link').hidden = platform.kind === 'y8' || (platform.kind === 'crazygames' && !platform.ready);
  $('copy-link').onclick = async () => {
    try {
      await copy(await platform.inviteLink(r.code));
    } catch {
      toast('Share the room ID instead.');
    }
  };
  if (net.socket.lan) {
    document.querySelector('.room-code small').textContent = 'Direct LAN';
    document.querySelector('.room-code strong').textContent = isHost ? 'HOST' : 'GUEST';
    $('copy-link').hidden = true;
    $('copy-id').hidden = !isHost || r.players.length >= r.maxPlayers;
    $('copy-id').textContent = 'Pair player';
    $('copy-id').onclick = pairPlayer;
  }
  $('leave').onclick = home;
  const relayTag =
    net.peer && !net.socket?.lan
      ? net.transport === 'relay'
        ? ' · Fast relay'
        : net.transport === 'p2p'
          ? ' · Direct P2P'
          : ''
      : '';
  $('room-status').textContent =
    (!valid
      ? r.ffa
        ? net.socket.lan
          ? 'Pair an opponent to start Free For All.'
          : 'Invite at least one opponent to start.'
        : r.players.length > 1
          ? 'Switch sides to fill both teams.'
          : net.socket.lan
            ? 'Pair an opponent to start.'
            : 'Invite an opponent to start.'
      : isHost
        ? r.ffa
          ? 'Ready to start Free For All.'
          : 'Both teams are ready.'
        : 'Waiting for the host to start.') + relayTag;
  if (isHost) {
    $('room-browse').onclick = () => browse('map', true);
    $('start-room').disabled = !valid;
    $('start-room').onclick = () => net.start();
  }
  if (previous) $(previous)?.focus({ preventScroll: true });
}
net.addEventListener('room', ({ detail: r }) => {
  if (!net.socket?.lan) platform.updateRoom(r);
  if (
    !r.started &&
    (['connecting', 'lobby'].includes(screen) || (screen === 'pair' && !net.socket?.offering))
  )
    lobby();
});
net.addEventListener('started', ({ detail: r }) => {
  if (!net.socket?.lan) platform.updateRoom(r);
  play(r);
});
net.addEventListener('error', (e) => {
  if (screen !== 'connecting') toast(e.detail);
});
net.addEventListener('disconnected', ({ detail: code }) => {
  const local = !!net.socket?.lan;
  if (!local) platform.updateRoom(null);
  home();
  net.disconnect();
  roomSetup(true, local ? '' : code, local);
  if (net.peer) {
    $('room-error').textContent = local
      ? 'The host disconnected. Ask for a new pairing invite.'
      : 'Host connection closed. Rejoin if the host is still online, or create a new room.';
    return;
  }
  $('challenge-tip').textContent = 'Connection lost. Try joining again while the room is still open.';
  $('join-room').querySelector('span').textContent = 'Rejoin room';
});

platform.addEventListener('status', profile);
platform.addEventListener('settings', soundLevel);
platform.addEventListener('auth', () => {
  if (initialized) restore();
});
platform.addEventListener('invite', (e) => {
  if (liveRooms && !platform.ads.pending && e.detail && e.detail !== net.room?.code) {
    home();
    connect(e.detail);
  }
});
$('sign-in').onclick = () => platform.login();

$('deploy').onclick = () => play();
if (net.peer) document.body.classList.add('peer-release');
if (liveRooms) $('multiplayer').onclick = multiplayer;
else {
  document.body.classList.add('solo-release');
  $('multiplayer').innerHTML =
    icon('timer') + '<span><strong>Challenges</strong><small>Daily + codes</small></span>' + icon('right');
  $('multiplayer').onclick = () => challengeMenu();
}
$('profile').onclick = editName;
$('mode-open').onclick = () => browse('mode');
$('map-open').onclick = () => browse('map');
$('quick-options').onclick = (e) => {
  const id = e.target.closest('button')?.dataset.option;
  if (id)
    openOption(id, () => {
      home();
      document.querySelector('#quick-options [data-option="' + id + '"]')?.focus();
    });
};
$('operators-button').onclick = () => {
  let dispose;
  dialog(
    'operators',
    'Operators',
    '3D preview',
    `<div id="operators">
      <div class="operator-frame"><span>Drag or use ← → to rotate</span></div>
      <div class="suit-controls">
        <button data-suit="blue" aria-pressed="true">Player</button>
        <button data-suit="red" aria-pressed="false">Bot</button>
        <button class="suit-zoom">Full body</button>
      </div>
    </div>`,
    () => {
      dispose?.();
      home();
      $('operators-button').focus();
    },
    true,
  );
  try {
    game.view ??= new ArenaView(sound);
    dispose = inspectOperators(game.view, $('operators'));
  } catch (error) {
    console.error(error);
    $('operators').textContent = '3D preview requires WebGL 2.';
  }
};
$('controls-button').onclick = () => controls();
$('sound').onclick = () => {
  if (platform.muted) return toast('Audio is muted by the platform.');
  if (data.settings.volume) {
    previousVolume = data.settings.volume;
    data.settings.volume = 0;
  } else data.settings.volume = previousVolume;
  soundLevel();
  persist();
};
$('fullscreen').onclick = () => requestFullscreen('home');
game.touch.onFullscreen = () => requestFullscreen('game');
watchFullscreen(syncFullscreen);
for (const b of all('[data-nav]')) b.onclick = () => ({ loadout: arsenal, stats, settings })[b.dataset.nav]();
document.addEventListener('click', (e) => {
  if (e.target.closest('button')) {
    sound.start();
    sound.click();
  }
});
document.addEventListener('keydown', (e) => {
  if (platform.ads.pending) {
    e.preventDefault();
    return;
  }
  if (screen === 'browse' && !$('browse').contains(e.target)) {
    $('browse').onkeydown?.(e);
    return;
  }
  if (e.key === 'Escape' && !e.defaultPrevented) {
    if (!ui.overlay.classList.contains('hidden')) {
      e.stopPropagation();
      e.preventDefault();
      if (screen === 'results') home();
      else $('close-modal').click();
    } else if (ui.mp && !ui.mp.hidden && mpCloseHandler) {
      e.stopPropagation();
      e.preventDefault();
      mpCloseHandler();
    }
  }
});
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  ui.menu.addEventListener('mousemove', (e) => {
    ui.menu.style.setProperty('--dx', (e.clientX / innerWidth - 0.5) * 7 + 'px');
    ui.menu.style.setProperty('--dy', (e.clientY / innerHeight - 0.5) * 5 + 'px');
  });
}
refreshSetup();
profile();
soundLevel();
async function init() {
  lockProfile(true);
  await platform.init();
  initialized = true;
  await restore();
  platform.loadingStop();
  const invite = platform.getInviteRoom();
  if (liveRooms && (invite || platform.instantMultiplayer) && screen === 'home') {
    if (net.peer && invite && !platform.sdk?.game?.inviteParams?.room)
      roomSetup(true, roomId(String(invite)));
    else connect(invite);
  }
}
init();
