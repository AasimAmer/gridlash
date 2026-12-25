import { createRoomEngine } from './roomEngine.js';
import { directLink } from './direct.js';
import { getIceServers } from './ice.js';
import { MP_MODE_IDS, WEAPON_IDS, mpModeById } from './config.js';

const prefix = 'gridlash-v1-';
const hex = (n) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
const actions = new Set(['join', 'leave', 'state', 'team', 'reload', 'shoot', 'ping', 'dash']);
const fastActions = new Set(['state', 'ping']);
const fastEvents = new Set(['snapshot', 'pong']);
const events = new Set([
  'joined',
  'room',
  'started',
  'ended',
  'snapshot',
  'error',
  'damage',
  'correction',
  'ammo',
  'shot',
  'respawn',
  'pickup',
  'kill',
  'reload',
  'left',
  'pong',
  'round',
  'roundStart',
]);
const fields =
  'id name team x y z yaw pitch weapon health boost kills deaths score respawnAt crouched sliding sprint airborne aim reloadingUntil'.split(
    ' ',
  );
const rounded = (n) => (typeof n === 'number' && !Number.isInteger(n) ? Math.round(n * 1000) / 1000 : n);

// Full inventories are useful at spawn. For 30 Hz updates only the local
// inventory is needed, and repeated keys are expensive on a host uplink.
function encode(type, detail, id) {
  if (type === 'snapshot') {
    const out = {
      ...detail,
      inventory: detail.players.find((p) => p.id === id)?.inventory,
      players: detail.players.map((p) => fields.map((k) => rounded(p[k]))),
      stationWait: (detail.stationWait || []).map(rounded),
    };
    return JSON.stringify({ type, detail: out });
  }
  return JSON.stringify({ type, detail });
}
function validateRoom(room, code, expectedId) {
  if (
    room.code !== code ||
    !['grid', 'relay', 'foundry', 'citadel'].includes(room.map) ||
    !MP_MODE_IDS.includes(room.mode) ||
    (room.ffa !== undefined && typeof room.ffa !== 'boolean') ||
    !Number.isInteger(room.maxPlayers) ||
    room.maxPlayers < 2 ||
    room.maxPlayers > 8 ||
    !Number.isInteger(room.scoreLimit) ||
    room.scoreLimit < 1 ||
    room.scoreLimit > 5000 ||
    !mpModeById(room.mode)
  )
    throw Error();
  if (
    !Array.isArray(room.players) ||
    room.players.length > 8 ||
    !room.players.some((p) => p.id === expectedId)
  )
    throw Error();
  for (const p of room.players) {
    if (
      !['red', 'blue'].includes(p.team) ||
      typeof p.name !== 'string' ||
      p.name.length > 24 ||
      !WEAPON_IDS.includes(p.weapon) ||
      ![p.x, p.y, p.z, p.yaw, p.pitch, p.health].every(Number.isFinite)
    )
      throw Error();
  }
}
function unpack(raw, id, code) {
  if (typeof raw !== 'string' || raw.length > 32768) throw Error();
  const { type, detail } = JSON.parse(raw);
  if (!events.has(type) || detail == null) throw Error();
  if (type === 'snapshot') {
    detail.players = detail.players.map((row) => {
      const p = Object.fromEntries(fields.map((field, i) => [field, row[i]]));
      if (p.id === id) p.inventory = detail.inventory;
      return p;
    });
    delete detail.inventory;
    if (
      !Array.isArray(detail.players) ||
      detail.players.length > 8 ||
      !detail.players.some((p) => p.id === id)
    )
      throw Error();
    for (const p of detail.players) {
      if (
        !['red', 'blue'].includes(p.team) ||
        typeof p.name !== 'string' ||
        p.name.length > 24 ||
        !WEAPON_IDS.includes(p.weapon) ||
        ![p.x, p.y, p.z, p.yaw, p.pitch, p.health].every(Number.isFinite)
      )
        throw Error();
    }
    return { type, detail };
  }
  if (['joined', 'ended', 'roundStart'].includes(type)) {
    validateRoom(detail.room, code, type === 'joined' ? detail.id : id);
  } else if (['started', 'room'].includes(type)) {
    validateRoom(detail, code, id);
  }
  return { type, detail };
}
function isVolatileRaw(raw) {
  return raw.startsWith('{"type":"state"') || raw.startsWith('{"type":"ping"');
}

