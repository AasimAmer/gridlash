import { icon } from './ui.js';
import { MAPS } from './maps.js';
import { MP_MODES, mpModeById, mpGoal } from './config.js';
import { layout } from './selection.js';

// Extract only the ID. Never navigate to a URL supplied in the code field.
export function roomId(text) {
  const input = String(text || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const invite = input.match(
    /(?:[?&#](?:room|roomId|roomName)=|\broom(?: id| code)?\s*[:#]?\s+)([a-f0-9]{6})(?=$|[\s&#.,!])/i,
  );
  const id = invite?.[1] ?? input.replace(/^([a-f0-9]{3})[\s-]+([a-f0-9]{3})$/i, '$1$2');
  return /^[a-f0-9]{6}$/i.test(id) ? id.toUpperCase() : '';
}

function modeBadge(m, ffa) {
  const goal = mpGoal(m.id, ffa);
  if (m.id === 'circuit') return `${goal} STAGES`;
  if (m.id === 'control') return `${goal} PTS`;
  if (m.id === 'overdrive') return `${m.seconds}S CHAIN`;
  if (m.id === 'survival') return `${goal} ROUNDS`;
  return `${goal} KILLS`;
}

export function mpBriefHtml(map, modeId, ffa, showLayout = false) {
  const m = mpModeById(modeId);
  const goal = mpGoal(m.id, ffa);
  const goalLabel =
    m.id === 'overdrive'
      ? `${m.seconds}s · Highest`
      : m.id === 'circuit'
        ? `${goal} stages`
        : m.id === 'survival'
          ? `First to ${goal}`
          : m.id === 'control'
            ? `${goal} pts`
            : `${goal} kills`;
  return `
    <div class="mp-brief-head">
      <div class="mp-brief-title">
        <span class="mp-tag ${ffa ? 'ffa' : 'teams'}">${icon(ffa ? 'target' : 'team')}${ffa ? 'Free For All' : 'Team Match'}</span>
        <h4>${m.name}</h4>
      </div>
      <button type="button" id="mp-layout-toggle" aria-pressed="${showLayout}">${icon('layers')}<span>${showLayout ? 'Hide plan' : 'Floor plan'}</span></button>
    </div>
    <p class="mp-brief-desc">${ffa ? m.ffaDescription : m.description}</p>
    <div class="mp-brief-specs">
      <div><small>Format</small><strong>${ffa ? 'No teams' : 'Blue vs Red'}</strong></div>
      <div><small>Win goal</small><strong>${goalLabel}</strong></div>
      <div><small>Arena</small><strong>${map.type} · ${map.size}</strong></div>
    </div>
    <div class="mp-brief-diagram" ${showLayout ? '' : 'hidden'}>${showLayout ? layout(map.id, m.id, true) : ''}</div>
    <div class="mp-net-strip" aria-label="Network quality">
      <span><i></i>30 Hz Tick</span>
      <span><i></i>Lag Comp</span>
      <span><i></i>Dual Channel</span>
    </div>`;
}

export function roomEntry(map, size, modeId = 'elimination', ffa = false, showLayout = false) {
  const activeMode = mpModeById(modeId).id;
  return `<div class="duel-entry">
    <div class="entry-side host-console">
      <div class="side-head"><h3>${icon('team')} Host a match</h3><span class="side-sub">Configure arena &amp; rules</span></div>
      <fieldset class="format-fieldset"><legend>Match format</legend>
        <div class="format-picks">
          <label><input type="radio" name="mp-format" value="teams" ${!ffa ? 'checked' : ''}><span>${icon('team')}<div><b>Team Match</b><small>Squad vs Squad</small></div></span></label>
          <label class="ffa-opt"><input type="radio" name="mp-format" value="ffa" ${ffa ? 'checked' : ''}><span>${icon('target')}<div><b>Free For All</b><small>No Teams · Solo</small></div></span></label>
        </div>
      </fieldset>
      <fieldset><legend>Game mode</legend>
        <div class="mode-picks">${MP_MODES.map((m) => `<label><input type="radio" name="mp-mode" value="${m.id}" ${m.id === activeMode ? 'checked' : ''}><span>${icon(m.icon)}<b>${m.short}</b><small data-mode-badge="${m.id}">${modeBadge(m, ffa)}</small></span></label>`).join('')}</div>
      </fieldset>
      <div class="arena-block">
        <button type="button" id="setup-map" data-arena="${map.id}">
          <span><small>Arena · ${map.type}</small>${map.id}</span><b>Change ${icon('right')}</b>
        </button>
        <div class="arena-strip" aria-label="Quick arena select">
          ${MAPS.map((m) => `<button type="button" data-quick-map="${m.id}" data-arena="${m.id}" aria-pressed="${m.id === map.id}"><span>${m.id}</span></button>`).join('')}
        </div>
      </div>
      <fieldset><legend id="size-legend">${ffa ? 'Max players' : 'Max players per team'}</legend>
        <div class="size-picks">${[1, 2, 3, 4].map((n) => `<label><input type="radio" name="size" value="${n}" ${n === size ? 'checked' : ''}><span>${ffa ? `${n * 2}P` : `${n}v${n}`}</span></label>`).join('')}</div>
      </fieldset>
      <button class="primary-button" id="create-room">Create room ${icon('arrow')}</button>
    </div>
    <div class="entry-side intel-column">
      <div class="mp-brief" id="mp-brief" data-format="${ffa ? 'ffa' : 'teams'}">
        ${mpBriefHtml(map, activeMode, ffa, showLayout)}
      </div>
      <form id="join-form" novalidate>
        <div class="side-head"><h3>${icon('arrow')} Join a match</h3><span class="side-sub">Room ID or invite</span></div>
        <div class="code-label"><label for="code">Room ID or invite link</label><button type="button" id="paste-code">Paste</button></div>
        <input id="code" type="text" autocomplete="off" maxlength="2048" autocapitalize="characters" spellcheck="false" placeholder="– – – – – –" aria-describedby="challenge-tip room-error">
        <p id="challenge-tip" aria-live="polite"></p>
        <button class="primary-button" id="join-room"><span>Join room</span>${icon('arrow')}</button>
        <p class="room-error" id="room-error" role="alert"></p>
      </form>
    </div>
  </div>`;
}

export function roomRoster(room, id) {
  const host = room.hostId === id;
  const ffa = !!room.ffa;
  const limit = room.maxPlayers / 2;
  const activeMode = mpModeById(room.mode).id;
  const rosterHtml = ffa
    ? `<div class="ffa-roster">
        <div class="ffa-head">
          <h3>${icon('target')} Free For All <small>No teams · Every operator is hostile</small></h3>
          <span class="ffa-count">${room.players.length} / ${room.maxPlayers} Operators</span>
        </div>
        <div class="ffa-grid">${Array.from({ length: room.maxPlayers }, (_, index) => {
          const p = room.players[index];
          if (!p) return `<div class="player-row empty"><span>${String(index + 1).padStart(2, '0')}</span> Open slot</div>`;
          return `<div class="player-row ffa-slot ${p.id === id ? 'self' : ''}"><em class="slot-no">${String(index + 1).padStart(2, '0')}</em>${icon(p.id === room.hostId ? 'star' : 'target')}<b data-member="${index}"></b>${p.id === id ? '<small>You</small>' : ''}${p.id === room.hostId ? '<small>Host</small>' : ''}</div>`;
        }).join('')}</div>
      </div>`
    : `<div class="team-lists">${['blue', 'red']
        .map((team) => {
          const members = room.players.filter((p) => p.team === team);
          const current = members.some((p) => p.id === id);
          const join = !current && members.length < limit;
          const slots = Array.from({ length: limit }, (_, index) => {
            const p = members[index];
            if (!p) return '<div class="player-row empty"><span>+</span> Open slot</div>';
            return `<div class="player-row ${p.id === id ? 'self' : ''}">${icon(p.id === room.hostId ? 'star' : 'shield')}<b data-member="${room.players.indexOf(p)}"></b>${p.id === id ? '<small>You</small>' : ''}${p.id === room.hostId ? '<small>Host</small>' : ''}</div>`;
          }).join('');
          return `<div class="team-list ${team}">
          <h3>${team} <small>${members.length} / ${limit}</small>${join ? `<button id="switch-team" data-team="${team}">Join ${team}</button>` : ''}</h3>
          ${slots}
        </div>`;
        })
        .join('')}</div>`;
  const sizeOptions = [1, 2, 3, 4]
    .map((n) => {
      const cap = n * 2;
      const disabled = cap < room.players.length ? 'disabled' : '';
      const selected = room.maxPlayers === cap ? 'selected' : '';
      return `<option value="${n}" ${selected} ${disabled}>${ffa ? `${cap} Players` : `${n}v${n}`}</option>`;
    })
    .join('');
  const activeModeObj = mpModeById(activeMode);
  const activeMapObj = MAPS.find((m) => m.id === room.map) || MAPS[0];
  return `
    <div class="room-top">
      <div class="room-code"><div><small>Room ID</small><strong>${room.code}</strong></div>
        <button id="copy-id">Copy ID</button><button id="copy-link">Copy invite link</button>
      </div>
      <div class="format-pick" data-format="${ffa ? 'ffa' : 'teams'}">
        <label><small>Format</small><select id="room-ffa" ${host ? '' : 'disabled'}>
          <option value="teams" ${!ffa ? 'selected' : ''}>Teams</option>
          <option value="ffa" ${ffa ? 'selected' : ''}>Free For All</option>
        </select></label>
      </div>
      <div class="mode-pick" data-mode="${activeMode}">
        <label><small>Mode</small><select id="room-mode" ${host ? '' : 'disabled'}>${MP_MODES.map((m) => `<option value="${m.id}" ${m.id === activeMode ? 'selected' : ''}>${m.name}</option>`).join('')}</select></label>
      </div>
      <div class="arena-pick" data-arena="${room.map}">
        <label><small>Arena</small><select id="room-map" ${host ? '' : 'disabled'}>${MAPS.map((m) => `<option value="${m.id}" ${m.id === room.map ? 'selected' : ''}>${m.name}</option>`).join('')}</select></label>
        ${host ? `<button id="room-browse">Browse ${icon('right')}</button>` : ''}
      </div>
      <div class="size-pick">
        <label><small>Cap</small><select id="room-size" ${host ? '' : 'disabled'}>${sizeOptions}</select></label>
      </div>
    </div>
    ${rosterHtml}
    <div class="room-intel" data-arena="${room.map}">
      <div class="room-intel-copy">
        <span class="mp-tag ${ffa ? 'ffa' : 'teams'}">${icon(ffa ? 'target' : 'team')}${ffa ? 'Free For All' : 'Team Match'}</span>
        <strong>${activeMapObj.name} · ${activeModeObj.name}</strong>
        <p>${ffa ? activeModeObj.ffaDescription : activeModeObj.description}</p>
      </div>
      <div class="room-intel-plan">${layout(room.map, activeMode, true)}</div>
    </div>
    <div class="room-bottom"><button id="leave">${icon('left')} Leave room</button>
    <p role="status" id="room-status"></p>
    ${host ? `<button class="primary-button" id="start-room">Start match ${icon('double')}</button>` : ''}</div>`;
}

export function roomCaption(room, fallbackMode = 'elimination', fallbackFfa = false) {
  const ffa = room ? !!room.ffa : !!fallbackFfa;
  const m = mpModeById(room?.mode || fallbackMode);
  const match = room
    ? `${room.players.length} / ${room.maxPlayers} players`
    : ffa
      ? '2 – 8 players'
      : '1v1 – 4v4';
  const goalVal = room?.scoreLimit ?? mpGoal(m.id, ffa);
  const goal =
    m.id === 'overdrive'
      ? `${m.seconds}s · Highest score`
      : m.id === 'survival'
        ? ffa
          ? `Last standing · First to ${goalVal}`
          : `1 life · First to ${goalVal}`
        : m.id === 'circuit'
          ? `${goalVal} weapon stages`
          : `First to ${goalVal}`;
  return `${ffa ? 'FREE FOR ALL · ' : ''}${m.name} &nbsp; / &nbsp; ${match} &nbsp; / &nbsp; ${goal}`;
}
