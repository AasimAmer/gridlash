// Zero-dependency MQTT 3.1.1 over WSS fallback relay with AES-256-GCM encryption.
// Used ONLY for online rooms when direct WebRTC P2P is blocked by Symmetric NAT,
// CGNAT, or cross-OS mDNS boundaries. Direct LAN never imports or opens a relay.

export const RELAY_BROKERS = [
  // CRITICAL: Omit subprotocol for HiveMQ — Chrome times out if ['mqtt'] is passed,
  // while omitting it works reliably on both Chromium and WebKit.
  // HiveMQ handles 20 Hz bidirectional traffic with 100% delivery & lower RTT than EMQX.
  {
    id: 'hivemq',
    url: 'wss://broker.hivemq.com:8884/mqtt',
    protocols: undefined,
    minIntervalMs: 50,
    allowUrgent: true,
  },
  {
    id: 'emqx',
    url: 'wss://broker.emqx.io:8084/mqtt',
    protocols: ['mqtt'],
    minIntervalMs: 115,
    allowUrgent: false,
  },
];

const textEnc = new TextEncoder();
const textDec = new TextDecoder();

function encodeVarLen(n) {
  const out = [];
  let val = Math.max(0, n | 0);
  do {
    let b = val % 128;
    val = Math.floor(val / 128);
    if (val > 0) b |= 0x80;
    out.push(b);
  } while (val > 0);
  return out;
}

