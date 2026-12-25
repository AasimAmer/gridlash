import test from 'node:test';
import assert from 'node:assert/strict';
import { MAPS } from '../src/maps.js';
import { challengeCode, readChallenge, TIERS, restoreBests } from '../src/overdrive.js';

test('Score challenges work on every map and difficulty with no user identifiers', () => {
  for (const { id } of MAPS)
    for (const difficulty of TIERS) {
      const code = challengeCode(id, { difficulty, score: 2625 });
      assert.deepEqual(readChallenge('Beat me in VECTOR! ' + code.toLowerCase()), {
        map: id,
        difficulty,
        score: 2625,
      });
    }
  for (const bad of ['', 'FAC123', 'VX-G-X-250', 'VX-R-N-15', 'VX-R-N-0', 'VX-G-H-1000000', 'VX-G-H-50x'])
    assert.equal(readChallenge(bad), null);
});
test('Saved records only accept valid arena and difficulty pairs with positive integer scores', () => {
  assert.deepEqual(
    restoreBests({ 'grid-hard': 2400, other: 500, 'relay-easy': -20, 'foundry-hard': 'abc' }),
    { 'grid-hard': 2400 },
  );
});
