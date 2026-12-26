import { WEAPON_IDS } from './config.js';

export const icons = {
  timer: '<circle cx="12" cy="14" r="8"/><path d="M9 2h6m-3 0v4m5.6 2.3 2-2M12 14l3.5-4"/>',
  skull:
    '<path d="M4 13V7l4-4h8l4 4v6l-3 3v3l-3 2h-4l-3-2v-3z"/><path fill="currentColor" stroke="none" d="m6 9 5 2v2H8l-2-2zm12 0-5 2v2h3l2-2z"/><path d="M10 18v2m4-2v2"/>',
  trophy: '<path d="M6 3h12v4c0 10-12 10-12 0zM6 5H2q0 7 6 7m10-7h4q0 7-6 7m-4 3v5m-5 1h10"/>',

  map: '<path d="m2 5 7-3 6 3 7-3v17l-7 3-6-3-7 3zM9 2v17m6-14v17"/>',
  levels: '<path d="M3 20v-5h3v5zm7 0V9h3v11zm7 0V3h3v17z" fill="currentColor"/>',
  layers: '<path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
  target:
    '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.3"/><path d="M12 1v6m0 10v6M1 12h6m10 0h6"/>',
  bolt: '<path d="M20 8a9 9 0 0 0-16-1L2 10m0-5v5h5M4 16a9 9 0 0 0 16 1l2-3m0 5v-5h-5"/><path fill="currentColor" stroke="none" d="M13 5 7 13h4l-1 6 7-9h-4z"/>',
  waves: '<path d="m2 7 10-5 10 5v4c0 6-7 9-10 11C9 20 2 17 2 11z"/><path d="m7 13 5-3 5 3m-10 3 5-3 5 3"/>',
  team: '<circle cx="8" cy="8" r="3.5"/><path d="M1 20v-2a7 6 0 0 1 14 0v2H1zm14-15a3.5 3.5 0 0 1 0 7m2 2a6 5 0 0 1 6 5v1h-5"/>',
  soundOff: '<path d="m4 9 4 0 5-4v14l-5-4H4zM17 10l5 5m-5 0 5-5"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M10 2h4l.5 2.5 2.5 1.2 2.3-1L22 9l-2 1.7v2.6l2 1.7-2.7 4.3-2.3-1-2.5 1.2L14 22h-4l-.5-2.5L7 18.3l-2.3 1L2 15l2-1.7v-2.6L2 9l2.7-4.3 2.3 1 2.5-1.2z"/>',
  chart: '<path d="M3 20v-7h4v7zM10 20V4h4v16zM17 20V9h4v11z"/>',
  keys: '<rect x="1" y="5" width="22" height="14" rx="2"/><path d="M5 9h.5m3 0h.5m3 0h.5m3 0h.5m3 0h.5M5 12h.5m3 0h.5m3 0h.5m3 0h.5m3 0h.5M8 15h8"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  double:
    '<path d="m5 4 8 8-8 8m8-16 8 8-8 8" stroke-width="3.4" stroke-linejoin="miter" stroke-linecap="butt"/>',
  star: '<path d="m2 4 10 6 10-6v5l-10 6L2 9zm0 8 10 6 10-6v4l-10 6-10-6z" fill="currentColor" stroke="none"/>',
  edit: '<path d="M4 15 16 3l5 5L9 20l-6 1zM13 6l5 5"/>',

  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  volume: '<path d="m4 9 4 0 5-4v14l-5-4H4zM17 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  exitFullscreen: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
};
export function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.target}</svg>`;
}
export function gunIcon(id) {
  const paths = {
    pistol: 'M15 17h57v12H46l-6 23H27l4-23H15z M61 20h14',
    rifle: 'M7 24h16l5-6h42v6h24v5H67l-2 9H49l-2 15H36l1-15H23L7 42z M42 19v-6h12v6',
    sniper: 'M4 28h23l6-7h35v6h29v4H67l-5 9H46l-4 12H31l1-13H14L4 47z M38 20v-8h24v6H38',
    marksman: 'M7 27h22l5-6h36v6h25v5H68l-4 8H47l-4 12H31l3-16H17L7 43z',
    knife: 'M22 48 62 8 83 6 78 25 39 58z M22 38l22 22',
    hands: 'M21 44V24c0-7 8-7 8 0V18c0-7 8-7 8 0v-3c0-7 8-7 8 0v4c0-7 8-7 8 0v15l5-5c6-5 13 2 8 8L49 56H28z',
    shotgun: 'M5 24h18l5-4h65v6H36v2h52v6H50v3H35l-4 14H20l3-15H5z M42 19v-4h15v4 M50 31h20v4H50z',
    railgun: 'M4 25h20l6-6h30v2h38v4H62v4h36v4H60l-4 7H38l-3 12H24l2-12H14L4 42z M38 19v-4h14v4 M34 27h16v6H34z',
  };
  return `<svg viewBox="0 0 104 66" class="gun-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"> <path d="${paths[id]}"/></svg>`;
}
export function createUI() {
  document.querySelector('#app').innerHTML = `
 <div id="viewport"></div>
 <div id="menu" class="menu">
   <div class="art"></div><div class="haze"></div>
   <nav>
    <button data-nav="loadout">${gunIcon('rifle')} Arsenal</button>
    <button data-nav="stats">${icon('chart')} Stats</button>
    <button id="sound" aria-label="Mute sound">${icon('volume')}</button>
    <button id="fullscreen" aria-label="Enter fullscreen" title="Fullscreen" aria-pressed="false">${icon('fullscreen')}</button>
    <button data-nav="settings" aria-label="Settings">${icon('gear')}</button>
   </nav>
   <main>
    <div class="lobby-tag"><i></i>ORBITAL COMBAT SIM <b>// LIVE</b></div>
    <h1 aria-label="Gridlash"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 64" fill="currentColor" aria-hidden="true">
      <g transform="translate(12 7) skewX(-12)" fill-rule="evenodd">
        <path fill="#d9ff2e" d="M0 0H23V22H0zM29 0H52V22H29zM0 28H23V50H0zM29 28H52V50H29z"/>
        <path d="M83 0h37v12H88l-4 4v18l4 4h18v-8H94V20h26v30H83L70 37V13z"/>
        <path transform="translate(127)" d="M0 0h38l10 10v14l-9 8 12 18H34L24 34H14v16H0zm14 12v11h17l3-3v-5l-3-3z"/>
        <path d="M183 0h14v50h-14zM205 0h36l13 13v24l-13 13h-36zm14 12v26h16l5-5V17l-5-5zM261 0h14v38h25l-5 12h-34z"/>
        <path d="M298 50l21-50h19l21 50h-15l-3-8h-25l-3 8zm22-19h17l-8.5-20z"/>
        <path d="M369 0h38v12h-30l-3 3v2l2 2h23l9 9v13l-9 9h-39V38h31l3-3v-2l-2-2h-23l-9-9V9zM415 0h14v19h19V0h14v50h-14V31h-19v19h-14z"/>
      </g></svg></h1>
    <button id="mode-open" class="destination"></button>
    <button id="map-open" class="destination"></button>
    <div id="quick-options"></div>
    <div class="play-actions">
    <button class="primary-button" id="deploy"><span>Play solo</span>${icon('double')}</button>
    <button id="multiplayer">${icon('team')}<span><strong>Multiplayer</strong><small>Teams &amp; Free For All</small></span>${icon('right')}</button>
    </div>
   </main>
   <footer>
     <button id="operators-button">${icon('team')} Operators</button><span class="footer-sep"></span>
     <button id="controls-button">${icon('keys')} Controls</button><span class="footer-sep"></span>
     <span id="platform-status">Local save</span><button id="sign-in" hidden>Sign in</button>
   </footer>
   <button id="profile" aria-label="Edit player profile">
    <span class="badge">${icon('star')}</span>
    <span class="profile-data"><strong id="profile-name">Operator</strong><small id="level">LEVEL 01</small><span class="xp"><i></i></span></span>${icon('edit')}
   </button>
 </div>
 <section id="browse" aria-label="Match setup" hidden></section>
 <section id="mp-screen" aria-label="Multiplayer" hidden></section>
 <div id="hud" class="hidden"><div class="visor-frame" aria-hidden="true"></div><div class="hud-top"><div class="minimap-wrap"><canvas id="minimap" width="180" height="180"></canvas><span id="hud-map">GRID / 01</span></div><div class="match-score"><div class="score-line"><span class="blue-score" id="blue-score">00</span><div><small id="hud-mode">ELIMINATION</small><span id="match-time">05:00</span></div><span class="red-score" id="red-score">00</span></div><div id="match-goal">FIRST TO 40</div><div id="chain" hidden><i></i></div></div><div class="hud-right"><div class="hud-telemetry"><span id="net-stat" hidden><i></i><b>-- MS</b></span><span id="fps">60 FPS</span></div><div id="killfeed"></div></div></div>
 <div id="crosshair"><i></i><i></i><i></i><i></i><b></b><span class="charge-bar"><i></i></span></div><div id="scope" class="hidden"><div class="scope-lines"></div><div class="scope-dot"></div></div><div id="hit-marker" aria-hidden="true"><svg viewBox="-32 -32 64 64" fill="none" stroke="currentColor">
 <g stroke="#05070b" stroke-width="5.2" stroke-linecap="square">
  <path d="M-8 -8l-8 -8M8 -8l8 -8M-8 8l-8 8M8 8l8 8"/>
  <path class="head-ring" stroke-width="4.2" d="M0 -14L14 0L0 14L-14 0Z"/>
  <path class="fatal" stroke-width="4.4" d="M-18 -25h-7v7M18 -25h7v7M-18 25h-7v-7M18 25h7v-7"/>
 </g>
 <path stroke-width="3" d="M-8 -8l-8 -8M8 -8l8 -8M-8 8l-8 8M8 8l8 8"/>
 <path class="head-ring" stroke-width="2" d="M0 -14L14 0L0 14L-14 0Z"/>
 <path class="fatal" stroke-width="2.2" d="M-18 -25h-7v7M18 -25h7v7M-18 25h-7v-7M18 25h7v-7"/>
 </svg></div><div id="dmg-popups" aria-hidden="true">${'<i></i>'.repeat(8)}</div><div id="enemy-bars" aria-hidden="true">${'<div class="eb"><span></span><b><i></i><em></em></b></div>'.repeat(8)}</div><div id="streak-banner" aria-hidden="true"><strong></strong><small></small></div><div id="medal-toast" aria-hidden="true"><strong></strong><small></small></div><div id="control-hud" hidden><span id="ctrl-label">SECTOR A</span><div id="ctrl-track"><i></i></div><small id="ctrl-state">NEUTRAL · 35S</small></div><pre id="perf-hud" hidden></pre><div id="damage-flash"></div><div id="kill-notice"><i>${icon('skull')}</i><div><strong id="kill-type"></strong><span id="kill-target"></span></div><b id="kill-streak"></b></div><div id="center-notice"><span id="center-title"></span><small id="center-sub"></small></div><div id="damage-angle"></div><pre id="scoreboard" hidden></pre>
 <section id="death-screen" hidden>
 <div class="death-message"><div class="death-emblem">${icon('skull')}</div><h2>Eliminated</h2><div>By <strong id="eliminator"></strong></div></div>
 <div class="respawn" id="respawn"><div>Respawning in <strong id="respawn-time"></strong></div><i><b id="respawn-progress"></b></i></div>
 <b class="final-death" id="final-death">Match over</b>
 </section>
 <div id="learn" hidden>${'<span><kbd></kbd><b></b></span>'.repeat(3)}</div><div id="buff"></div><div class="hud-bottom"><div class="vitals"><div class="health-label">${icon('shield')}<span>BLUE / OPERATOR</span></div><div class="health-value"><strong id="health">100</strong><span>HP</span><em id="shield-pill" hidden>+50</em></div><div class="shield-track" id="shield-track" hidden><span id="shield-bar"></span></div><div class="health-track"><span id="health-ghost"></span><span id="health-bar"></span></div><div class="vital-sub"><span id="kills-label">0 ELIMINATIONS</span><span id="deaths-label">0 DEATHS</span></div></div><div class="weapon-slots">${WEAPON_IDS.map((id, i) => `<div class="weapon-slot" data-weapon="${id}"><span>${i + 1}</span>${gunIcon(id)}</div>`).join('')}</div><div class="ammo-panel"><span id="weapon-type">AUTOMATIC RIFLE</span><strong id="weapon-name">AR-30</strong><div class="ammo"><b id="ammo">30</b><span>/</span><span id="reserve">180</span></div><div id="reload-indicator"><span class="key">R</span> RELOAD</div><div class="ability-dock"><div id="dash-hud" class="ready"><kbd id="dash-key">E</kbd><span class="pips"><i></i><i></i></span></div><div id="frag-hud" class="ready"><kbd id="frag-key">G</kbd><span>FRAG</span><i><b></b></i></div><div id="sonar-hud" class="ready"><kbd id="sonar-key">T</kbd><span>SCAN</span><i><b></b></i></div></div></div></div><div class="bottom-help"><span>SHIFT SPRINT</span><span>SPACE JUMP</span><span>C CROUCH</span><span>Q QUICK SWITCH</span><span>ESC MENU</span></div><div id="reload-progress"><span></span></div></div>
 <div id="loading-screen" class="loading-screen hidden" role="status" aria-live="polite" aria-label="Loading match">
  <div class="load-backdrop" id="load-backdrop"></div>
  <div class="load-grid" aria-hidden="true"></div>
  <div class="load-shell">
   <div class="load-head">
    <div class="load-eyebrow"><i></i>ORBITAL DEPLOYMENT // PRELOADING</div>
    <div class="load-badges"><span id="load-mode">ELIMINATION</span><span id="load-quality">PERFORMANCE</span></div>
   </div>
   <div class="load-hero">
    <small id="load-sector">SECTOR 01</small>
    <h2 id="load-map">GRID</h2>
    <p id="load-tip"></p>
   </div>
   <div class="load-dock">
    <div class="load-chips" id="load-chips">
     <span data-stage="arena">ARENA</span>
     <span data-stage="physics">PHYSICS</span>
     <span data-stage="arsenal">ARSENAL</span>
     <span data-stage="units">UNITS</span>
     <span data-stage="shaders">SHADERS</span>
    </div>
    <div class="load-meta"><span id="load-stage">INITIALIZING SYSTEMS…</span><strong id="load-pct">0%</strong></div>
    <div class="load-bar"><i id="load-fill"></i></div>
   </div>
  </div>
 </div>
 <div id="overlay" class="overlay hidden"></div><div id="toast" role="status"></div>`;
  return {
    menu: document.querySelector('#menu'),
    hud: document.querySelector('#hud'),
    mp: document.querySelector('#mp-screen'),
    loading: document.querySelector('#loading-screen'),
    overlay: document.querySelector('#overlay'),
  };
}
export function toast(message) {
  const el = document.querySelector('#toast');
  el.textContent = message;
  el.classList.add('visible');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove('visible'), 4000);
}
export function modal(title, eyebrow, content, wide = false) {
  const el = document.querySelector('#overlay');
  el.innerHTML = `<section class="modal ${wide ? 'wide' : ''}"><button class="close-button" id="close-modal" aria-label="Close">${icon('close')}</button><div class="eyebrow">${eyebrow}</div><h2>${title}</h2>${content}</section>`;
  el.classList.remove('hidden');
  return el;
}
export function closeModal() {
  const el = document.querySelector('#overlay');
  el.classList.add('hidden');
  el.replaceChildren();
}