function encodeUtf8(str) {
  const bytes = textEnc.encode(String(str));
  const out = new Uint8Array(2 + bytes.length);
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

function concatBytes(...parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return textEnc.encode(String(input));
}

function toHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function fnv1aHex(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function randomId(prefix = 'gl_') {
  const bytes = new Uint8Array(6);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = (Math.random() * 256) | 0;
  return prefix + toHex(bytes);
}

// --- Pure MQTT 3.1.1 wire helpers (exported for unit tests) ---

export function encodeMqttConnect(clientId, keepAliveSec = 30) {
  const ka = Math.max(5, Math.min(65535, keepAliveSec | 0));
  // Protocol Name "MQTT", Level 4 (3.1.1), Flags 0x02 (Clean Session)
  const vh = new Uint8Array([0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, 0x02, (ka >> 8) & 0xff, ka & 0xff]);
  const body = concatBytes(vh, encodeUtf8(clientId));
  return concatBytes(new Uint8Array([0x10, ...encodeVarLen(body.length)]), body);
}

export function encodeMqttSubscribe(packetId, topic) {
  const id = packetId & 0xffff;
  const body = concatBytes(new Uint8Array([(id >> 8) & 0xff, id & 0xff]), encodeUtf8(topic), new Uint8Array([0x00]));
  return concatBytes(new Uint8Array([0x82, ...encodeVarLen(body.length)]), body);
}

export function encodeMqttPublish(topic, payload) {
  const body = concatBytes(encodeUtf8(topic), toBytes(payload));
  return concatBytes(new Uint8Array([0x30, ...encodeVarLen(body.length)]), body);
}

export function encodeMqttPingreq() {
  return new Uint8Array([0xc0, 0x00]);
}

export function encodeMqttDisconnect() {
  return new Uint8Array([0xe0, 0x00]);
}

export function decodeMqttPackets(buffer) {
  const buf = toBytes(buffer);
  const packets = [];
  let i = 0;
  while (i < buf.length) {
    if (i + 1 >= buf.length) break;
    const header = buf[i];
    const type = (header >> 4) & 0x0f;
    const flags = header & 0x0f;

    let pos = i + 1;
    let remLen = 0;
    let mult = 1;
    let validLen = false;
    let shifts = 0;
    while (pos < buf.length && shifts < 4) {
      const byte = buf[pos++];
      remLen += (byte & 0x7f) * mult;
      if ((byte & 0x80) === 0) {
        validLen = true;
        break;
      }
      mult *= 128;
      shifts++;
    }
    if (!validLen || pos + remLen > buf.length) break;

    const end = pos + remLen;
    if (type === 2) {
      // CONNACK: [sessionPresent, returnCode]
      const returnCode = remLen >= 2 ? buf[pos + 1] : 0xff;
      packets.push({ type, returnCode });
    } else if (type === 9) {
      // SUBACK: [pktIdHi, pktIdLo, ...returnCodes]
      const packetId = remLen >= 2 ? (buf[pos] << 8) | buf[pos + 1] : 0;
      packets.push({ type, packetId });
    } else if (type === 3) {
      // PUBLISH
      if (remLen < 2) break;
      const tLen = (buf[pos] << 8) | buf[pos + 1];
      const topicStart = pos + 2;
      const topicEnd = topicStart + tLen;
      if (topicEnd > end) break;
      const topic = textDec.decode(buf.subarray(topicStart, topicEnd));
      const qos = (flags >> 1) & 0x03;
      const payloadStart = topicEnd + (qos > 0 ? 2 : 0);
      if (payloadStart > end) break;
      const payload = buf.slice(payloadStart, end);
      packets.push({ type, topic, payload });
    } else if (type === 13) {
      // PINGRESP
      packets.push({ type });
    } else {
      packets.push({ type });
    }
    i = end;
  }
  return packets;
}

// --- Room crypto & topic isolation ---

export async function deriveRoomCrypto(code) {
  const cleanCode = String(code || '')
    .trim()
    .toUpperCase();
  const subtle = globalThis.crypto?.subtle;
  if (subtle && globalThis.crypto?.getRandomValues) {
    const [topicDigest, keyDigest] = await Promise.all([
      subtle.digest('SHA-256', textEnc.encode('gridlash-topic-v2:' + cleanCode)),
      subtle.digest('SHA-256', textEnc.encode('gridlash-relay-v2:' + cleanCode)),
    ]);
    const topicHash = toHex(new Uint8Array(topicDigest)).slice(0, 16);
    const aesKey = await subtle.importKey('raw', keyDigest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return {
      encrypted: true,
      topicHash,
      hostTopic: `gl2/${topicHash}/h`,
      broadcastTopic: `gl2/${topicHash}/b`,
      async seal(obj) {
        const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
        const plaintext = textEnc.encode(JSON.stringify(obj));
        const cipher = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext));
        const out = new Uint8Array(1 + 12 + cipher.length);
        out[0] = 0x01;
        out.set(iv, 1);
        out.set(cipher, 13);
        return out;
      },
      async open(raw) {
        const bytes = toBytes(raw);
        if (bytes.length < 1 + 12 + 16 || bytes[0] !== 0x01) return null;
        try {
          const iv = bytes.subarray(1, 13);
          const cipher = bytes.subarray(13);
          const plain = await subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, cipher);
          const parsed = JSON.parse(textDec.decode(plain));
          return parsed && typeof parsed === 'object' ? parsed : null;
        } catch {
          return null;
        }
      },
    };
  }

  // Fallback only for insecure plain-HTTP LAN dev origins where WebCrypto subtle is absent.
  const topicHash = fnv1aHex('gridlash-topic-v2:' + cleanCode);
  return {
    encrypted: false,
    topicHash,
    hostTopic: `gl2/${topicHash}/h`,
    broadcastTopic: `gl2/${topicHash}/b`,
    async seal(obj) {
      return textEnc.encode(JSON.stringify(obj));
    },
    async open(raw) {
      const bytes = toBytes(raw);
      if (!bytes.length || bytes[0] !== 0x7b) return null;
      try {
        const parsed = JSON.parse(textDec.decode(bytes));
        return parsed && typeof parsed === 'object' ? parsed : null;
      } catch {
        return null;
      }
    },
  };
}

// --- Token-bucket batcher (keeps EMQX traffic safely under 10 msg/sec/client) ---

export function createRelayBatcher({
  minIntervalMs = 115,
  allowUrgent = false,
  minUrgentMs = 12,
  onFlush,
  now = () => Date.now(),
}) {
  let lastFlush = -Infinity;
  let timer = null;
  let hasVolatile = false;
  let pendingVolatile = undefined;
  let pendingEvents = [];
  let disposed = false;

  const flush = () => {
    if (disposed) return;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!hasVolatile && pendingEvents.length === 0) return;
    lastFlush = now();
    const vol = hasVolatile ? pendingVolatile : undefined;
    const evs = pendingEvents;
    hasVolatile = false;
    pendingVolatile = undefined;
    pendingEvents = [];
    onFlush({ volatile: vol, events: evs });
  };

  const schedule = (urgent = false) => {
    if (disposed) return;
    const elapsed = now() - lastFlush;
    const gap = urgent && allowUrgent ? minUrgentMs : minIntervalMs;
    if (elapsed >= gap) {
      flush();
    } else if (urgent && allowUrgent) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      timer = setTimeout(flush, Math.max(1, gap - elapsed));
    } else if (!timer) {
      timer = setTimeout(flush, Math.max(1, gap - elapsed));
    }
  };

  return {
    setVolatile(val) {
      if (disposed) return;
      hasVolatile = true;
      pendingVolatile = val;
      schedule(false);
    },
    pushEvent(ev) {
      if (disposed) return;
      pendingEvents.push(ev);
      schedule(true);
    },
    flush,
    clear() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      hasVolatile = false;
      pendingVolatile = undefined;
      pendingEvents = [];
    },
    dispose() {
      disposed = true;
      this.clear();
    },
  };
}

