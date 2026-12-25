import { WEAPONS, WEAPON_IDS } from './config.js';

// The simulation consumes stable actions. Physical inputs are translated at
// the event boundary, including aliases held together on the same action.
export const groups = {
  Movement: [
    ['KeyW', 'Forward', 'KeyW'],
    ['KeyS', 'Backward', 'KeyS'],
    ['KeyA', 'Left', 'KeyA'],
    ['KeyD', 'Right', 'KeyD'],
    ['ShiftLeft', 'Sprint', 'ShiftLeft', 'ShiftRight'],
    ['Space', 'Jump', 'Space'],
    ['KeyC', 'Crouch / slide', 'KeyC', 'ControlLeft', 'ControlRight'],
    ['Slide', 'Slide shortcut', 'KeyX'],
    ['Dash', 'Exo dash', 'KeyE'],
  ],
  Combat: [
    ['Fire', 'Fire / strike', 'Mouse0'],
    ['Aim', 'Aim / scope', 'Mouse2'],
    ['KeyR', 'Reload', 'KeyR'],
    ['KeyQ', 'Quick swap', 'KeyQ'],
    ['Grenade', 'Plasma frag', 'KeyG'],
    ['Sonar', 'Recon sonar', 'KeyT'],
    ['Inspect', 'Inspect weapon', 'KeyF'],
    ['Prev', 'Previous weapon', 'WheelUp'],
    ['Next', 'Next weapon', 'WheelDown'],
    ...WEAPON_IDS.map((id, i) => [
      'Digit' + (i + 1),
      WEAPONS[id].name,
      'Digit' + (i + 1),
      ...(id === 'knife' ? ['KeyV'] : []),
    ]),
  ],
  View: [
    ['Left', 'Look left', 'ArrowLeft'],
    ['Right', 'Look right', 'ArrowRight'],
    ['Up', 'Look up', 'ArrowUp'],
    ['Down', 'Look down', 'ArrowDown'],
    ['Tab', 'Scoreboard', 'Tab'],
    ['KeyP', 'Match menu', 'KeyP'],
  ],
};
const actions = Object.values(groups).flat();
export const defaults = Object.fromEntries(actions.map(([action, , ...keys]) => [action, keys]));
const label = {
  Mouse0: 'LMB',
  Mouse1: 'MMB',
  Mouse2: 'RMB',
  Mouse3: 'M4',
  Mouse4: 'M5',
  WheelUp: 'Wheel ↑',
  WheelDown: 'Wheel ↓',
  ShiftLeft: 'Shift',
  ShiftRight: 'R Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'R Ctrl',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Space: 'Space',
  Backquote: '`',
  BracketLeft: '[',
  BracketRight: ']',
  Slash: '/',
  Comma: ',',
  Period: '.',
  Semicolon: ';',
  Minus: '-',
  Equal: '=',
  Quote: "'",
  Backslash: '\\',
};
export const keyName = (code) => label[code] || code?.replace(/^(Key|Digit)/, '') || '—';
export const hint = (bindings, id) => keyName((bindings || defaults)[id]?.[0]).toUpperCase();
export const wheelCode = (e) => (e.deltaY < 0 ? 'WheelUp' : 'WheelDown');
const supports = (action, code) =>
  typeof code === 'string' &&
  /^(Key[A-Z]|Digit[0-9]|Mouse[0-4]|WheelUp|WheelDown|Arrow(Up|Down|Left|Right)|Shift(Left|Right)|Control(Left|Right)|Space|Tab|Backspace|Enter|CapsLock|Numpad\w+|F[1-9]|F1[0-2]|BracketLeft|BracketRight|Backquote|Backslash|Slash|Comma|Period|Semicolon|Minus|Equal|Quote|Home|End|Insert|PageUp|PageDown)$/.test(
    code,
  ) &&
  (!code.startsWith('Wheel') ||
    ['Prev', 'Next', 'KeyR', 'KeyQ', 'Space', 'KeyP'].includes(action) ||
    action.startsWith('Digit'));

