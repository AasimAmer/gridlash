import { createRoomEngine } from './roomEngine.js';
import { directLink } from './direct.js';
import { getIceServers } from './ice.js';
import { connectGuestRelay, openHostRelay } from './relay.js';
import { MP_MODE_IDS, WEAPON_IDS, mpModeById } from './config.js';

const prefix = 'gridlash-v1-';
const textDec = new TextDecoder();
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

function decodePayload(raw) {
  if (typeof raw === 'string') return raw;
  if (raw instanceof ArrayBuffer) return textDec.decode(new Uint8Array(raw));
  if (ArrayBuffer.isView(raw)) return textDec.decode(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
  return null;
}

// Guard RTCPeerConnection instances against:
// 1. Early addIceCandidate calls before setRemoteDescription resolves (PeerJS 1.5.5 race,
//    including when PeerJS starts setRemoteDescription before peer.on('connection') fires).
// 2. Malformed component-0 or useless link-local fe80:: candidates.
// 3. Individual incompatible candidate rejections aborting the whole connection.
function patchPeerConnection(pc) {
  if (!pc || pc.__glPatched) return;
  pc.__glPatched = true;
  const origAdd = typeof pc.addIceCandidate === 'function' ? pc.addIceCandidate.bind(pc) : null;
  const origSetRemote =
    typeof pc.setRemoteDescription === 'function' ? pc.setRemoteDescription.bind(pc) : null;
  if (!origAdd || !origSetRemote) return;

  const queue = [];
  let drainTimer = null;
  let drainStart = 0;

  const stopDrain = () => {
    if (drainTimer) {
      clearInterval(drainTimer);
      drainTimer = null;
    }
  };

  const flush = () => {
    if (!pc.remoteDescription) return;
    while (queue.length) {
      const cand = queue.shift();
      origAdd(cand).catch(() => {});
    }
    stopDrain();
  };

  const ensureDrain = () => {
    if (drainTimer || !queue.length) return;
    drainStart = Date.now();
    drainTimer = setInterval(() => {
      if (pc.remoteDescription) {
        flush();
      } else if (!queue.length || pc.signalingState === 'closed' || Date.now() - drainStart > 5000) {
        stopDrain();
      }
    }, 15);
  };

  if (typeof pc.addEventListener === 'function') {
    pc.addEventListener('signalingstatechange', () => {
      if (pc.signalingState === 'closed') stopDrain();
      else flush();
    });
  }

  pc.addIceCandidate = (cand) => {
    if (cand && typeof cand.candidate === 'string' && cand.candidate.length) {
      if (/^candidate:\S+\s+0\s+/i.test(cand.candidate)) return Promise.resolve();
      if (/\bfe80:/i.test(cand.candidate)) return Promise.resolve();
    }
    if (!pc.remoteDescription) {
      if (cand) {
        queue.push(cand);
        ensureDrain();
      }
      return Promise.resolve();
    }
    return origAdd(cand).catch(() => {});
  };

  pc.setRemoteDescription = async (desc) => {
    const res = await origSetRemote(desc);
    flush();
    return res;
  };
}

function makeNativeLink(pc, onFastData) {
  const et = new EventTarget();
  let channel = null;
  let fastChannel = null;
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    try {
      fastChannel?.close();
    } catch {}
    try {
      channel?.close();
    } catch {}
    try {
      pc.close();
    } catch {}
    et.dispatchEvent(new Event('close'));
  };

  const attach = (dc) => {
    if (closed) {
      try {
        dc.close();
      } catch {}
      return;
    }
    dc.binaryType = 'arraybuffer';
    if (dc.label === 'gridlash-v1-fast') {
      if (fastChannel) {
        try {
          dc.close();
        } catch {}
        return;
      }
      fastChannel = dc;
      dc.onclose = dc.onerror = () => {
        if (fastChannel === dc) fastChannel = null;
      };
      dc.onmessage = (e) => {
        const text = decodePayload(e.data);
        if (onFastData) onFastData(text);
        else et.dispatchEvent(new CustomEvent('data', { detail: text }));
      };
      return;
    }
    if (channel || dc.label !== 'gridlash-v1') {
      try {
        dc.close();
      } catch {}
      return;
    }
    channel = dc;
    dc.onopen = () => et.dispatchEvent(new Event('open'));
    dc.onclose = dc.onerror = close;
    dc.onmessage = (e) => et.dispatchEvent(new CustomEvent('data', { detail: decodePayload(e.data) }));
  };

  return {
    link: {
      get dataChannel() {
        return channel;
      },
      get open() {
        return !closed && channel?.readyState === 'open';
      },
      on(type, fn) {
        et.addEventListener(type, (e) => fn(e.detail));
      },
      emit(type, detail) {
        et.dispatchEvent(new CustomEvent(type, { detail }));
      },
      send(data) {
        if (!closed && channel?.readyState === 'open') channel.send(data);
      },
      sendFast(data) {
        if (!closed && fastChannel?.readyState === 'open' && fastChannel.bufferedAmount < 16384) {
          fastChannel.send(data);
        } else if (!closed && channel?.readyState === 'open') {
          channel.send(data);
        }
      },
      close,
    },
    attach,
    close,
  };
}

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