// --- Low-level single MQTT-over-WSS client ---

function openMqttSocket({ broker, subscribeTopic, timeoutMs = 4500, onMessage, onSubAck, onClose }) {
  return new Promise((resolve, reject) => {
    let ws;
    let settled = false;
    let closed = false;
    let pingTimer = null;
    let subFallbackTimer = null;
    let pktId = 1;
    let subAcked = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(connectTimer);
      clearTimeout(subFallbackTimer);
      clearInterval(pingTimer);
      try {
        ws?.close();
      } catch {}
      reject(err);
    };

    const connectTimer = setTimeout(() => fail(new Error('Relay broker timed out.')), timeoutMs);

    try {
      ws = broker.protocols ? new WebSocket(broker.url, broker.protocols) : new WebSocket(broker.url);
    } catch (err) {
      fail(err);
      return;
    }
    ws.binaryType = 'arraybuffer';

    const sendRaw = (bytes) => {
      if (closed || ws.readyState !== 1) return false;
      try {
        ws.send(bytes);
        return true;
      } catch {
        return false;
      }
    };

    const handle = {
      brokerId: broker.id,
      get open() {
        return !closed && ws.readyState === 1;
      },
      get bufferedAmount() {
        return ws.bufferedAmount || 0;
      },
      publish(topic, bytes) {
        return sendRaw(encodeMqttPublish(topic, bytes));
      },
      close() {
        if (closed) return;
        closed = true;
        clearTimeout(connectTimer);
        clearTimeout(subFallbackTimer);
        clearInterval(pingTimer);
        try {
          if (ws.readyState === 1) ws.send(encodeMqttDisconnect());
        } catch {}
        try {
          ws.close();
        } catch {}
      },
    };

    ws.onopen = () => {
      if (closed) return;
      sendRaw(encodeMqttConnect(randomId('gl_'), 30));
    };

    ws.onerror = () => {
      if (!settled) fail(new Error('Relay WebSocket error.'));
    };

    ws.onclose = () => {
      const wasSettled = settled;
      clearTimeout(connectTimer);
      clearTimeout(subFallbackTimer);
      clearInterval(pingTimer);
      if (!closed) {
        closed = true;
        if (!wasSettled) fail(new Error('Relay socket closed.'));
        else onClose?.();
      }
    };

    ws.onmessage = (ev) => {
      if (closed) return;
      let packets;
      try {
        packets = decodeMqttPackets(ev.data);
      } catch {
        return;
      }
      for (const pkt of packets) {
        if (pkt.type === 2) {
          if (pkt.returnCode !== 0) {
            fail(new Error('Relay broker rejected connection.'));
            return;
          }
          clearTimeout(connectTimer);
          pingTimer = setInterval(() => {
            sendRaw(encodeMqttPingreq());
          }, 20000);
          if (subscribeTopic) {
            sendRaw(encodeMqttSubscribe(pktId++, subscribeTopic));
            subFallbackTimer = setTimeout(() => {
              if (!subAcked && !closed) {
                subAcked = true;
                onSubAck?.(handle);
              }
            }, 800);
          }
          if (!settled) {
            settled = true;
            resolve(handle);
          }
        } else if (pkt.type === 9) {
          if (!subAcked) {
            subAcked = true;
            clearTimeout(subFallbackTimer);
            onSubAck?.(handle);
          }
        } else if (pkt.type === 3 && pkt.topic && pkt.payload) {
          onMessage?.(pkt.topic, pkt.payload);
        }
      }
    };
  });
}

// --- Host Relay Adapter ---

