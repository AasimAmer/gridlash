import { COLORS } from './stations.js';
import { liveRooms, MODES, WEAPONS, CIRCUIT } from './config.js';
import { MAPS, getMapPhysics, openingBots } from './maps.js';
import { icon } from './ui.js';

const info = {
  elimination: {
    label: 'Solo • Score race',
    story:
      'Face four red bots on your own. Each side scores one point per elimination. Respawn and race to 40.',
    facts: [
      ['Opponents', '4 bots'],
      ['Score limit', '40 kills'],
      ['Arsenal', 'Open'],
    ],
  },
  circuit: {
    label: 'Solo • Weapon rotation',
    story: 'Every kill advances your weapon. Complete three rotations before the three bots score 18 kills.',
    facts: [
      ['Opponents', '3 bots'],
      ['Score limit', '18 kills'],
      ['Rotation', '6 weapons'],
    ],
  },
  survival: {
    label: 'Solo • Wave defense',
    story: 'Clear eight waves without dying. Each wave adds one bot and restores your health and ammo.',
    facts: [
      ['Waves', '8'],
      ['Opponents', '2 – 9 bots'],
      ['Lives', '1 life'],
    ],
  },
  overdrive: {
    label: 'Solo • Time attack',
    story:
      'Chain kills within 7 seconds. At 4× you get a speed boost. Score double in the last 15 seconds, then send a friend your challenge code.',
    facts: [
      ['Time limit', '90 seconds'],
      ['Target', '1,500 pts'],
      ['Per kill', '100 pts'],
    ],
  },
  control: {
    label: 'Solo • Objective control',
    story:
      'Capture and defend rotating tactical sectors against hostile squads. Hold uncontested control to reach 100 points first.',
    facts: [
      ['Opponents', '4 bots'],
      ['Score limit', '100 pts'],
      ['Sectors', '5 zones'],
    ],
  },
  versus: {
    label: 'Online • Private room',
    story:
      'Host a match and share the six-character room ID, or join a friend. First team to 40 eliminations wins.',
    facts: [
      ['Players', '2 – 8'],
      ['Teams', '1v1 – 4v4'],
      ['Score limit', '40 kills'],
    ],
  },
};
const two = (n) => String(n).padStart(2, '0');
const currentMode = (id) => MODES.find((m) => m.id === id);

export function destination(label, entry, caption, list) {
  return `<span class="destination-label">${label}<i></i><b>${two(list.indexOf(entry) + 1)} <em>/ ${two(list.length)}</em></b></span>
    <span class="banner" data-art="${entry.id}"><img alt="" src="./${entry.id}.jpg">
    <span class="banner-copy"><strong>${entry.icon ? entry.name : entry.id}</strong><small>${caption}</small></span>
    ${icon('right')}</span>`;
}
export function options(mode, data) {
  const loadout = data.loadout || 'rifle';
  if (mode === 'versus')
    return `<button data-option="room">${icon('team')}<span><small>Multiplayer</small>Join with room ID</span>${icon('right')}</button>`;
  return `<button data-option="difficulty">${icon('levels')}<span><small>Bot difficulty</small>${data.settings.difficulty}</span>${icon('right')}</button>
    ${
      mode === 'circuit'
        ? `<button data-option="rotation">${icon('bolt')}<span><small>Gun circuit</small>View rotation</span>${icon('right')}</button>`
        : `<button data-option="arsenal"><img alt="" src="./${loadout}.webp"><span><small>Loadout</small>${WEAPONS[loadout].name}</span>${icon('right')}</button>`
    }`;
}
export function rotation() {
  return `<div class="rotation">${CIRCUIT.map((id, i) => `<div><small>${two(i + 1)}</small><img src="./${id}.webp" alt=""><strong>${WEAPONS[id].name}</strong></div>`).join('')}</div>`;
}