const BACKFILL = new Set(['Inspect', 'Grenade', 'Dash', 'Sonar', 'Digit7', 'Digit8']);
export function bindingsFrom(value) {
  if (!value || typeof value !== 'object') return structuredClone(defaults);
  const seen = new Set();
  const out = {};
  for (const [id] of actions) {
    const keys = value[id] ?? (BACKFILL.has(id) ? defaults[id] : null);
    if (!Array.isArray(keys) || !keys.length || keys.length > 3) return structuredClone(defaults);
    for (const code of keys) {
      if (!supports(id, code) || seen.has(code)) return structuredClone(defaults);
      seen.add(code);
    }
    out[id] = [...keys];
  }
  return out;
}
export function actionMap(bindings) {
  const map = new Map();
  for (const [id] of actions) for (const code of (bindings || defaults)[id]) map.set(code, id);
  return map;
}

export function editControls(panel, settings, save) {
  let draft = bindingsFrom(settings.bindings),
    pending = null;
  const find = (q) => panel.querySelector(q);
  const message = find('#binding-info');
  const note = 'Choose a binding, then press a key or mouse button. Esc cancels. Delete clears an alternate.';
  const grid = find('.bindings');
  function paint(text = note) {
    pending = null;
    message.textContent = text;
    grid.replaceChildren();
    for (const [group, rows] of Object.entries(groups)) {
      const section = document.createElement('section');
      const title = document.createElement('h3');
      title.textContent = group;
      section.append(title);
      for (const [id, name] of rows) {
        const row = document.createElement('div');
        row.className = 'bind-row';
        row.append(name);
        const keys = draft[id];
        for (let i = 0; i < Math.min(3, keys.length + 1); i++) {
          const button = document.createElement('button');
          button.dataset.bind = id;
          button.dataset.slot = i;
          button.textContent = keyName(keys[i]);
          button.setAttribute(
            'aria-label',
            name + (i ? ' alternate ' + i : ' primary') + ', ' + button.textContent,
          );
          button.onclick = () => {
            if (pending) paint();
            pending = { id, i };
            button.classList.add('capturing');
            button.textContent = '…';
            message.textContent = 'Binding ' + name + ' · press a key, mouse button or wheel. Esc cancels.';
            panel.focus({ preventScroll: true });
          };
          row.append(button);
        }
        section.append(row);
      }
      grid.append(section);
    }
  }
  function bind(code) {
    const { id, i } = pending;
    if (code === 'Escape') return paint();
    if (code === 'Delete') {
      if (i === 0) return paint('Every action needs a primary binding. Choose a replacement instead.');
      draft[id].splice(i, 1);
      return paint();
    }
    if (!supports(id, code))
      return paint('That input is unavailable for this action. Try another key or mouse button.');
    const previous = draft[id][i];
    const other = actionMap(draft).get(code);
    if (other === id && previous === code) return paint();
    if (other) {
      const slot = draft[other].indexOf(code);
      if (previous) {
        if (!supports(other, previous))
          return paint('Choose a free key first. The wheel cannot hold this action.');
        draft[other][slot] = previous;
      } else if (draft[other].length > 1) {
        draft[other].splice(slot, 1);
      } else
        return paint(
          'Already assigned to ' + actions.find((a) => a[0] === other)[1] + '. Replace that binding first.',
        );
    }
    if (other !== id || previous) draft[id][i] = code;
    else draft[id].push(code);
    paint(
      other
        ? 'Bindings updated for ' +
            actions.find((a) => a[0] === other)[1] +
            ' and ' +
            actions.find((a) => a[0] === id)[1] +
            '.'
        : note,
    );
  }
  panel.tabIndex = -1;
  panel.onkeydown = (e) => {
    if (!pending) return;
    e.stopPropagation();
    e.preventDefault();
    if (!e.repeat && !e.metaKey && !e.altKey) bind(e.code);
  };
  panel.oncontextmenu = (e) => e.preventDefault();
  panel.onpointerdown = (e) => {
    if (!pending || e.pointerType !== 'mouse') return;
    e.preventDefault();
    bind('Mouse' + e.button);
  };
  panel.addEventListener(
    'wheel',
    (e) => {
      if (!pending) return;
      e.preventDefault();
      bind(wheelCode(e));
    },
    { passive: false },
  );
  find('#reset-keys').onclick = () => {
    paintDefaults();
  };
  function paintDefaults() {
    draft = structuredClone(defaults);
    paint('Defaults restored. Apply to save.');
  }
  find('#done').onclick = () => save(draft);
  paint();
}