export function openHostRelay({ code, sessionId, onGuestHello, onGuestMessage, onGuestBye, onGuestSignal }) {
  let closed = false;
  let resolveReady;
  let readyResolved = false;
  const ready = new Promise((res) => {
    resolveReady = res;
  });
  const markReady = () => {
    if (!readyResolved) {
      readyResolved = true;
      resolveReady(true);
    }
  };

  const brokers = new Map(); // id -> { spec, sock, connecting, backoff, timer, batcher }
  const guestBroker = new Map(); // guestId -> brokerId
  let cryptoCtx = null;

  const init = deriveRoomCrypto(code).then((ctx) => {
    cryptoCtx = ctx;
    if (closed) return;
    for (const spec of RELAY_BROKERS) connectBroker(spec);
  });

  function publishSealed(brokerId, obj) {
    const entry = brokers.get(brokerId);
    if (closed || !cryptoCtx || !entry?.sock?.open) return;
    if (entry.sock.bufferedAmount > 131072) return;
    cryptoCtx
      .seal(obj)
      .then((bytes) => {
        if (!closed && entry.sock?.open) entry.sock.publish(cryptoCtx.broadcastTopic, bytes);
      })
      .catch(() => {});
  }

  function makeEntry(spec) {
    const existing = brokers.get(spec.id);
    if (existing) return existing;
    const batcher = createRelayBatcher({
      minIntervalMs: spec.minIntervalMs ?? 115,
      allowUrgent: !!spec.allowUrgent,
      onFlush({ volatile, events }) {
        const entry = brokers.get(spec.id);
        if (closed || !entry?.sock?.open) return;
        const msg = { op: 'dl', s: sessionId };
        if (volatile !== undefined) msg.snap = volatile;
        if (events.length) msg.ev = events;
        publishSealed(spec.id, msg);
      },
    });
    const entry = { spec, sock: null, connecting: false, backoff: 1500, timer: null, batcher };
    brokers.set(spec.id, entry);
    return entry;
  }

  function scheduleReconnect(entry) {
    if (closed || entry.timer) return;
    const wait = entry.backoff;
    entry.backoff = Math.min(6000, Math.round(entry.backoff * 1.8));
    entry.timer = setTimeout(() => {
      entry.timer = null;
      if (!closed && !entry.sock?.open) connectBroker(entry.spec);
    }, wait);
  }

  function connectBroker(spec) {
    if (closed || !cryptoCtx) return;
    const entry = makeEntry(spec);
    if (entry.connecting || entry.sock?.open) return;
    entry.connecting = true;
    clearTimeout(entry.timer);
    entry.timer = null;

    openMqttSocket({
      broker: spec,
      subscribeTopic: cryptoCtx.hostTopic,
      timeoutMs: 5000,
      onMessage: async (topic, payload) => {
        if (closed || topic !== cryptoCtx.hostTopic) return;
        const m = await cryptoCtx.open(payload);
        if (closed || !m || typeof m.op !== 'string') return;
        if (m.op === 'hello' && typeof m.g === 'string' && m.g.length <= 48) {
          guestBroker.set(m.g, spec.id);
          onGuestHello?.({
            guestId: m.g,
            peerId: typeof m.p === 'string' ? m.p : '',
            brokerId: spec.id,
          });
        } else if (m.op === 'ul' && m.s === sessionId && typeof m.f === 'string') {
          guestBroker.set(m.f, spec.id);
          onGuestMessage?.({
            guestId: m.f,
            state: typeof m.st === 'string' ? m.st : undefined,
            events: Array.isArray(m.ev) ? m.ev : undefined,
            brokerId: spec.id,
          });
        } else if (
          m.op === 'sig' &&
          m.s === sessionId &&
          typeof m.g === 'string' &&
          m.g.length <= 48 &&
          m.d &&
          typeof m.d === 'object'
        ) {
          guestBroker.set(m.g, spec.id);
          onGuestSignal?.({
            guestId: m.g,
            brokerId: spec.id,
            signal: m.d,
          });
        } else if (m.op === 'bye' && m.s === sessionId && typeof m.g === 'string') {
          guestBroker.delete(m.g);
          onGuestBye?.({ guestId: m.g, brokerId: spec.id });
        }
      },
      onClose: () => {
        entry.sock = null;
        entry.connecting = false;
        scheduleReconnect(entry);
      },
    })
      .then((sock) => {
        entry.connecting = false;
        if (closed) {
          sock.close();
          return;
        }
        entry.sock = sock;
        entry.backoff = 1500;
        markReady();
      })
      .catch(() => {
        entry.connecting = false;
        entry.sock = null;
        scheduleReconnect(entry);
      });
  }

  return {
    ready,
    get connected() {
      for (const entry of brokers.values()) if (entry.sock?.open) return true;
      return false;
    },
    sendControl(brokerId, msg) {
      publishSealed(brokerId, msg);
    },
    sendSignal(brokerId, guestId, signal) {
      publishSealed(brokerId, { op: 'sig', g: guestId, s: sessionId, d: signal });
    },
    queueDownlink(brokerId, { snap, event }) {
      const entry = brokers.get(brokerId);
      if (closed || !entry) return;
      if (snap !== undefined) entry.batcher.setVolatile(snap);
      if (event !== undefined) entry.batcher.pushEvent(event);
    },
    removeGuest(guestId) {
      guestBroker.delete(guestId);
    },
    reconnect() {
      if (closed) return;
      init.then(() => {
        if (closed || !cryptoCtx) return;
        for (const spec of RELAY_BROKERS) {
          const entry = brokers.get(spec.id);
          if (!entry?.sock?.open && !entry?.connecting) {
            entry && (entry.backoff = 1500);
            connectBroker(spec);
          }
        }
      });
    },
    close() {
      if (closed) return;
      closed = true;
      markReady();
      for (const entry of brokers.values()) {
        clearTimeout(entry.timer);
        entry.timer = null;
        entry.batcher.dispose();
        const sock = entry.sock;
        entry.sock = null;
        if (sock?.open && cryptoCtx) {
          cryptoCtx
            .seal({ op: 'host_bye', s: sessionId })
            .then((bytes) => {
              sock.publish(cryptoCtx.broadcastTopic, bytes);
              setTimeout(() => sock.close(), 40);
            })
            .catch(() => sock.close());
        } else {
          sock?.close();
        }
      }
      guestBroker.clear();
    },
  };
}

