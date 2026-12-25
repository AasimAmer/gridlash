import test from 'node:test';
import assert from 'node:assert/strict';
import { PlatformBridge } from '../src/platform.js';

function session(kind, sdk) {
  const audio = [];
  const p = new PlatformBridge({ platform: kind, y8GameId: '301703' });
  Object.assign(p, { kind, ready: true, sdk, adReady: true });
  p.addEventListener('settings', () => audio.push(p.ads.showing));
  return { p, audio };
}
test('CG blocks concurrent and in-game requests, silences actual playback only', async () => {
  let callbacks;
  const { p, audio } = session('crazygames', {
    ad: {
      requestAd(type, c) {
        assert.equal(type, 'midgame');
        callbacks = c;
      },
    },
  });
  p.playing = true;
  assert.equal(await p.ads.request(), false);
  assert.equal(callbacks, undefined);
  p.playing = false;
  const promise = p.ads.request();
  assert.equal(await p.ads.request(), false);
  assert.deepEqual(audio, []);
  callbacks.adStarted();
  callbacks.adFinished();
  callbacks.adStarted();
  assert.equal(await promise, true);
  assert.deepEqual(audio, [true, false]);
  assert.equal(p.ads.offerReward(2), false);
  p.ads.lastShown = -Infinity;
  assert.equal(p.ads.offerReward(2), true);
});
test('CG cooldown retries, blocked ads stay out of the way', async () => {
  let code = 'adCooldown';
  const { p, audio } = session('crazygames', {
    ad: {
      requestAd(type, c) {
        c.adError({ code });
      },
    },
  });
  assert.equal(await p.ads.request(), false);
  assert.equal(p.ads.available, true);
  code = 'adsDisabled';
  assert.equal(await p.ads.request(), false);
  assert.equal(p.ads.available, false);
  assert.deepEqual(audio, []);
});
test('CG failed rewarded playback never credits XP', async () => {
  const { p, audio } = session('crazygames', {
    ad: {
      requestAd(type, c) {
        assert.equal(type, 'rewarded');
        c.adStarted();
        c.adError({ code: 'unfilled' });
        c.adFinished();
      },
    },
  });
  assert.equal(await p.ads.request('reward'), false);
  assert.deepEqual(audio, [true, false]);
});
test('Y8 requires ad readiness, then handles skipped and rejected calls', async () => {
  let calls = 0;
  const { p, audio } = session('y8', {
    async showAd(o) {
      calls++;
      if (o.type === 'start') o.adBreakDone({ breakStatus: 'noAdPreloaded' });
      else throw Error('blocked');
    },
  });
  p.adReady = false;
  assert.equal(await p.ads.request('start'), false);
  assert.equal(calls, 0);
  p.adReady = true;
  assert.equal(await p.ads.request('start'), false);
  assert.equal(await p.ads.request('next'), false);
  assert.equal(calls, 2);
  assert.deepEqual(audio, []);
  assert.equal(p.ads.pending, false);
});
test('Y8 rewards only a completed, viewed ad', async () => {
  for (const [seen, status, expected] of [
    [true, 'viewed', true],
    [false, 'viewed', false],
    [false, 'dismissed', false],
    [true, 'error', false],
  ]) {
    const { p, audio } = session('y8', {
      async showAd(o) {
        assert.equal(o.type, 'reward');
        o.beforeReward(() => {
          o.beforeAd();
          seen ? o.adViewed() : o.adDismissed();
          o.afterAd();
        });
        o.adBreakDone({ breakStatus: status });
      },
    });
    assert.equal(await p.ads.request('reward'), expected);
    assert.deepEqual(audio, [true, false]);
    assert.equal(p.ads.offerReward(2), false);
  }
});
test('Y8 discovers configured goals, posts personal scores and skips awarded goals', async () => {
  const scores = [],
    awards = [];
  const { p } = session('y8', {
    getLeaderboards: async () => ['Overdrive'],
    getAchievements: async () =>
      ['First Win', 'On a Roll', 'Overdrive', 'Last Standing'].map((achievement, i) => ({
        achievement,
        achievementkey: String(i),
        player: i === 0 ? {} : null,
      })),
    awardAchievement: async (o) => awards.push(o.achievementKey),
    saveLeaderboardScore: async (o) => scores.push(o.points),
  });
  p.user = { pid: 'sample' };
  p.catalogTask = p.loadCatalog();
  const info = { mode: 'overdrive', won: true, wins: 1, best: 5, score: 2000 };
  await p.matchEnded(info);
  await p.matchEnded({ ...info, score: 1600 });
  assert.deepEqual(scores, [2000, 1600]);
  assert.deepEqual(awards, ['1', '2']);
});
test('Automatic result placements respect platform rules and rematch ownership', () => {
  for (const kind of ['y8', 'crazygames']) {
    const { p } = session(kind, { showAd() {}, ad: { requestAd() {} } });
    const game = { elapsed: 65, online: false };
    const net = { id: 1, room: { hostId: 1, started: false } };
    const allowed = () => p.ads.automaticResult(game, net);
    assert.equal(allowed(), kind === 'crazygames');
    game.online = true;
    assert.equal(allowed(), true);
    for (const flag of [{ paused: true }, { active: true }, { reason: 'opponent-left' }, { elapsed: 12 }])
      assert.equal(p.ads.automaticResult({ ...game, ...flag }, net), false);
    net.room.started = true;
    assert.equal(allowed(), false);
    net.room.started = false;
    net.id = 2;
    assert.equal(allowed(), false);
    net.room = null;
    assert.equal(allowed(), false);
  }
});