function buildRelaySnapshotPacket(bucket) {
  const out = {
    ...bucket.base,
    players: bucket.players,
    stationWait: bucket.stationWait,
    inventories: bucket.inventories,
  };
  if (bucket.hasChains) out.chains = bucket.chains;
  return JSON.stringify({ type: 'snapshot', detail: out });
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
  const text = decodePayload(raw);
  if (typeof text !== 'string' || text.length > 32768) throw Error();
  const { type, detail } = JSON.parse(text);
  if (!events.has(type) || detail == null) throw Error();
  if (type === 'snapshot') {
    const inv =
      detail.inventories && typeof detail.inventories === 'object'
        ? detail.inventories[id]
        : detail.inventory;
    if (detail.chains && typeof detail.chains === 'object' && Array.isArray(detail.chains[id])) {
      detail.chain = detail.chains[id][0];
      detail.chainLeft = detail.chains[id][1];
    }
    detail.players = detail.players.map((row) => {
      const p = Object.fromEntries(fields.map((field, i) => [field, row[i]]));
      if (p.id === id) p.inventory = inv;
      return p;
    });
    delete detail.inventory;
    delete detail.inventories;
    delete detail.chains;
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

function makeRelayLink({ brokerId, guestId, sendFn, onCloseFn }) {
  const et = new EventTarget();
  let open = true;
  const link = {
    relayed: true,
    skipKeepalive: true,
    brokerId,
    guestId,
    get open() {
      return open;
    },
    on(type, fn) {
      et.addEventListener(type, (e) => fn(e.detail));
    },
    emit(type, detail) {
      et.dispatchEvent(new CustomEvent(type, { detail }));
    },
    send(data) {
      if (open) sendFn?.(data);
    },
    close() {
      if (!open) return;
      open = false;
      onCloseFn?.();
      et.dispatchEvent(new Event('close'));
    },
  };
  return link;
}

// RoomClient uses the same event interface for WebSocket and WebRTC.
// Hosting runs the shared simulation once, regardless of the number of guests.
// Volatile state/snapshot/ping/pong frames use an unreliable unordered secondary
// DataChannel when available. Online peers blocked by Symmetric NAT / CGNAT /
// cross-OS mDNS automatically fall back to the encrypted cloud relay.
export class PeerRoom extends EventTarget {
  constructor({ type, code, lan, onReply }) {
    super();
    this.host = type === 'create';
    this.lan = !!lan;
    this.code = this.host ? hex(3) : code;
    this.guestId = this.host ? null : hex(8);
    this.sessionId = this.host ? hex(8) : null;
    this.transportMode = this.lan ? 'lan' : 'connecting';
    this.readyState = 0;
    this.links = new Set();
    this.slotsByPeer = new Map();
    this.hostRelayLinks = new Map();
    this.hostSigPcs = new Map();
    this.guestSigPc = null;
    this.relaySnapByBroker = new Map();
    this.monitors = new Set();
    this.touchWatchers = new Set();
    this.fastLink = null;
    this.fastTimer = null;
    this.connectRetryTimer = null;
    this.p2pFallbackTimer = null;
    this.hostFallbackTimer = null;
    this.retry = null;
    this.relay = null;
    this.guestRelay = null;
    this.onReply = onReply;
    this.onVisibility = () => {
      if (this.readyState === 3 || document.hidden) return;
      for (const touch of this.touchWatchers) touch();
      if (this.peer && this.peer.disconnected && !this.peer.destroyed) {
        try {
          this.peer.reconnect();
        } catch {}
      }
      this.relay?.reconnect();
      this.guestRelay?.reconnect();
    };
    this.onOnline = () => {
      if (this.readyState === 3) return;
      for (const touch of this.touchWatchers) touch();
      if (this.peer && this.peer.disconnected && !this.peer.destroyed) {
        try {
          this.peer.reconnect();
        } catch {}
      }
      this.relay?.reconnect();
      this.guestRelay?.reconnect();
    };
    document.addEventListener('visibilitychange', this.onVisibility);
    globalThis.addEventListener?.('online', this.onOnline);
    queueMicrotask(() =>
      this.begin(lan).catch(() =>
        this.fail('WebRTC could not start. Check your browser or try a different network.'),
      ),
    );
  }
  get transport() {
    if (this.lan) return 'lan';
    return this.transportMode;
  }
  emitStatus(text) {
    if (this.readyState !== 3) this.dispatchEvent(new CustomEvent('status', { detail: text }));
  }
  async begin(lan) {
    if (this.readyState !== 0) return;
    if (!lan && !navigator.onLine) return this.fail('You are offline. Choose Direct LAN for a local match.');
    if (!globalThis.RTCPeerConnection && this.lan)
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
    // Start cloud relay listener in parallel on Host so NAT-blocked peers
    // (e.g. Android/Windows <-> Mac/iOS) can always join the exact same room.
    if (this.host) {
      this.startHostRelay();
      this.hostFallbackTimer = setTimeout(() => {
        if (this.readyState === 0 && !this.engine && this.relay?.connected) this.startHost();
      }, 4000);
    }
    if (!globalThis.RTCPeerConnection) {
      if (!this.host) this.startRelayFallback('nat');
      return;
    }
    const { Peer } = await import('peerjs');
    if (this.readyState !== 0) return;
    this.register(Peer, 0);
  }
  startHostRelay() {
    if (this.relay || this.lan || !this.host || this.readyState === 3) return;
    this.relay = openHostRelay({
      code: this.code,
      sessionId: this.sessionId,
      onGuestHello: ({ guestId, peerId, brokerId }) => {
        if (this.readyState === 3) return;
        if (!this.engine) this.startHost();
        const existing = this.hostRelayLinks.get(guestId);
        if (existing && existing.open) {
          this.relay?.sendControl(brokerId, { op: 'ready', g: guestId, s: this.sessionId });
          return;
        }
        // Close any lingering unjoined WebRTC link from the same peer to avoid ghost slots.
        if (peerId) {
          const entry = this.slotsByPeer.get(peerId);
          if (entry && entry.slot && !entry.slot.roomCode) {
            try {
              entry.link.close();
            } catch {}
          }
        }
        if (this.links.size >= 10) return;
        const link = makeRelayLink({
          brokerId,
          guestId,
          onCloseFn: () => {
            if (this.hostRelayLinks.get(guestId) === link) this.hostRelayLinks.delete(guestId);
            this.relay?.removeGuest(guestId);
          },
        });
        this.hostRelayLinks.set(guestId, link);
        this.accept(link);
        link.emit('open');
        this.relay?.sendControl(brokerId, { op: 'ready', g: guestId, s: this.sessionId });
      },
      onGuestMessage: ({ guestId, state, events: evList }) => {
        if (this.readyState === 3) return;
        const link = this.hostRelayLinks.get(guestId);
        if (!link?.open) return;
        if (Array.isArray(evList)) {
          const cap = Math.min(evList.length, 24);
          for (let i = 0; i < cap; i++) {
            if (typeof evList[i] === 'string') link.emit('data', evList[i]);
          }
        }
        if (typeof state === 'string') link.emit('data', state);
      },
      onGuestBye: ({ guestId }) => {
        const link = this.hostRelayLinks.get(guestId);
        if (link) link.close();
      },
      onGuestSignal: ({ guestId, brokerId, signal }) => {
        this.handleHostSignal(guestId, brokerId, signal);
      },
    });
    this.relay.ready.then(() => {
      if (this.readyState === 0 && !this.engine && this.relay?.connected) {
        clearTimeout(this.hostFallbackTimer);
        // Wait briefly only when PeerJS is still opening, otherwise go live immediately.
        this.hostFallbackTimer = setTimeout(() => {
          if (this.readyState === 0 && !this.engine && this.relay?.connected) this.startHost();
        }, 1200);
      }
    });
  }
  queueRelaySnapshot(brokerId, detail, slot) {
    let bucket = this.relaySnapByBroker.get(brokerId);
    if (!bucket || bucket.seq !== detail.seq) {
      const base = { ...detail };
      delete base.players;
      delete base.stationWait;
      delete base.inventory;
      delete base.chain;
      delete base.chainLeft;
      bucket = {
        seq: detail.seq,
        base,
        players: detail.players.map((p) => fields.map((k) => rounded(p[k]))),
        stationWait: (detail.stationWait || []).map(rounded),
        inventories: {},
        chains: {},
        hasChains: false,
        scheduled: false,
      };
      this.relaySnapByBroker.set(brokerId, bucket);
    }
    bucket.inventories[slot.playerId] = detail.players.find((p) => p.id === slot.playerId)?.inventory;
    if (detail.remaining !== undefined) {
      bucket.hasChains = true;
      bucket.chains[slot.playerId] = [detail.chain, detail.chainLeft];
    }
    if (!bucket.scheduled) {
      bucket.scheduled = true;
      queueMicrotask(() => {
        if (this.readyState === 3) return;
        const current = this.relaySnapByBroker.get(brokerId);
        if (current !== bucket) return;
        bucket.scheduled = false;
        this.relay?.queueDownlink(brokerId, { snap: buildRelaySnapshotPacket(bucket) });
      });
    }
  }
  handleHostSignal(guestId, brokerId, signal) {
    if (this.readyState === 3 || !this.host || !globalThis.RTCPeerConnection) return;
    if (!this.engine) this.startHost();
    let entry = this.hostSigPcs.get(guestId);

    if (signal.type === 'offer' && typeof signal.sdp === 'string') {
      if (entry) {
        this.hostSigPcs.delete(guestId);
        entry.close();
      }
      if (this.links.size >= 10) return;
      const pc = new RTCPeerConnection({
        iceServers: getIceServers(false),
        iceCandidatePoolSize: 0,
      });
      patchPeerConnection(pc);
      let accepted = false;
      let slotRef = null;
      const wrapper = makeNativeLink(pc, (text) => {
        if (text === '~' || !slotRef?.roomCode || !this.links.has(wrapper.link)) return;
        if (typeof text !== 'string' || text.length > 2048) return;
        try {
          const { type } = JSON.parse(text);
          if (!fastActions.has(type)) return;
          this.engine.receive(slotRef, text);
        } catch {}
      });
      const cleanup = () => {
        if (this.hostSigPcs.get(guestId) === entry) this.hostSigPcs.delete(guestId);
      };
      entry = {
        pc,
        close: () => {
          cleanup();
          wrapper.close();
        },
      };
      this.hostSigPcs.set(guestId, entry);

      pc.onicecandidate = (e) => {
        if (this.readyState === 3 || this.hostSigPcs.get(guestId) !== entry) return;
        if (e.candidate) {
          this.relay?.sendSignal(brokerId, guestId, { cand: e.candidate.toJSON() });
        } else {
          this.relay?.sendSignal(brokerId, guestId, { end: true });
        }
      };
      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') {
          if (!accepted) entry.close();
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          if (!accepted) entry.close();
        }
      };
      pc.ondatachannel = (e) => {
        wrapper.attach(e.channel);
        if (e.channel.label === 'gridlash-v1') {
          e.channel.onopen = () => {
            if (accepted || this.readyState === 3) {
              if (this.readyState === 3) wrapper.close();
              return;
            }
            accepted = true;
            // Remove any unjoined relay placeholder for this guest before accepting native P2P.
            const relayPlaceholder = this.hostRelayLinks.get(guestId);
            if (relayPlaceholder && !relayPlaceholder.joined) {
              try {
                relayPlaceholder.close();
              } catch {}
            }
            slotRef = this.accept(wrapper.link);
            wrapper.link.emit('open');
          };
        }
      };

      pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp })
        .then(() => pc.createAnswer())
        .then((ans) => pc.setLocalDescription(ans))
        .then(() => {
          if (this.readyState === 3 || this.hostSigPcs.get(guestId) !== entry || !pc.localDescription?.sdp) {
            return;
          }
          this.relay?.sendSignal(brokerId, guestId, {
            type: 'answer',
            sdp: pc.localDescription.sdp,
          });
        })
        .catch(() => {
          if (!accepted) entry.close();
        });
      return;
    }

    if (!entry) return;
    if (signal.cand) {
      entry.pc.addIceCandidate(signal.cand).catch(() => {});
    } else if (signal.end) {
      entry.pc.addIceCandidate(null).catch(() => {});
    }
  }
  tryNativeP2p(relayHandle) {
    if (!globalThis.RTCPeerConnection || this.readyState !== 0) {
      return Promise.resolve(null);
    }
    this.emitStatus('Optimizing direct P2P connection…');
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      let pc = null;
      let wrapper = null;

      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (this.guestSigPc === pc) this.guestSigPc = null;
        if (!result) {
          try {
            wrapper?.close();
          } catch {}
          try {
            pc?.close();
          } catch {}
        }
        resolve(result);
      };

      try {
        pc = new RTCPeerConnection({
          iceServers: getIceServers(false),
          iceCandidatePoolSize: 0,
        });
        patchPeerConnection(pc);
        this.guestSigPc = pc;
        wrapper = makeNativeLink(pc, null);
      } catch {
        finish(null);
        return;
      }

      const origOnSignal = relayHandle._onSignal;
      relayHandle._onSignal = (sig) => {
        if (done || !pc) {
          origOnSignal?.(sig);
          return;
        }
        if (sig.type === 'answer' && typeof sig.sdp === 'string') {
          pc.setRemoteDescription({ type: 'answer', sdp: sig.sdp }).catch(() => finish(null));
        } else if (sig.cand) {
          pc.addIceCandidate(sig.cand).catch(() => {});
        } else if (sig.end) {
          pc.addIceCandidate(null).catch(() => {});
        }
      };

      timer = setTimeout(() => finish(null), 3500);

      pc.onicecandidate = (e) => {
        if (done || this.readyState !== 0) return;
        if (e.candidate) relayHandle.sendSignal({ cand: e.candidate.toJSON() });
        else relayHandle.sendSignal({ end: true });
      };
      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') finish(null);
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') finish(null);
      };

      try {
        const dc = pc.createDataChannel('gridlash-v1', { ordered: true });
        const fast = pc.createDataChannel('gridlash-v1-fast', { ordered: false, maxRetransmits: 0 });
        wrapper.attach(dc);
        wrapper.attach(fast);
        dc.onopen = () => {
          if (done || this.readyState !== 0) return;
          dc.onmessage = (e) => wrapper.link.emit('data', decodePayload(e.data));
          finish(wrapper.link);
        };
        pc.createOffer()
          .then((offer) => pc.setLocalDescription(offer))
          .then(() => {
            if (done || this.readyState !== 0 || !pc.localDescription?.sdp) return;
            relayHandle.sendSignal({ type: 'offer', sdp: pc.localDescription.sdp });
          })
          .catch(() => finish(null));
      } catch {
        finish(null);
      }
    });
  }
  startRelayFallback(reason) {
    if (this.readyState !== 0 || this.lan || this.host || this.transportMode !== 'connecting') return;
    this.transportMode = 'signaling';
    clearTimeout(this.p2pFallbackTimer);
    clearTimeout(this.connectRetryTimer);
    this.p2pFallbackTimer = null;
    this.connectRetryTimer = null;

    // Detach stalled WebRTC link BEFORE closing so its close event doesn't abort PeerRoom.
    const oldLink = this.link;
    this.link = null;
    try {
      oldLink?.close();
    } catch {}

    this.emitStatus(
      reason === 'lookup'
        ? 'Checking cloud relay for host…'
        : 'Optimizing direct P2P connection…',
    );

    let relayLink = null;
    let relayHandle = null;
    connectGuestRelay({
      code: this.code,
      guestId: this.guestId,
      peerId: this.peer?.id || '',
      onStatus: (text) => this.emitStatus(text),
      onSignal: (sig) => {
        relayHandle?._onSignal?.(sig);
      },
      onDownlink: ({ snap, events: evList }) => {
        if (!relayLink?.open || this.readyState === 3) return;
        if (Array.isArray(evList)) {
          for (let i = 0; i < evList.length; i++) {
            const pair = evList[i];
            if (!Array.isArray(pair) || pair.length < 2) continue;
            const [target, payload] = pair;
            if ((target === null || target === this.guestId) && typeof payload === 'string') {
              relayLink.emit('data', payload);
            }
          }
        }
        if (typeof snap === 'string') relayLink.emit('data', snap);
      },
      onHostBye: () => {
        relayLink?.close();
      },
      onClose: () => {
        relayLink?.close();
      },
    })
      .then(async (handle) => {
        if (this.readyState !== 0) {
          handle.close();
          return;
        }
        relayHandle = handle;
        this.guestRelay = handle;

        // Phase 2: Attempt clean single-PC Native WebRTC Direct P2P over encrypted WSS before falling back.
        if (globalThis.RTCPeerConnection) {
          const nativeLink = await this.tryNativeP2p(handle);
          if (this.readyState !== 0) {
            nativeLink?.close();
            handle.close();
            return;
          }
          if (nativeLink) {
            this.transportMode = 'p2p';
            this.guestRelay = null;
            handle.close();
            this.join(nativeLink);
            nativeLink.emit('open');
            return;
          }
        }

        // Phase 3: Direct P2P truly blocked — activate already-open Fast Relay immediately (0ms).
        this.transportMode = 'relay';
        this.emitStatus('Direct P2P blocked by network · Connected via Fast Relay');
        relayLink = makeRelayLink({
          brokerId: handle.brokerId,
          guestId: this.guestId,
          sendFn: (raw) => {
            if (raw.startsWith('{"type":"state"')) handle.sendVolatile(raw);
            else handle.sendReliable(raw);
          },
          onCloseFn: () => {
            if (this.guestRelay === handle) {
              this.guestRelay = null;
              handle.close();
            }
          },
        });
        this.join(relayLink);
        relayLink.emit('open');
      })
      .catch(() => {
        if (this.readyState !== 0) return;
        this.fail(
          reason === 'lookup'
            ? 'Room not found. Check the ID and make sure the host is online.'
            : 'Could not connect to room. Check your network or try Direct LAN.',
        );
      });
  }
  register(Peer, attempt) {
    const peer = (this.peer = new Peer(prefix + (this.host ? this.code : hex(12)), {
      debug: 0,
      config: {
        iceServers: getIceServers(false),
        // CRITICAL: iceCandidatePoolSize: 0 avoids Chromium's component-0 / mismatched-ufrag bug vs WebKit.
        iceCandidatePoolSize: 0,
      },
    }));
    let connectRetryCount = 0;
    const current = () => this.peer === peer && this.readyState !== 3;
    const connectToHost = (retryCount) => {
      if (!current() || this.readyState !== 0 || peer.destroyed || this.transportMode !== 'connecting') return;
      connectRetryCount = retryCount;
      const link = peer.connect(prefix + this.code, {
        serialization: 'raw',
        reliable: true,
        label: 'gridlash-v1',
      });
      if (link.peerConnection) patchPeerConnection(link.peerConnection);
      this.join(link);
      const pc = link.peerConnection;
      if (pc?.addEventListener) {
        pc.addEventListener('iceconnectionstatechange', () => {
          if (!current() || this.link !== link || this.readyState !== 0) return;
          if (pc.iceConnectionState === 'checking') {
            this.emitStatus('Negotiating peer connection…');
          } else if (pc.iceConnectionState === 'failed') {
            this.startRelayFallback('nat');
          }
        });
        pc.addEventListener('connectionstatechange', () => {
          if (!current() || this.link !== link || this.readyState !== 0) return;
          if (pc.connectionState === 'failed') {
            this.startRelayFallback('nat');
          }
        });
      }
      if (!this.p2pFallbackTimer) {
        this.p2pFallbackTimer = setTimeout(() => {
          if (current() && this.readyState === 0 && this.transportMode === 'connecting') {
            this.startRelayFallback('timeout');
          }
        }, 4200);
      }
    };
    peer.on('open', () => {
      if (!current()) return;
      if (this.readyState === 1) return;
      if (this.host) this.startHost();
      else if (this.transportMode === 'connecting') {
        this.emitStatus('Connecting to host…');
        connectToHost(0);
      }
    });
    peer.on('connection', (link) => {
      if (!current() || !this.host || !this.engine || link.serialization !== 'raw' || !link.peer.startsWith(prefix))
        return link.close();
      // Patch peerConnection synchronously before PeerJS flushes queued ICE candidates.
      if (link.peerConnection) {
        patchPeerConnection(link.peerConnection);
      } else {
        if (typeof link._negotiator?.startConnection === 'function') {
          const origStart = link._negotiator.startConnection.bind(link._negotiator);
          link._negotiator.startConnection = (...args) => {
            const res = origStart(...args);
            if (link.peerConnection) patchPeerConnection(link.peerConnection);
            return res;
          };
        }
        if (typeof link.handleMessage === 'function') {
          const origHandle = link.handleMessage.bind(link);
          link.handleMessage = (msg) => {
            if (link.peerConnection) patchPeerConnection(link.peerConnection);
            return origHandle(msg);
          };
        }
      }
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
      // Non-fatal WebRTC errors (e.g. a single rejected candidate) should not abort negotiation.
      if (e.type === 'webrtc') return;
      if (this.readyState === 1) {
        if (peer.destroyed) this.close();
        return;
      }
      if (!this.host && this.transportMode === 'relay') return;
      if (e.type === 'unavailable-id' && attempt < 3) {
        this.peer = null;
        peer.destroy();
        this.code = this.host ? hex(3) : this.code;
        this.register(Peer, attempt + 1);
        return;
      }
      if (!this.host && e.type === 'peer-unavailable') {
        if (connectRetryCount < 1) {
          const nextRetry = connectRetryCount + 1;
          this.emitStatus('Host busy or reconnecting — retrying…');
          clearTimeout(this.connectRetryTimer);
          this.connectRetryTimer = setTimeout(() => {
            if (!current() || this.readyState !== 0 || this.transportMode !== 'connecting') return;
            const old = this.link;
            this.link = null;
            try {
              old?.close();
            } catch {}
            connectToHost(nextRetry);
          }, 900);
          return;
        }
        this.startRelayFallback('lookup');
        return;
      }
      if (['network', 'socket-error', 'server-error'].includes(e.type) && this.readyState === 0) {
        if (!this.host) {
          this.startRelayFallback('broker');
          return;
        }
        if (this.relay?.connected) {
          this.startHost();
          return;
        }
        if (attempt < 2) {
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
      }
      if (this.host && this.relay?.connected) {
        this.startHost();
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
    clearTimeout(this.p2pFallbackTimer);
    this.p2pFallbackTimer = null;
    if (!this.lan && !this.host && this.transportMode === 'connecting') this.transportMode = 'p2p';
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }
  startHost() {
    if (this.engine || this.readyState === 3) return;
    clearTimeout(this.hostFallbackTimer);
    this.hostFallbackTimer = null;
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
    if (!this.lan) this.transportMode = 'p2p';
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
      const text = decodePayload(raw);
      if (text === '~' || !this.links.has(entry.link) || !entry.slot.roomCode) return;
      if (typeof text !== 'string' || text.length > 2048) return;
      try {
        const { type } = JSON.parse(text);
        if (!fastActions.has(type)) return;
        this.engine.receive(entry.slot, text);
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
        if (!link.skipKeepalive && (link.dataChannel?.bufferedAmount ?? 0) < 4096) link.send('~');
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
        if (link.relayed) {
          if (type === 'snapshot') {
            this.queueRelaySnapshot(link.brokerId, detail, slot);
          } else {
            const payload = encode(type, detail, slot.playerId);
            this.relay?.queueDownlink(link.brokerId, { event: [link.guestId, payload] });
          }
          return;
        }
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
      const text = decodePayload(raw);
      if (text === '~') return;
      if (!this.links.has(link)) return;
      try {
        if (typeof text !== 'string' || text.length > 4096) return link.close();
        const { type } = JSON.parse(text);
        if (!actions.has(type)) return link.close();
        if (type === 'leave') return link.close();
        if (!slot.roomCode && type !== 'join' && type !== 'ping') return;
        engine.receive(slot, text);
        if (slot.roomCode) {
          clearTimeout(timer);
          link.joined = true;
        }
      } catch {
        link.close();
      }
    });
    return slot;
  }
  openGuestFast() {
    if (this.lan || this.transportMode === 'relay' || !this.peer || this.peer.destroyed || this.fastLink) return;
    try {
      const fast = this.peer.connect(prefix + this.code, {
        serialization: 'raw',
        reliable: false,
        label: 'gridlash-v1-fast',
      });
      if (fast.peerConnection) patchPeerConnection(fast.peerConnection);
      this.fastLink = fast;
      const clear = () => {
        if (this.fastLink === fast) this.fastLink = null;
      };
      fast.on('close', clear);
      fast.on('error', clear);
      fast.on('data', (raw) => {
        const text = decodePayload(raw);
        if (text === '~' || this.readyState !== 1) return;
        try {
          const packet = unpack(text, this.id, this.code);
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
      if (!this.lan && !this.host && this.readyState === 0 && this.transportMode === 'connecting') {
        this.startRelayFallback('nat');
        return;
      }
      this.fail('Peer connection failed. Check your network and try again.');
    });
    link.on('close', () => {
      if (this.link !== link) return;
      if (!this.lan && !this.host && this.readyState === 0 && this.transportMode === 'connecting') {
        this.startRelayFallback('nat');
        return;
      }
      this.close();
    });
    link.on('data', (raw) => {
      if (this.link !== link) return;
      const text = decodePayload(raw);
      if (text === '~') return;
      try {
        const packet = unpack(text, this.id, this.code);
        if (packet.type === 'joined') {
          this.id = packet.detail.id;
          clearTimeout(this.fastTimer);
          if (!this.lan && this.transportMode !== 'relay') {
            this.fastTimer = setTimeout(() => {
              if (this.readyState === 1) this.openGuestFast();
            }, 500);
          }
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
    else if (this.link?.open) {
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
      if (!this.link.relayed && (this.link.dataChannel?.bufferedAmount ?? 0) > 24576 && raw.startsWith('{"type":"state"'))
        return;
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
    this.transportMode = 'closed';
    clearInterval(this.timer);
    clearTimeout(this.retry);
    clearTimeout(this.connectRetryTimer);
    clearTimeout(this.p2pFallbackTimer);
    clearTimeout(this.hostFallbackTimer);
    clearTimeout(this.fastTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    globalThis.removeEventListener?.('online', this.onOnline);
    this.touchWatchers.clear();
    for (const stop of this.monitors) stop();
    this.fastLink?.close();
    this.fastLink = null;
    const activeLink = this.link;
    this.link = null;
    activeLink?.close();
    try {
      this.guestSigPc?.close();
    } catch {}
    this.guestSigPc = null;
    for (const entry of [...this.hostSigPcs.values()]) entry.close();
    this.hostSigPcs.clear();
    this.guestRelay?.close();
    this.guestRelay = null;
    this.relay?.close();
    this.relay = null;
    this.hostRelayLinks.clear();
    this.relaySnapByBroker.clear();
    for (const entry of this.slotsByPeer.values()) entry.fast?.close();
    this.slotsByPeer.clear();
    for (const link of this.links) link.close();
    this.links.clear();
    this.peer?.destroy();
    this.dispatchEvent(new Event('close'));
  }
}