// --- Guest Relay Adapter ---

export async function connectGuestRelay({
  code,
  guestId,
  peerId,
  onStatus,
  onDownlink,
  onHostBye,
  onClose,
  onSignal,
}) {
  const cryptoCtx = await deriveRoomCrypto(code);
  let cancelled = false;
  let activeSock = null;
  let activeBroker = null;
  let sessionId = null;
  let batcher = null;
  let reconnecting = false;
  let reconnectAttempts = 0;
  let reconnectTimer = null;

  const publishHost = (sock, obj) => {
    if (!sock?.open) return;
    cryptoCtx
      .seal(obj)
      .then((bytes) => {
        if (sock.open) sock.publish(cryptoCtx.hostTopic, bytes);
      })
      .catch(() => {});
  };

  function setupHandle(broker, sock, boundSession) {
    activeBroker = broker;
    activeSock = sock;
    sessionId = boundSession;
    batcher = createRelayBatcher({
      minIntervalMs: broker.minIntervalMs ?? 115,
      allowUrgent: !!broker.allowUrgent,
      onFlush({ volatile, events }) {
        if (cancelled || !activeSock?.open) return;
        const msg = { op: 'ul', s: sessionId, f: guestId };
        if (volatile !== undefined) msg.st = volatile;
        if (events.length) msg.ev = events;
        publishHost(activeSock, msg);
      },
    });

    const handle = {
      brokerId: broker.id,
      get open() {
        return !cancelled && !!activeSock?.open;
      },
      sendVolatile(raw) {
        if (!cancelled) batcher.setVolatile(raw);
      },
      sendReliable(raw) {
        if (!cancelled) batcher.pushEvent(raw);
      },
      sendSignal(signal) {
        if (!cancelled && activeSock?.open) {
          publishHost(activeSock, { op: 'sig', g: guestId, s: sessionId, d: signal });
        }
      },
      reconnect() {
        if (cancelled || activeSock?.open || reconnecting) return;
        reconnecting = true;
        clearTimeout(reconnectTimer);
        openMqttSocket({
          broker: activeBroker,
          subscribeTopic: cryptoCtx.broadcastTopic,
          timeoutMs: 4500,
          onMessage: handleMessage,
          onClose: handleUnexpectedClose,
        })
          .then((newSock) => {
            reconnecting = false;
            if (cancelled) {
              newSock.close();
              return;
            }
            activeSock = newSock;
            reconnectAttempts = 0;
          })
          .catch(() => {
            reconnecting = false;
            handleUnexpectedClose();
          });
      },
      close() {
        if (cancelled) return;
        cancelled = true;
        clearTimeout(reconnectTimer);
        batcher?.dispose();
        const s = activeSock;
        activeSock = null;
        if (s?.open && sessionId) {
          cryptoCtx
            .seal({ op: 'bye', s: sessionId, g: guestId })
            .then((bytes) => {
              s.publish(cryptoCtx.hostTopic, bytes);
              setTimeout(() => s.close(), 40);
            })
            .catch(() => s.close());
        } else {
          s?.close();
        }
      },
    };
    return handle;
  }

  let handleMessage = () => {};
  let handleUnexpectedClose = () => {
    if (cancelled) return;
    activeSock = null;
    if (reconnectAttempts >= 5) {
      cancelled = true;
      batcher?.dispose();
      onClose?.();
      return;
    }
    const wait = Math.min(5000, 1000 * Math.pow(1.6, reconnectAttempts++));
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      if (cancelled || activeSock?.open) return;
      reconnecting = true;
      openMqttSocket({
        broker: activeBroker,
        subscribeTopic: cryptoCtx.broadcastTopic,
        timeoutMs: 4500,
        onMessage: handleMessage,
        onClose: handleUnexpectedClose,
      })
        .then((newSock) => {
          reconnecting = false;
          if (cancelled) {
            newSock.close();
            return;
          }
          activeSock = newSock;
          reconnectAttempts = 0;
        })
        .catch(() => {
          reconnecting = false;
          handleUnexpectedClose();
        });
    }, wait);
  };

  async function tryBroker(broker) {
    return new Promise((resolve, reject) => {
      let done = false;
      let sock = null;
      let retryTimer = null;
      let probeTimer = null;
      let attempts = 0;

      const finish = (err, val) => {
        if (done) return;
        done = true;
        clearTimeout(retryTimer);
        clearTimeout(probeTimer);
        if (err) {
          sock?.close();
          reject(err);
        } else {
          resolve(val);
        }
      };

      const sendHello = () => {
        if (done || cancelled || !sock?.open) return;
        attempts++;
        publishHost(sock, { op: 'hello', g: guestId, p: peerId || '' });
        if (attempts < 3) retryTimer = setTimeout(sendHello, 1100);
      };

      probeTimer = setTimeout(() => finish(new Error('No host reply on relay.')), 3600);

      const onMsg = async (topic, payload) => {
        if (topic !== cryptoCtx.broadcastTopic) return;
        const m = await cryptoCtx.open(payload);
        if (!m || typeof m.op !== 'string') return;
        if (!done) {
          if (m.op === 'ready' && m.g === guestId && typeof m.s === 'string') {
            handleMessage = async (t2, p2) => {
              if (cancelled || t2 !== cryptoCtx.broadcastTopic) return;
              const msg = await cryptoCtx.open(p2);
              if (cancelled || !msg || msg.s !== sessionId) return;
              if (msg.op === 'dl') onDownlink?.({ snap: msg.snap, events: msg.ev });
              else if (msg.op === 'sig' && msg.g === guestId && msg.d && typeof msg.d === 'object') {
                onSignal?.(msg.d);
              } else if (msg.op === 'host_bye') {
                cancelled = true;
                clearTimeout(reconnectTimer);
                batcher?.dispose();
                activeSock?.close();
                activeSock = null;
                onHostBye?.();
              }
            };
            const handle = setupHandle(broker, sock, m.s);
            finish(null, handle);
          }
          return;
        }
        handleMessage(topic, payload);
      };

      openMqttSocket({
        broker,
        subscribeTopic: cryptoCtx.broadcastTopic,
        timeoutMs: 4000,
        onMessage: onMsg,
        onSubAck: () => {
          sendHello();
        },
        onClose: () => {
          if (!done) finish(new Error('Relay closed before host answered.'));
          else handleUnexpectedClose();
        },
      })
        .then((s) => {
          if (done || cancelled) {
            s.close();
            return;
          }
          sock = s;
        })
        .catch((err) => finish(err));
    });
  }

  let lastErr = new Error('Could not reach cloud relay.');
  for (let i = 0; i < RELAY_BROKERS.length; i++) {
    const broker = RELAY_BROKERS[i];
    if (i > 0) onStatus?.('Trying backup cloud relay…');
    try {
      return await tryBroker(broker);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}
