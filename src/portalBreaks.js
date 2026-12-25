// One request at a time. Only the SDK's playback callbacks mute the mix.
// A skipped auction is different from a completed reward.
export class PortalBreaks {
  constructor(platform) {
    this.platform = platform;
    this.pending = this.showing = this.disabled = false;
    this.lastShown = -Infinity;
    this.rewardAfter = 0;
    this.midgameServed = false;
  }
  get available() {
    const { kind, sdk, ready, y8GameId } = this.platform;
    if (!ready || this.pending || this.disabled) return false;
    if (kind === 'crazygames') return !!sdk.ad?.requestAd;
    return kind === 'y8' && !!(y8GameId && this.platform.adReady && sdk.showAd);
  }
  // Only the host controls the rematch clock. A guest must always be free
  // to accept an incoming "started" event from the room.
  automaticResult(game, net) {
    if (
      !this.available ||
      this.platform.playing ||
      game.active ||
      game.paused ||
      game.elapsed < 20 ||
      game.reason === 'opponent-left'
    )
      return false;
    if (!game.online) return this.platform.kind === 'crazygames';
    return !!net.room && !net.room.started && net.room.hostId === net.id;
  }
  offerReward(matches) {
    // No dead reward buttons during Basic Launch or a blocked session.
    if (!this.available || performance.now() < this.rewardAfter || performance.now() - this.lastShown < 90000)
      return false;
    return this.platform.kind === 'y8' || (this.midgameServed && matches % 3 === 2);
  }
  request(type = 'next') {
    if (!this.available || this.platform.playing) return Promise.resolve(false);
    this.pending = true;
    const { kind, sdk } = this.platform;
    const reward = type === 'reward';
    if (reward) this.rewardAfter = performance.now() + 150000;
    return new Promise((resolve) => {
      let done = false,
        viewed = false;
      const playback = (active) => {
        if (done || this.showing === active) return;
        this.showing = active;
        if (active) this.lastShown = performance.now();
        this.platform.emit('settings');
      };
      const end = (ok = false) => {
        if (done) return;
        clearTimeout(timer);
        playback(false);
        done = true;
        this.pending = false;
        if (ok && !reward) this.midgameServed = true;
        resolve(ok);
      };
      const failure = (reason) => {
        if (done) return;
        if (kind === 'crazygames' && ['adsDisabled', 'adblock'].includes(reason?.code)) this.disabled = true;
        end(false);
      };
      const started = () => {
        if (done) return;
        clearTimeout(timer);
        timer = setTimeout(failure, 180000);
        playback(true);
      };
      // Last resort for a missing script callback, never an implicit reward.
      let timer = setTimeout(
        () => {
          this.disabled = true;
          failure();
        },
        kind === 'y8' ? 5500 : 12000,
      );
      try {
        if (kind === 'crazygames') {
          const response = sdk.ad.requestAd(reward ? 'rewarded' : 'midgame', {
            adStarted: started,
            adError: failure,
            adFinished: () => end(true),
          });
          response?.catch?.(failure);
        } else {
          const options = {
            type,
            name: reward ? 'double-match-xp' : type === 'start' ? 'play-solo' : 'next-match',
            beforeAd: started,
            afterAd: () => playback(false),
            adBreakDone: (info) => end(info?.breakStatus === 'viewed' && (!reward || viewed)),
          };
          if (reward)
            Object.assign(options, {
              beforeReward: (show) => {
                if (!done) show();
              },
              adViewed: () => {
                viewed = true;
              },
              adDismissed: () => {
                viewed = false;
              },
            });
          sdk.showAd(options)?.catch?.(failure);
        }
      } catch (e) {
        failure(e);
      }
    });
  }
}

// Only request a banner on longer reads with a completely free strip below
// the dialog. Its lifecycle is independent of the fullscreen ad callbacks.
export function menuBanner(platform, overlay) {
  let timer,
    slot,
    sequence = 0;
  function clear() {
    clearTimeout(timer);
    if (!slot) return;
    const previous = slot;
    slot = null;
    try {
      previous.api.clearBanner(previous.el.id)?.catch?.(() => {});
    } catch {}
    previous.el.remove();
  }
  function schedule(screen) {
    clear();
    if (platform.kind === 'y8' && import.meta.env?.VITE_Y8_BANNERS !== 'approved') return;
    if (!['arsenal', 'stats', 'controls', 'operators', 'lobby'].includes(screen)) return;
    const request = async () => {
      const { kind, sdk, ready } = platform;
      const api = kind === 'crazygames' ? sdk?.banner : sdk;
      if (
        !ready ||
        !api?.requestBanner ||
        document.hidden ||
        platform.playing ||
        platform.ads.pending ||
        platform.ads.disabled
      )
        return;
      const dialog = overlay.querySelector('.modal');
      if (!dialog || innerWidth < 520 || dialog.getBoundingClientRect().bottom > innerHeight - 108) return;
      const el = document.createElement('div');
      el.id = 'gridlash-banner-' + ++sequence;
      el.className = 'portal-banner';
      document.body.append(el);
      slot = { el, api };
      try {
        await api.requestBanner({ id: el.id, width: 468, height: 60 });
      } catch {
        if (slot?.el === el) clear();
      }
    };
    if (platform.kind === 'y8') request();
    else timer = setTimeout(request, 5000);
  }
  window.addEventListener('resize', clear);
  document.addEventListener('visibilitychange', clear);
  return { schedule, clear };
}
