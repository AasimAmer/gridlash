import { clamp } from './physics.js';

export function deathPose(age, side, reduced = false) {
  const t = clamp(age / 0.69, 0, 1);
  const settle = Math.max(0, age - 0.55);
  const impact = Math.sin(settle * 24) * Math.exp(-12 * settle);
  const fall = t * t * (3 - 2 * t);
  const tilt = reduced ? 0 : fall;
  return {
    drop: reduced ? 0 : clamp(t * t * 1.58, 0, 1) - 0.105 * impact,
    pitch: reduced ? 0 : -0.24 * fall + 0.067 * impact,
    roll: side * tilt * (0.26 + 0.065 * impact),
    fall,
  };
}

export function report(game, won) {
  const { mode, player: p, scores, wave, reason } = game;
  const xp = p.kills * 10 + 15 + (won ? 75 : 0);
  const waves = mode.id === 'survival' && !game.online;
  const ctrl = mode.id === 'control' && game.control;
  const ours = game.ffa
    ? Math.floor(p.score ?? p.kills)
    : game.online
      ? scores[p.team]
      : ctrl
        ? Math.floor(ctrl.blue)
        : p.kills;
  const theirs = game.ffa
    ? (game.standings?.find((s) => s.id !== game.net?.id)?.score ?? 0)
    : game.online
      ? scores[p.team === 'red' ? 'blue' : 'red']
      : ctrl
        ? Math.floor(ctrl.red)
        : p.deaths;
  const clear = won ? wave : wave - 1;
  let reasonText;
  if (game.run) {
    const { score, target } = game.run;
    reasonText = won
      ? 'You reached the ' + target.toLocaleString('en-US') + '-point target.'
      : 'Time up. You needed ' + (target - score).toLocaleString('en-US') + ' more points.';
  } else if (reason === 'opponent-left')
    reasonText = won
      ? game.ffa
        ? 'All rivals left the room.'
        : 'The opposing team left the room.'
      : 'Your team left the room.';
  else if (reason === 'time-up')
    reasonText = game.ffa
      ? won
        ? 'Time up. You finished #1 in Free For All.'
        : 'Time up. ' + (game.winnerName || 'A rival') + ' finished ahead on points.'
      : won
        ? 'Time up. Your team finished ahead on points.'
        : 'Time up. The opposing team finished ahead on points.';
  else if (game.ffa) {
    reasonText = won
      ? mode.id === 'survival'
        ? 'You were the last operator standing across ' + mode.goal + ' rounds.'
        : 'You finished #1 in Free For All (' + mode.goal + ' target reached).'
      : (game.winnerName || 'A rival') +
        (mode.id === 'survival'
          ? ' won ' + mode.goal + ' survival rounds first.'
          : ' reached ' + mode.goal + ' first.');
  } else if (ctrl) {
    reasonText = (won ? 'Your squad' : 'Hostile forces') + ' reached ' + mode.goal + ' control points first.';
  } else if (waves)
    reasonText = won
      ? 'You cleared all ' + mode.goal + ' waves.'
      : 'You were eliminated in wave ' + wave + '.';
  else if (game.online && mode.id === 'survival')
    reasonText = (won ? 'Your team' : 'The opposing team') + ' won ' + mode.goal + ' survival rounds first.';
  else if (game.online && mode.id === 'circuit')
    reasonText = (won ? 'Your team' : 'The opposing team') + ' completed the weapon circuit first.';
  else if (game.online)
    reasonText = (won ? 'Your team' : 'The opposing team') + ' reached ' + mode.goal + ' first.';
  else if (mode.id === 'circuit' && won) reasonText = 'You completed all three weapon circuits.';
  else reasonText = (won ? 'You reached ' : 'The bots reached ') + mode.goal + ' eliminations first.';
  return { xp, waves, clear, ours, theirs, reasonText };
}

export function clock(seconds) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
}