// Cache the overhead diagrams, generated from the same bounds used by movement and rooms.
const diagrams = new Map();
export function layout(id, mode, online = false) {
  const key = id + mode + (online ? ':mp' : '');
  if (diagrams.has(key)) return diagrams.get(key);
  const teams = online || mode === 'versus';
  const { bounds: b, depth, stations, colliders, spawns, botSpawns } = getMapPhysics(id);
  const blocks = colliders
    .map(({ min, max, slope, deck }) => {
      if (min[1] > 5) return '';
      const w = max[0] - min[0],
        d = max[2] - min[2];
      const rect = `<rect x="${min[0]}" y="${min[2]}" width="${w}" height="${d}"`;
      if (slope) {
        const angle = (slope.axis === 'x' ? 90 : 180) + (slope.grade > 0 ? 0 : 180);
        return `${rect} fill="#1f6f8a" opacity=".82"/><path transform="translate(${min[0] + w / 2} ${min[2] + d / 2}) rotate(${angle})" d="M-1 1.2L0 .5L1 1.2M-1 -.4L0 -1.1L1 -.4" fill="none" stroke="#d9ff2e" stroke-width=".42"/>`;
      }
      if (deck)
        return `${rect} fill="#36e8ff" fill-opacity="${min[1] > 0 ? 0.16 : 0.34}" stroke="#36e8ff" stroke-width=".2" ${min[1] > 0 ? 'stroke-dasharray=".6 .3"' : ''}/>`;
      return `${rect} fill="${max[1] < 1.6 ? '#2a3648' : min[1] > 1 ? '#3b5873' : '#73859f'}"/>`;
    })
    .join('');
  const markers = (points, color) =>
    points
      .slice(0, 4)
      .map(
        ([x, y, z]) =>
          `<circle cx="${x}" cy="${z}" r="0.98" fill="${color}" stroke="#f2f6fc" stroke-width="0.28"/>${y > 0 ? `<path d="M${x - 1} ${z - 1.4}l1 -.7 1 .7" stroke="#f2f6fc" stroke-width=".34" fill="none"/>` : ''}`,
      )
      .join('');
  const svg = `<svg viewBox="${-b} ${-depth} ${b * 2} ${depth * 2}" role="img" aria-label="${id} floor plan with opening positions">
    <defs><pattern id="squares" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M4 0H0V4" fill="none" stroke="#36e8ff" stroke-opacity=".16" stroke-width=".12"/></pattern></defs>
    <rect x="${-b}" y="${-depth}" width="100%" height="100%" fill="#060a12"/><rect x="${-b}" y="${-depth}" width="100%" height="100%" fill="url(#squares)"/>
    ${blocks}${stations.map((s) => `<path transform="translate(${s.x} ${s.z})" fill="none" stroke-width=".58" stroke="${COLORS[s.kind]}" d="${s.kind === 'health' ? 'M-1 0H1M0 -1V1' : s.kind === 'pad' ? 'M-1 0L0 -1L1 0M-1 1L0 0L1 1' : 'M.4 -1L-.5 0H.5L-.4 1'}"/>`).join('')}${markers(teams ? spawns : [spawns[0]], '#36e8ff')}${markers(teams ? botSpawns : openingBots(id, mode), '#ff2e54')}</svg>
    <div><span>${teams ? 'Blue spawns' : 'Your start'}</span><span>${teams ? 'Red spawns' : 'Bot starts'}</span></div>`;
  diagrams.set(key, svg);
  return svg;
}
const facts = (entries) =>
  `<dl>${entries.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

// Selections are live throughout the two tabs. A room host previews locally until Apply.
export function openSelection(root, { tab, mode, map, data, room, privateSetup, onBack, onPlay, onOption }) {
  let showLayout = false,
    ground = false;
  const mapOnly = room || privateSetup;
  const $ = (sel) => root.querySelector(sel);
  root.hidden = false;
  root.inert = false;
  root.innerHTML = `
    <div class="scenery"></div>
    <header>
      <button id="back-lobby">${icon('left')}${mapOnly ? 'Room' : 'Lobby'}</button>
      <nav aria-label="Setup"><button id="tab-mode" ${mapOnly ? 'hidden' : ''}>${icon('target')}Game modes</button>
      <button id="tab-map">${icon('map')}Maps</button></nav>
      <span class="esc-hint"><kbd>←</kbd><kbd>→</kbd> Browse <kbd>Esc</kbd> Back</span>
    </header>
    <div class="feature">
      <div class="brief" aria-live="polite"></div>

      <div class="diagram" hidden></div>
    </div>
    <div class="selection-gallery">
      <div class="rail"><strong></strong><span></span>
      <button id="angle-toggle" aria-pressed="false"></button>
      <button id="layout-toggle" aria-pressed="false"></button>
      <button id="prev-choice" aria-label="Previous choice">${icon('left')}</button>
      <button id="next-choice" aria-label="Next choice">${icon('right')}</button></div>
      <div class="tiles"></div>
    </div>
    <div class="launch">
      <div class="browse-options" ${mapOnly ? 'hidden' : ''}></div>
      <button id="other-tab"></button>
      <button id="launch" class="primary-button"></button>
    </div>`;
  const list = () => (tab === 'mode' ? (liveRooms ? MODES : MODES.filter((m) => m.id !== 'versus')) : MAPS);
  const selected = () => (tab === 'mode' ? currentMode(mode) : map);
  const tile = () => $('.tiles [aria-pressed=true]');
  const refreshOptions = () => {
    if (!mapOnly) $('.browse-options').innerHTML = options(mode, data);
  };
  function scenery() {
    const item = selected();
    const suffix = tab === 'map' && ground ? '-ground' : '';
    $('.scenery').innerHTML = `<img alt="" src="./${item.id}${suffix}.jpg" data-art="${item.id}">`;
    $('#angle-toggle').hidden = tab !== 'map';
    $('#angle-toggle').setAttribute('aria-pressed', ground);
    $('#angle-toggle').innerHTML = icon('target') + (ground ? 'Overview' : 'Ground view');
  }
  function diagram() {
    const visible = tab === 'map' && showLayout;
    $('.diagram').hidden = !visible;
    $('#layout-toggle').hidden = tab !== 'map';
    $('#layout-toggle').setAttribute('aria-pressed', visible);
    $('#layout-toggle').innerHTML = icon('layers') + (visible ? 'Hide layout' : 'View layout');
    $('.diagram').innerHTML = visible ? layout(map.id, mode) : '';
  }
  function choose(index, focus = false) {
    const entries = list();
    const item = entries[(index + entries.length) % entries.length];
    const isMode = tab === 'mode';
    if (isMode) mode = item.id;
    else map = item;
    for (const b of root.querySelectorAll('.tiles button')) {
      b.setAttribute('aria-pressed', b.dataset[tab] === item.id);
    }
    const details = info[item.id];

    scenery();
    $('.brief').innerHTML =
      `<div class="category">${icon(item.icon || 'map')}${details?.label || 'Arena • ' + item.type}</div>
      <h2>${isMode ? item.name : item.id}</h2><p>${details?.story || map.description}</p>
      ${facts(
        details?.facts || [
          ['Size', map.size],
          ['Landmark', map.subtitle],
        ],
      )}`;
    $('.rail strong').textContent = isMode ? 'Select game mode' : 'Select map';
    $('#other-tab').innerHTML = mapOnly
      ? 'Cancel'
      : `${icon(isMode ? 'map' : currentMode(mode).icon)}<span><small>${isMode ? 'Choose map' : 'Game mode'}</small>${isMode ? map.id : currentMode(mode).name}</span>${icon('right')}`;
    $('#launch').innerHTML =
      (mapOnly ? 'Apply map' : mode === 'versus' ? 'Room setup' : 'Play') + icon('double');
    refreshOptions();
    diagram();
    if (focus) tile().focus({ preventScroll: true });
  }
  function switchTab(next) {
    tab = next;
    root.dataset.tab = tab;
    for (const id of ['mode', 'map']) $('#tab-' + id).setAttribute('aria-pressed', id === tab);
    $('.tiles').innerHTML = list()
      .map(
        (item, i) => `<button data-${tab}="${item.id}">
      <img alt="" data-art="${item.id}" src="./${item.id}.jpg">
      <span class="tick">${icon('check')}</span>
      <span class="tile-copy">${icon(item.icon || 'map')}<strong>${item.icon ? item.name : item.id}</strong></span>
      <span class="tile-no">${two(i + 1)}</span>
    </button>`,
      )
      .join('');
    choose(list().indexOf(selected()), true);
  }
  const step = (d) => choose(list().indexOf(selected()) + d, true);
  const back = () => onBack(mode, map);
  $('#back-lobby').onclick = back;
  $('#tab-mode').onclick = () => switchTab('mode');
  $('#tab-map').onclick = () => switchTab('map');
  $('#other-tab').classList.toggle('cancel', mapOnly);
  $('#other-tab').onclick = () => (mapOnly ? back() : switchTab(tab === 'mode' ? 'map' : 'mode'));
  $('#angle-toggle').onclick = () => {
    ground = !ground;
    showLayout = false;
    diagram();
    scenery();
  };
  $('#layout-toggle').onclick = () => {
    showLayout = !showLayout;
    diagram();
  };
  $('#prev-choice').onclick = () => step(-1);
  $('#next-choice').onclick = () => step(1);
  $('.tiles').onclick = (e) => {
    const b = e.target.closest('button');
    if (b) choose([...b.parentElement.children].indexOf(b), true);
  };
  $('#launch').onclick = () => onPlay(mode, map);
  $('.browse-options').onclick = (e) => {
    const id = e.target.closest('button')?.dataset.option;
    if (id === 'room') return onPlay(mode, map, true);
    if (id)
      onOption(id, () => {
        refreshOptions();
        $('[data-option="' + id + '"]').focus();
      });
  };
  root.onkeydown = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter' && e.repeat) {
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (tab === 'map' && showLayout) {
        $('#layout-toggle').click();
        tile().focus();
      } else back();
    } else if (['ArrowRight', 'ArrowLeft'].includes(e.key)) {
      e.preventDefault();
      step(e.key === 'ArrowRight' ? 1 : -1);
    } else if (e.key === 'Enter' && e.target === tile()) {
      e.preventDefault();
      (tab === 'mode' ? $('#other-tab') : $('#launch')).click();
    }
  };
  switchTab(tab);
}
