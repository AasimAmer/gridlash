import { PortalBreaks } from './portalBreaks.js';
const SAVE_KEY = 'vector.save.v1';
const Y8_URL = 'https://cdn.y8.com/minimal-sdk/2-0/y8.min.js';

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => reject(new Error('Platform SDK timed out.')), 12000);
    script.src = src;
    script.async = true;
    script.onload = () => {
      clearTimeout(timeout);
      resolve();
    };
    script.onerror = () => {
      clearTimeout(timeout);
      reject(new Error('Platform SDK could not load.'));
    };
    document.head.appendChild(script);
  });
}

async function readyY8() {
  // Y8 may be preloaded by a host, or fire its ready event before script.onload.
  let announce;
  const ready = new Promise((resolve) => {
    announce = resolve;
  });
  window.addEventListener('y8sdk.ready', announce, { once: true });
  let timer;
  try {
    if (!window.y8?.sdk) await loadScript(Y8_URL);
    window.y8.emitReadyEvent?.();
    await Promise.race([
      ready,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Y8 SDK did not signal readiness.')), 7000);
      }),
    ]);
    return window.y8.sdk();
  } finally {
    clearTimeout(timer);
    window.removeEventListener('y8sdk.ready', announce);
  }
}

export class PlatformBridge extends EventTarget {
  constructor({
    platform = import.meta.env?.VITE_PLATFORM,
    y8GameId = import.meta.env?.VITE_Y8_GAME_ID,
    y8AppId = import.meta.env?.VITE_Y8_APP_ID,
  } = {}) {
    super();
    this.kind = 'standalone';
    this.status = 'LOCAL SAVE';
    this.username = null;
    this.muted = false;
    this.platform = platform;
    this.y8AppId = y8AppId;
    this.y8GameId = y8GameId;
    this.ads = new PortalBreaks(this);
    this.achievements = [];
    this.saveQueue = Promise.resolve();
    this.saveId = 0;
    this.accountVersion = 0;
    this.sdk = null;
    this.ready = false;
    this.instantMultiplayer = false;
    this.playing = false;
    this.user = null;
  }
  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
  setStatus(status) {
    this.status = status;
    this.emit('status', status);
  }
  async init() {
    const params = new URLSearchParams(location.search);
    const requested = this.platform || params.get('platform');
    const hosts = [location.hostname];
    if (document.referrer) hosts.push(new URL(document.referrer).hostname);
    this.kind =
      requested === 'crazygames' || (!requested && hosts.some((h) => /(^|\.)crazygames\./i.test(h)))
        ? 'crazygames'
        : requested === 'y8' || (!requested && hosts.some((h) => /(^|\.)y8\.com$/i.test(h)))
          ? 'y8'
          : 'standalone';
    try {
      if (this.kind === 'crazygames') {
        this.setStatus('CONNECTING TO CRAZYGAMES');
        if (!window.CrazyGames?.SDK) await loadScript('https://sdk.crazygames.com/crazygames-sdk-v3.js');
        this.sdk = window.CrazyGames.SDK;
        await this.sdk.init();
        if (this.sdk.environment === 'disabled')
          throw new Error('CrazyGames SDK is unavailable on this domain.');
        try {
          this.sdk.game.loadingStart?.();
          this.loading = true;
        } catch {
          /* Optional SDK telemetry. */
        }
        this.muted = Boolean(this.sdk.game.settings?.muteAudio);
        this.instantMultiplayer = Boolean(this.sdk.game.isInstantMultiplayer);
        this.sdk.game.addSettingsChangeListener((settings) => {
          this.muted = Boolean(settings.muteAudio);
          this.emit('settings', settings);
        });
        this.sdk.game.addJoinRoomListener?.((params) =>
          this.emit('invite', params?.room || params?.roomId || params?.roomName),
        );
        this.ready = true;
        this.emit('settings', this.sdk.game.settings);
        if (this.playing) {
          this.loadingStop();
          this.sdk.game.gameplayStart();
        }
        if (this.sdk.user?.isUserAccountAvailable) {
          try {
            this.user = await this.sdk.user.getUser();
            this.username = this.user?.username || null;
          } catch {
            /* Guests are supported. */
          }
        }
        this.sdk.user?.addAuthListener?.((user) => {
          this.user = user || null;
          this.username = user?.username || null;
          this.accountVersion++;
          this.setStatus(user ? 'CRAZYGAMES CLOUD SAVE' : 'CRAZYGAMES SAVE');
          this.emit('auth', { user });
        });
        this.setStatus(this.user ? 'CRAZYGAMES CLOUD SAVE' : 'CRAZYGAMES SAVE');
      } else if (this.kind === 'y8') {
        const appId = this.y8AppId;
        if (!appId) {
          this.setStatus('Y8 APP ID REQUIRED');
          return this;
        }
        this.setStatus('CONNECTING TO Y8');
        this.sdk = await readyY8();
        const config = { appId, autoLogin: true };
        if (this.y8GameId)
          this.sdk.init(config, {
            gameId: String(this.y8GameId),
            preloadAdBreaks: 'on',
            sound: 'on',
            onReady: () => {
              this.adReady = true;
            },
          });
        else this.sdk.init(config);
        await new Promise((resolve) => {
          const timeout = setTimeout(resolve, 7000);
          this.sdk.onAuth((user, error) => {
            clearTimeout(timeout);
            resolve();
            if (error) {
              this.setStatus('Y8 SIGN-IN UNAVAILABLE');
              return;
            }
            const changed = this.user?.pid !== user?.pid;
            this.user = user || null;
            this.username = user?.nickname || null;
            this.setStatus(user ? 'Y8 CLOUD SAVE' : 'Y8 · SIGN IN TO SAVE');
            // onAuth also fires when an existing player refreshes their profile.
            if (changed) {
              this.accountVersion++;
              if (this.ready) this.catalogTask = this.loadCatalog();
              this.emit('auth', { user: this.user, error: null });
            }
          });
        });
        this.ready = true;
        this.catalogTask = this.loadCatalog();
        this.user = this.sdk.getUser();
        this.username = this.user?.nickname || null;
        if (this.status !== 'Y8 SIGN-IN UNAVAILABLE')
          this.setStatus(this.user ? 'Y8 CLOUD SAVE' : 'Y8 · SIGN IN TO SAVE');
      } else this.ready = true;
    } catch (error) {
      this.ready = false;
      this.setStatus(`${this.kind.toUpperCase()} UNAVAILABLE`);
      console.warn('Platform integration:', error?.message || error);
    }
    return this;
  }
  async load() {
    const account = this.accountVersion;
    try {
      let value = null;
      if (this.kind === 'standalone') value = localStorage.getItem(SAVE_KEY);
      else if (this.kind === 'crazygames' && this.ready) value = this.sdk.data.getItem(SAVE_KEY);
      else if (this.kind === 'y8' && this.ready && this.sdk.getUser())
        value = await this.sdk.loadData({ key: SAVE_KEY });
      if (!value || account !== this.accountVersion) return null;
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch (error) {
      if (account === this.accountVersion) this.setStatus('SAVE COULD NOT BE LOADED');
      console.warn('Load failed:', error?.message || error);
      return null;
    }
  }
  async save(data) {
    try {
      const value = JSON.stringify(data);
      if (this.kind === 'standalone') {
        localStorage.setItem(SAVE_KEY, value);
        this.setStatus('LOCAL SAVE');
      } else if (this.kind === 'crazygames' && this.ready) {
        this.sdk.data.setItem(SAVE_KEY, value);
        this.setStatus(this.user ? 'CRAZYGAMES CLOUD SAVE' : 'CRAZYGAMES SAVE');
      } else if (this.kind === 'y8' && this.ready && this.sdk.getUser()) {
        // SDK retries may take 15s. Serialize writes and keep the newest queued
        // snapshot so an earlier save cannot arrive after a later one.
        const id = ++this.saveId;
        const account = this.accountVersion;
        const latest = () => id === this.saveId && account === this.accountVersion;
        const write = this.saveQueue.then(async () => {
          if (!latest()) return;
          await this.sdk.saveData({ key: SAVE_KEY, value, retries: true });
        });
        this.saveQueue = write.catch(() => {});
        try {
          await write;
        } catch (error) {
          if (latest()) throw error;
        }
        if (account !== this.accountVersion) return false;
        if (latest()) this.setStatus('Y8 CLOUD SAVE');
      } else {
        if (this.kind === 'y8' && this.ready) this.setStatus('Y8 · SIGN IN TO SAVE');
        return false;
      }
      return true;
    } catch (error) {
      this.setStatus('SAVE FAILED · TRY AGAIN');
      console.warn('Save failed:', error?.message || error);
      return false;
    }
  }
  async login() {
    if (!this.ready) return;
    try {
      if (this.kind === 'y8') await this.sdk.login();
      if (this.kind === 'crazygames' && this.sdk.user?.isUserAccountAvailable)
        await this.sdk.user.showAuthPrompt?.();
    } catch {
      /* Players can cancel the platform prompt and continue as guests. */
    }
  }
  async loadCatalog() {
    if (this.kind !== 'y8' || !this.ready) return;
    const account = this.accountVersion;
    const [tables, achievements] = await Promise.allSettled([
      Promise.resolve().then(() => this.sdk.getLeaderboards?.()),
      Promise.resolve().then(() => this.sdk.getAchievements?.()),
    ]);
    if (account !== this.accountVersion) return;
    this.scoreTable = tables.value?.find?.((name) => name.toLowerCase() === 'overdrive');
    this.achievements = Array.isArray(achievements.value) ? achievements.value : [];
    this.emit('catalog');
  }
  async openBoard(awards = false) {
    if (this.kind !== 'y8' || !this.ready) return;
    if (awards) await this.sdk.showAchievements();
    else if (this.scoreTable)
      await this.sdk.showLeaderboard({ table: this.scoreTable, highest: true, mode: 'alltime' });
  }
  matchStarted(mode, map, difficulty) {
    if (!this.ready) return;
    try {
      if (this.kind === 'crazygames') this.sdk.game.setGameContext?.({ mode, map, difficulty });
      else if (this.kind === 'y8') this.sdk.trackCustomEvent?.('start_' + mode);
    } catch {}
  }
  clearMatch() {
    try {
      if (this.kind === 'crazygames') this.sdk?.game?.clearGameContext?.();
    } catch {}
  }
  async matchEnded({ won, mode, score, record, kills, best, wins }) {
    this.clearMatch();
    if (!this.ready) return;
    if (this.kind === 'crazygames') {
      if ((record && won) || (won && (wins === 1 || mode === 'survival'))) {
        try {
          this.sdk.game.happytime?.();
        } catch {}
      }
      // Optional, only for games admitted to CrazyGames leaderboards.
      const key = import.meta.env?.VITE_CG_SCORE_KEY;
      if (key && this.user && score > 0 && this.sdk.user.submitScore) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const aes = await crypto.subtle.importKey(
          'raw',
          Uint8Array.from(atob(key), (c) => c.charCodeAt(0)),
          'AES-GCM',
          false,
          ['encrypt'],
        );
        const bytes = await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv },
          aes,
          new TextEncoder().encode(String(score)),
        );
        const encryptedScore = btoa(String.fromCharCode(...iv, ...new Uint8Array(bytes)));
        await this.sdk.user.submitScore({ score, encryptedScore });
      }
    }
    if (this.kind !== 'y8') return;
    this.sdk.trackCustomEvent?.(won ? 'match_won' : 'match_lost', kills);
    if (score > 0) this.sdk.trackCustomEvent?.('overdrive_score', score);
    if (!this.user) return;
    const account = this.accountVersion;
    if (this.catalogTask) await this.catalogTask;
    if (account !== this.accountVersion) return;
    const goals = new Map([
      ['First Win', wins > 0],
      ['On a Roll', best >= 5],
      ['Last Standing', won && mode === 'survival'],
      ['Overdrive', score >= 1500],
    ]);
    const tasks = [];
    if (this.scoreTable && score > 0)
      tasks.push(
        this.sdk.saveLeaderboardScore({
          table: this.scoreTable,
          points: score,
          allowDuplicates: false,
          highest: true,
          playerName: null,
        }),
      );
    for (const a of this.achievements || []) {
      if (goals.get(a.achievement) && !a.player && a.achievementkey) {
        tasks.push(
          this.sdk
            .awardAchievement({
              achievement: a.achievement,
              achievementKey: a.achievementkey,
              overwrite: false,
              allowDuplicates: false,
            })
            .then(() => {
              a.player = {};
            }),
        );
      }
    }
    await Promise.allSettled(tasks);
  }

  loadingStop() {
    if (!this.loading) return;
    this.loading = false;
    try {
      this.sdk.game.loadingStop?.();
    } catch {
      /* Optional SDK telemetry. */
    }
  }
  gameplayStart() {
    this.loadingStop();
    if (this.playing) return;
    this.playing = true;
    if (this.kind === 'crazygames' && this.ready) {
      try {
        this.sdk.game.gameplayStart();
      } catch (error) {
        console.warn('Gameplay start:', error);
      }
    }
  }
  gameplayStop() {
    if (!this.playing) return;
    this.playing = false;
    if (this.kind === 'crazygames' && this.ready) {
      try {
        this.sdk.game.gameplayStop();
      } catch (error) {
        console.warn('Gameplay stop:', error);
      }
    }
  }
  updateRoom(room) {
    if (this.kind !== 'crazygames' || !this.ready) return;
    try {
      if (room)
        this.sdk.game.updateRoom({
          roomId: room.code,
          isJoinable: room.players.length < room.maxPlayers,
          inviteParams: { room: room.code },
        });
      else this.sdk.game.leftRoom();
    } catch (error) {
      console.warn('Room status:', error);
    }
  }
  getInviteRoom() {
    const params = this.kind === 'crazygames' && this.ready ? this.sdk.game.inviteParams : null;
    return (
      params?.room || params?.roomId || params?.roomName || new URLSearchParams(location.search).get('room')
    );
  }
  async inviteLink(code) {
    if (this.kind === 'crazygames' && this.ready) return this.sdk.game.inviteLink({ room: code });
    // A portaled iframe URL may contain private launch parameters. Use the
    // displayed room code if the host doesn't provide a safe invitation URL.
    if (this.kind !== 'standalone') throw new Error('Share your room ID.');
    const url = new URL(location.href);
    url.searchParams.set('room', code);
    return url.href;
  }
}
