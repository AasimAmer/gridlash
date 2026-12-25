// All timing uses simulation seconds, including the pause-aware combo window.
export const WINDOW = 7;
export const SURGE = 15;
export const TIERS = ['easy', 'normal', 'hard'];
export const ARENAS = ['grid', 'relay', 'foundry', 'citadel'];
export const bestKey = (arena, tier) => arena + '-' + tier;

export function restoreBests(saved) {
  const bests = {};
  for (const arena of ARENAS)
    for (const tier of TIERS) {
      const key = bestKey(arena, tier),
        value = saved?.[key];
      if (Number.isSafeInteger(value) && value > 0 && value <= 999999) bests[key] = value;
    }
  return bests;
}
export function newRun(mode, difficulty, target) {
  return { score: 0, expires: 0, chain: 0, surge: false, target: target ?? mode.goal, difficulty };
}
export function addPoints(run, time, head) {
  run.chain = time < run.expires ? Math.min(4, run.chain + 1) : 1;
  run.expires = time + WINDOW;
  const earned = (head ? 125 : 100) * run.chain * (run.surge ? 2 : 1);
  run.score += earned;
  return earned;
}

// A player's code is a score to beat, never proof of a result. No account
// identifiers or portal launch parameters are included in it.
export function challengeCode(arena, run) {
  return ['VX', arena[0], run.difficulty[0], run.score].join('-').toUpperCase();
}
export function readChallenge(text) {
  const match = /\bvx-([grfc])-([enh])-(\d{1,6})\b/.exec(text.toLowerCase());
  if (!match) return null;
  const score = Number(match[3]);
  if (!score || score % 25) return null;
  return {
    map: ARENAS.find((id) => id[0] === match[1]),
    difficulty: TIERS.find((id) => id[0] === match[2]),
    score,
  };
}
