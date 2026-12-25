export async function mockSDK(p, instant = false, room = null) {
  await p.addInitScript(
    ({ instant, room }) => {
      const log = (...e) => window.log.push(e.join(' '));
      window.log = [];
      window.CrazyGames = {
        SDK: {
          environment: 'crazygames',
          init: async () => log('cg'),
          data: { getItem: () => null, setItem: () => log('save') },
          user: {
            getUser: async () => ({ username: 'CGUser' }),
            isUserAccountAvailable: true,
          },
          game: {
            settings: { muteAudio: true },
            isInstantMultiplayer: instant,
            inviteParams: { room },
            addJoinRoomListener: (fn) => (window.joinByInvite = fn),
            updateRoom: (data) => (window.roomStatus = data),
            leftRoom: () => (window.roomStatus = null),
            addSettingsChangeListener: () => {},
            loadingStart: () => log('load'),
            loadingStop: () => log('ready'),
            gameplayStart: () => log('play'),
            gameplayStop: () => log('stop'),
          },
          ad: {
            requestAd(type, c) {
              log(type);
              c.adStarted();
              setTimeout(() => c.adFinished(), 80);
            },
          },
        },
      };
      const sdk = {
        init(a, b) {
          log('y8', a.appId, b.gameId);
          b.onReady();
        },
        getUser: () => ({ nickname: 'Y8User', pid: 10 }),
        onAuth: (f) => f(sdk.getUser()),
        loadData: async () => null,
        saveData: async () => log('save'),
        getAchievements: async () => [],
        getLeaderboards: async () => ['Overdrive'],
        trackCustomEvent: (type) => log(type),
        showAd(o) {
          log(o.type);
          if (o.type === 'reward') {
            o.beforeReward(() => {
              o.beforeAd();
              o.adViewed();
              o.afterAd();
              o.adBreakDone({ breakStatus: 'viewed' });
            });
          } else o.adBreakDone({ breakStatus: 'noAdPreloaded' });
          return Promise.resolve();
        },
      };
      window.y8 = {
        sdk: () => sdk,
        emitReadyEvent: () => window.dispatchEvent(new Event('y8sdk.ready')),
      };
    },
    { instant, room },
  );
}