// RoomClient uses the same event interface for WebSocket and WebRTC.
// Hosting runs the shared simulation once, regardless of the number of guests.
// Volatile state/snapshot/ping/pong frames use an unreliable unordered secondary
// DataChannel when available to eliminate head-of-line blocking.
export class PeerRoom extends EventTarget {
  constructor({ type, code, lan, onReply }) {
    super();
    this.host = type === 'create';
    this.lan = !!lan;
    this.code = this.host ? hex(3) : code;
    this.readyState = 0;
    this.links = new Set();
    this.slotsByPeer = new Map();
    this.monitors = new Set();
    this.touchWatchers = new Set();
    this.fastLink = null;
    this.fastTimer = null;
    this.connectRetryTimer = null;
    this.retry = null;
    this.onReply = onReply;
    this.onVisibility = () => {
      if (this.readyState === 3 || document.hidden) return;
      for (const touch of this.touchWatchers) touch();
      if (this.peer && this.peer.disconnected && !this.peer.destroyed) {
        try {
          this.peer.reconnect();
        } catch {}
      }
    };
    document.addEventListener('visibilitychange', this.onVisibility);
    queueMicrotask(() =>
      this.begin(lan).catch(() =>
        this.fail('WebRTC could not start. Check your browser or try a different network.'),
      ),
    );
  }
  emitStatus(text) {
    if (this.readyState !== 3) this.dispatchEvent(new CustomEvent('status', { detail: text }));
  }
  async begin(lan) {
    if (this.readyState !== 0) return;
    if (!lan && !navigator.onLine) return this.fail('You are offline. Choose Direct LAN for a local match.');
    if (!globalThis.RTCPeerConnection)
      return this.fail('This browser does not support WebRTC. Try a recent desktop browser.');
    if (this.lan) {
      if (this.host) this.startHost();
      else {
        const link = directLink();
        this.join(link);
        const reply = await link.answer(lan);
        if (this.readyState === 0) this.onReply(reply);
      }
      return;
    }
    const { Peer } = await import('peerjs');
    if (this.readyState !== 0) return;
    this.register(Peer, 0);
  }
  register(Peer, attempt) {
    const peer = (this.peer = new Peer(prefix + (this.host ? this.code : hex(12)), {
      debug: 0,
      config: {
        iceServers: getIceServers(false),
        iceCandidatePoolSize: 4,
      },
    }));
    let connectRetryCount = 0;
    const current = () => this.peer === peer && this.readyState !== 3;
    const connectToHost = (retryCount) => {
      if (!current() || this.readyState !== 0 || peer.destroyed) return;
      connectRetryCount = retryCount;
      const link = peer.connect(prefix + this.code, {
        serialization: 'raw',
        reliable: true,
        label: 'gridlash-v1',
      });
      this.join(link);
      const pc = link.peerConnection;
      if (pc?.addEventListener) {
        pc.addEventListener('iceconnectionstatechange', () => {
          if (!current() || this.link !== link || this.readyState !== 0) return;
          if (pc.iceConnectionState === 'checking') {
            this.emitStatus('Negotiating peer connection…');
          } else if (pc.iceConnectionState === 'failed') {
            this.fail(
              'Direct P2P was blocked by a strict network/NAT. Connect both devices to the same Wi-Fi or try Direct LAN.',
            );
          }
        });
      }
    };
    peer.on('open', () => {
      if (!current()) return;

      if (this.readyState === 1) return;
      if (this.host) this.startHost();
      else {
        this.emitStatus('Connecting to host…');
        connectToHost(0);
      }
    });
    peer.on('connection', (link) => {
      if (!current() || !this.host || !this.engine || link.serialization !== 'raw' || !link.peer.startsWith(prefix))
        return link.close();
      if (link.label === 'gridlash-v1-fast') {
        const entry = this.slotsByPeer.get(link.peer);
        if (!entry || entry.fast) return link.close();
        this.attachFastHost(entry, link);
        return;
      }
      if (link.label !== 'gridlash-v1' || this.links.size >= 10) return link.close();
      this.accept(link);
    });
    peer.on('call', (call) => call.close());
    peer.on('error', (e) => {
      if (!current()) return;
      if (this.readyState === 1) {
        if (peer.destroyed) this.close();
        return;
      }
      if (e.type === 'unavailable-id' && attempt < 3) {
        this.peer = null;
        peer.destroy();
        this.code = this.host ? hex(3) : this.code;
        this.register(Peer, attempt + 1);
        return;
      }
      if (!this.host && e.type === 'peer-unavailable' && connectRetryCount < 3) {
        const nextRetry = connectRetryCount + 1;
        this.emitStatus('Host busy or reconnecting — retrying…');
        clearTimeout(this.connectRetryTimer);
        this.connectRetryTimer = setTimeout(() => {
          if (!current() || this.readyState !== 0) return;
          if (this.link) {
            try {
              this.link.close();
            } catch {}
            this.link = null;
          }
          connectToHost(nextRetry);
        }, 1200 + connectRetryCount * 900);
        return;
      }
      if (
        ['network', 'socket-error', 'server-error'].includes(e.type) &&
        attempt < 2 &&
        this.readyState === 0
      ) {
        this.emitStatus('Reconnecting to room broker…');
        clearTimeout(this.connectRetryTimer);
        this.peer = null;
        try {
          peer.destroy();
        } catch {}
        this.connectRetryTimer = setTimeout(() => {
          if (this.readyState === 0) this.register(Peer, attempt + 1);
        }, 1500);
        return;
      }
      this.fail(
        e.type === 'peer-unavailable'
          ? 'Room not found. Check the ID and make sure the host is online.'
          : 'Could not connect. Check your network or try Direct LAN.',
      );
    });
    peer.on('disconnected', () => {
      if (!current() || !this.host || this.readyState !== 1) return;
      // Signaling loss does not interrupt open data channels.
      clearTimeout(this.retry);
      const reconnect = () => {
        if (!current() || !peer.disconnected || peer.destroyed) return;
        try {
          peer.reconnect();
        } catch {}
        this.retry = setTimeout(reconnect, 6000);
      };
      this.retry = setTimeout(reconnect, 2000);
    });
  }
  open() {
    if (this.readyState !== 0) return;
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }
  startHost() {
    const engine = (this.engine = createRoomEngine({ hostOnly: true, generateCode: () => this.code }));
    this.owner = {
      owner: true,
      deliver: (type, detail) => {
        // Avoid re-entering input handlers or retaining references into the simulation.
        const packet = JSON.stringify({ type, detail });
        queueMicrotask(() => this.message(packet));
      },
      close: () => this.close(),
    };
    engine.attach(this.owner, hex(8));
    this.timer = setInterval(engine.tick, 33);
    this.open();
  }
  message(data) {
    if (this.readyState === 1) this.dispatchEvent(new MessageEvent('message', { data }));
  }
  attachFastHost(entry, fast) {
    entry.fast = fast;
    const clear = () => {
      if (entry.fast === fast) entry.fast = null;
    };
    fast.on('close', clear);
    fast.on('error', clear);
    fast.on('data', (raw) => {
      if (raw === '~' || !this.links.has(entry.link) || !entry.slot.roomCode) return;
      if (typeof raw !== 'string' || raw.length > 2048) return;
      try {
        const { type } = JSON.parse(raw);
        if (!fastActions.has(type)) return;
        this.engine.receive(entry.slot, raw);
      } catch {}
    });
  }
  // RTC can take tens of seconds to notice a closed tab. Detect silent
  // links in the lobby as well as during play without sending frame data.
  watch(link) {
    let last, timer;
    const touch = () => {
      last = performance.now();
    };
    const cleanup = () => {
      clearInterval(timer);
      this.monitors.delete(cleanup);
      this.touchWatchers.delete(touch);
    };
    this.monitors.add(cleanup);
    this.touchWatchers.add(touch);
    link.on('open', () => {
      last = performance.now();
      timer = setInterval(() => {
        if (!link.open) return cleanup();
        if (!document.hidden && performance.now() - last > 22000) {
          cleanup();
          link.close();
          return;
        }
        if ((link.dataChannel?.bufferedAmount ?? 0) < 4096) link.send('~');
      }, 2500);
    });
    link.on('data', touch);
    link.on('close', cleanup);
    link.on('error', cleanup);
  }
  accept(link) {
    this.watch(link);
    const engine = this.engine;
    this.links.add(link);
    const entry = { slot: null, link, fast: null };
    const slot = {
      deliver: (type, detail) => {
        if (!link.open) return;
        const payload = encode(type, detail, slot.playerId);
        if (fastEvents.has(type)) {
          if (entry.fast?.open) {
            const fBuf = entry.fast.dataChannel?.bufferedAmount ?? 0;
            if (fBuf < 16384) {
              entry.fast.send(payload);
              return;
            }
            if (type === 'snapshot') return;
          } else if (link.sendFast) {
            link.sendFast(payload);
            return;
          }
        }
        const backlog = link.dataChannel?.bufferedAmount ?? 0;
        if (backlog > 262144) return link.close();
        if (type === 'snapshot' && backlog > 24576) return;
        link.send(payload);
      },
      close: () => link.close(),
    };
    entry.slot = slot;
    if (link.peer) this.slotsByPeer.set(link.peer, entry);
    engine.attach(slot, hex(8));
    const timer = setTimeout(
      () => {
        if (!slot.roomCode) {
          dropped();
          link.close();
        }
      },
      this.lan ? 180000 : 24000,
    );
    const dropped = () => {
      clearTimeout(timer);
      entry.fast?.close();
      entry.fast = null;
      if (link.peer && this.slotsByPeer.get(link.peer) === entry) this.slotsByPeer.delete(link.peer);
      if (this.links.delete(link)) engine.leave(slot);
    };
    link.on('close', dropped);
    link.on('error', () => {
      dropped();
      link.close();
    });
    link.on('data', (raw) => {
      if (raw === '~') return;
      if (!this.links.has(link)) return;
      try {
        if (typeof raw !== 'string' || raw.length > 4096) return link.close();
        const { type } = JSON.parse(raw);
        if (!actions.has(type)) return link.close();
        if (type === 'leave') return link.close();
        if (!slot.roomCode && type !== 'join' && type !== 'ping') return;
        engine.receive(slot, raw);
        if (slot.roomCode) clearTimeout(timer);
      } catch {
        link.close();
      }
    });
  }
  openGuestFast() {
    if (this.lan || !this.peer || this.peer.destroyed || this.fastLink) return;
    try {
      const fast = this.peer.connect(prefix + this.code, {
        serialization: 'raw',
        reliable: false,
        label: 'gridlash-v1-fast',
      });
      this.fastLink = fast;
      const clear = () => {
        if (this.fastLink === fast) this.fastLink = null;
      };
      fast.on('close', clear);
      fast.on('error', clear);
      fast.on('data', (raw) => {
        if (raw === '~' || this.readyState !== 1) return;
        try {
          const packet = unpack(raw, this.id, this.code);
          if (fastEvents.has(packet.type)) this.message(JSON.stringify(packet));
        } catch {}
      });
    } catch {}
  }
  join(link) {
    this.watch(link);
    this.link = link;
    link.on('open', () => {
      if (this.link !== link) return;
      this.open();
    });
    link.on('error', () => {
      if (this.link !== link) return;
      this.fail('Peer connection failed. Check your network and try again.');
    });
    link.on('close', () => {
      if (this.link !== link) return;
      this.close();
    });
    link.on('data', (raw) => {
      if (this.link !== link || raw === '~') return;
      try {
        const packet = unpack(raw, this.id, this.code);
        if (packet.type === 'joined') {
          this.id = packet.detail.id;
          clearTimeout(this.fastTimer);
          this.fastTimer = setTimeout(() => {
            if (this.readyState === 1) this.openGuestFast();
          }, 500);
        }
        this.message(JSON.stringify(packet));
      } catch {
        this.fail('Incompatible room data. Ask the host to reload the game.');
      }
    });
  }
  async offer() {
    this.cancelOffer();
    const link = (this.offering = directLink());
    this.accept(link);
    link.on('open', () => {
      if (this.offering === link) this.offering = null;
    });
    return link.offer(this.code);
  }
  cancelOffer() {
    this.offering?.close();
    this.offering = null;
  }
  answer(reply) {
    return this.offering.accept(reply, this.code);
  }
  send(raw) {
    if (this.readyState !== 1) return;
    if (this.host) this.engine.receive(this.owner, raw);
    else if (this.link.open) {
      if (isVolatileRaw(raw)) {
        if (this.fastLink?.open) {
          const fBuf = this.fastLink.dataChannel?.bufferedAmount ?? 0;
          if (fBuf < 16384) {
            this.fastLink.send(raw);
            return;
          }
          if (raw.startsWith('{"type":"state"')) return;
        } else if (this.link.sendFast) {
          this.link.sendFast(raw);
          return;
        }
      }
      if ((this.link.dataChannel?.bufferedAmount ?? 0) > 24576 && raw.startsWith('{"type":"state"')) return;
      this.link.send(raw);
    }
  }
  fail(reason) {
    if (this.readyState === 3) return;
    this.dispatchEvent(new CustomEvent('error', { detail: reason }));
    this.close();
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    clearInterval(this.timer);
    clearTimeout(this.retry);
    clearTimeout(this.connectRetryTimer);
    clearTimeout(this.fastTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.touchWatchers.clear();
    for (const stop of this.monitors) stop();
    this.fastLink?.close();
    this.fastLink = null;
    this.link?.close();
    for (const entry of this.slotsByPeer.values()) entry.fast?.close();
    this.slotsByPeer.clear();
    for (const link of this.links) link.close();
    this.links.clear();
    this.peer?.destroy();
    this.dispatchEvent(new Event('close'));
  }
}
