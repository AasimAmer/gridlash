import { getIceServers } from './ice.js';

// Compact manual WebRTC pairing (GL2-...).
// Packs only the essential DataChannel SDP fields (room code, ufrag, pwd,
// 32-byte SHA-256 DTLS fingerprint, and up to 6 deduplicated UDP candidates)
// into a short base64url code (~115–205 chars) instead of raw SDP (~960–1,600 chars).
const SETUP_TO_CODE = { actpass: 0, active: 1, passive: 2 };
const CODE_TO_SETUP = ['actpass', 'active', 'passive'];
const TYPE_TO_CODE = { host: 0, srflx: 1, relay: 2 };
const CODE_TO_TYPE = ['host', 'srflx', 'relay'];
const BASE_PRIO = [2113937151, 1677729535, 41885439];

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const UUID_LOCAL_RE = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/i;
const CAND_RE = /^a=candidate:\S+\s+1\s+udp\s+(\d+)\s+(\S+)\s+(\d+)\s+typ\s+(host|srflx|relay)\b/i;

const textEnc = new TextEncoder();
const textDec = new TextDecoder();

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function parseIpv4(addr) {
  const m = IPV4_RE.exec(addr);
  if (!m) return null;
  const nums = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (nums.some((n) => n < 0 || n > 255)) return null;
  return nums;
}

function parseIpv6(addr) {
  if (!addr.includes(':')) return null;
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  let groups;
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length;
    if (missing < 0) return null;
    groups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const g = groups[i];
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    const val = parseInt(g, 16);
    bytes[i * 2] = (val >> 8) & 0xff;
    bytes[i * 2 + 1] = val & 0xff;
  }
  return bytes;
}

function formatIpv6(bytes) {
  const groups = [];
  for (let i = 0; i < 16; i += 2) {
    groups.push(((bytes[i] << 8) | bytes[i + 1]).toString(16));
  }
  return groups.join(':');
}

function isLinkLocalOrLoopbackV6(bytes) {
  // fe80::/10 link-local
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true;
  // ::1 loopback or :: unspecified
  let nonZero = 0;
  for (let i = 0; i < 15; i++) nonZero |= bytes[i];
  if (nonZero === 0 && (bytes[15] === 0 || bytes[15] === 1)) return true;
  return false;
}

function parseUuidLocal(addr) {
  const m = UUID_LOCAL_RE.exec(addr);
  if (!m) return null;
  const hex = m[1] + m[2] + m[3] + m[4] + m[5];
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function formatUuidLocal(bytes) {
  let h = '';
  for (let i = 0; i < 16; i++) h += bytes[i].toString(16).padStart(2, '0');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local`;
}

function candidateRank(c) {
  const v4 = parseIpv4(c.addr);
  if (v4) {
    if (c.typ === 'host') return 1;
    if (c.typ === 'srflx') return 4;
    return 5;
  }
  if (UUID_LOCAL_RE.test(c.addr) && c.typ === 'host') return 2;
  const v6 = parseIpv6(c.addr);
  if (v6) {
    if (isLinkLocalOrLoopbackV6(v6)) return 9;
    if (c.typ === 'srflx' || c.typ === 'host') return 3;
    return 5;
  }
  return 6;
}

function selectCandidates(sdp) {
  const seen = new Set();
  const list = [];
  for (const rawLine of sdp.split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = CAND_RE.exec(line);
    if (!m) continue;
    const prio = Number(m[1]);
    const addr = m[2];
    const port = Number(m[3]);
    const typ = m[4].toLowerCase();
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    const key = `${addr.toLowerCase()}:${port}:${typ}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const v6 = parseIpv6(addr);
    if (v6 && isLinkLocalOrLoopbackV6(v6)) continue;
    const entry = { prio, addr, port, typ };
    entry.rank = candidateRank(entry);
    list.push(entry);
  }
  list.sort((a, b) => a.rank - b.rank || b.prio - a.prio);
  // Deduplicate addr:port across types, keep up to 3 .local host interfaces,
  // and keep at most 1 srflx candidate per unique IPv4 address so Symmetric NAT
  // mapped ports never crowd out LAN/.local/IPv6 candidates.
  const out = [];
  const addrPort = new Set();
  const srflxV4 = new Set();
  let localCount = 0;
  for (const c of list) {
    const lower = c.addr.toLowerCase();
    const ap = `${lower}:${c.port}`;
    if (addrPort.has(ap)) continue;
    if (c.typ === 'host' && UUID_LOCAL_RE.test(c.addr)) {
      if (localCount >= 3) continue;
      localCount++;
    }
    if (c.typ === 'srflx' && parseIpv4(c.addr)) {
      if (srflxV4.has(lower)) continue;
      srflxV4.add(lower);
    }
    addrPort.add(ap);
    out.push(c);
    if (out.length >= 6) break;
  }
  return out;
}

export function packSdp(sdp, code, type) {
  const cleanCode = String(code || '').toUpperCase();
  if (!/^[A-F0-9]{6}$/.test(cleanCode)) throw Error('Invalid room code.');
  if (type !== 'offer' && type !== 'answer') throw Error('Invalid pairing type.');

  const ufragMatch = /^a=ice-ufrag:(\S+)$/m.exec(sdp);
  const pwdMatch = /^a=ice-pwd:(\S+)$/m.exec(sdp);
  const fpMatch = /^a=fingerprint:sha-256\s+([0-9A-Fa-f:]{95})$/m.exec(sdp);
  const setupMatch = /^a=setup:(actpass|active|passive)$/m.exec(sdp);
  if (!ufragMatch || !pwdMatch || !fpMatch) {
    throw Error('Incomplete WebRTC session description.');
  }

  const ufragBytes = textEnc.encode(ufragMatch[1]);
  const pwdBytes = textEnc.encode(pwdMatch[1]);
  if (ufragBytes.length > 255 || pwdBytes.length > 255) throw Error('ICE credentials too long.');

  const fpParts = fpMatch[1].split(':');
  if (fpParts.length !== 32) throw Error('Invalid DTLS fingerprint.');
  const fpBytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) fpBytes[i] = parseInt(fpParts[i], 16);

  const setup = setupMatch ? setupMatch[1] : type === 'offer' ? 'actpass' : 'active';
  const setupCode = SETUP_TO_CODE[setup] ?? 0;

  const candidates = selectCandidates(sdp);
  if (!candidates.length) {
    throw Error('No local network candidates. Check browser network permissions.');
  }

  const buf = [];
  // Bytes 0..2: 3-byte room code
  buf.push(
    parseInt(cleanCode.slice(0, 2), 16),
    parseInt(cleanCode.slice(2, 4), 16),
    parseInt(cleanCode.slice(4, 6), 16),
  );
  // Byte 3: flags
  buf.push((type === 'answer' ? 1 : 0) | (setupCode << 1) | ((candidates.length & 0x0f) << 3));
  // ufrag
  buf.push(ufragBytes.length, ...ufragBytes);
  // pwd
  buf.push(pwdBytes.length, ...pwdBytes);
  // fingerprint (32 raw bytes)
  buf.push(...fpBytes);

  // candidates
  for (const c of candidates) {
    const typeCode = TYPE_TO_CODE[c.typ] ?? 0;
    const v4 = parseIpv4(c.addr);
    if (v4) {
      buf.push((typeCode << 4) | 0, ...v4, (c.port >> 8) & 0xff, c.port & 0xff);
      continue;
    }
    const v6 = parseIpv6(c.addr);
    if (v6) {
      buf.push((typeCode << 4) | 1, ...v6, (c.port >> 8) & 0xff, c.port & 0xff);
      continue;
    }
    const uuid = parseUuidLocal(c.addr);
    if (uuid) {
      buf.push((typeCode << 4) | 2, ...uuid, (c.port >> 8) & 0xff, c.port & 0xff);
      continue;
    }
    const hostBytes = textEnc.encode(c.addr);
    if (hostBytes.length > 255) throw Error('Candidate host too long.');
    buf.push((typeCode << 4) | 3, hostBytes.length, ...hostBytes, (c.port >> 8) & 0xff, c.port & 0xff);
  }

  return 'GL2-' + bytesToBase64Url(Uint8Array.from(buf));
}

function decodeGl1(text, type) {
  const parts = /^GL1-([A-F0-9]{6})-([A-Za-z0-9+/=]{20,16384})$/.exec(text.trim());
  if (!parts) return null;
  const sdp = atob(parts[2]);
  if (
    !sdp.startsWith('v=0') ||
    !/^m=application /m.test(sdp) ||
    /^m=(?!application )/m.test(sdp) ||
    (!sdp.includes('a=setup:' + (type === 'offer' ? 'actpass' : 'active')) &&
      !(type === 'answer' && sdp.includes('a=setup:passive')))
  )
    throw Error('Check that you pasted the correct ' + type + '.');
  return { code: parts[1], sdp, type };
}

function extractGl2Payload(text) {
  const stripped = String(text || '').replace(/\s+/g, '');
  const exact = /^GL2-([A-Za-z0-9_-]{50,600})$/.exec(stripped);
  if (exact) return exact[1];
  const embedded = /GL2-([A-Za-z0-9_-]{50,600})/.exec(String(text || ''));
  return embedded ? embedded[1] : null;
}

export function unpackCode(text, type) {
  const raw = String(text || '').trim();
  const gl2 = extractGl2Payload(raw);
  if (!gl2) {
    const legacy = decodeGl1(raw, type);
    if (legacy) return legacy;
    throw Error('Paste the short Gridlash pairing code (starts with GL2-).');
  }

  let bytes;
  try {
    bytes = base64UrlToBytes(gl2);
  } catch {
    throw Error('The pairing code looks corrupted or cut off.');
  }
  if (bytes.length < 4 + 2 + 32) throw Error('The pairing code looks cut off.');

  let pos = 0;
  const code =
    bytes[pos++].toString(16).padStart(2, '0') +
    bytes[pos++].toString(16).padStart(2, '0') +
    bytes[pos++].toString(16).padStart(2, '0');
  const flags = bytes[pos++];
  const isAnswer = (flags & 1) === 1;
  const setupCode = (flags >> 1) & 0x03;
  const candCount = (flags >> 3) & 0x0f;

  if (type === 'offer' && isAnswer) {
    throw Error('That looks like a guest reply. Paste the host’s invite instead.');
  }
  if (type === 'answer' && !isAnswer) {
    throw Error('That looks like a host invite. Paste your friend’s reply instead.');
  }
  const setup = CODE_TO_SETUP[setupCode];
  if (!setup || candCount < 1) throw Error('Invalid pairing code data.');

  const uLen = bytes[pos++];
  if (pos + uLen > bytes.length) throw Error('The pairing code looks cut off.');
  const ufrag = textDec.decode(bytes.subarray(pos, pos + uLen));
  pos += uLen;

  const pLen = bytes[pos++];
  if (pos + pLen + 32 > bytes.length) throw Error('The pairing code looks cut off.');
  const pwd = textDec.decode(bytes.subarray(pos, pos + pLen));
  pos += pLen;

  const fpHex = [];
  for (let i = 0; i < 32; i++) fpHex.push(bytes[pos++].toString(16).padStart(2, '0').toUpperCase());
  const fingerprint = fpHex.join(':');

  const candLines = [];
  for (let i = 0; i < candCount; i++) {
    if (pos >= bytes.length) throw Error('The pairing code looks cut off.');
    const tag = bytes[pos++];
    const typeCode = (tag >> 4) & 0x03;
    const addrKind = tag & 0x0f;
    const typ = CODE_TO_TYPE[typeCode];
    if (!typ) throw Error('Invalid candidate in pairing code.');

    let addr;
    let isV6 = false;
    if (addrKind === 0) {
      if (pos + 6 > bytes.length) throw Error('The pairing code looks cut off.');
      addr = `${bytes[pos++]}.${bytes[pos++]}.${bytes[pos++]}.${bytes[pos++]}`;
    } else if (addrKind === 1) {
      if (pos + 18 > bytes.length) throw Error('The pairing code looks cut off.');
      addr = formatIpv6(bytes.subarray(pos, pos + 16));
      pos += 16;
      isV6 = true;
    } else if (addrKind === 2) {
      if (pos + 18 > bytes.length) throw Error('The pairing code looks cut off.');
      addr = formatUuidLocal(bytes.subarray(pos, pos + 16));
      pos += 16;
    } else if (addrKind === 3) {
      const hLen = bytes[pos++];
      if (pos + hLen + 2 > bytes.length) throw Error('The pairing code looks cut off.');
      addr = textDec.decode(bytes.subarray(pos, pos + hLen));
      pos += hLen;
    } else {
      throw Error('Invalid address kind in pairing code.');
    }

    const port = (bytes[pos++] << 8) | bytes[pos++];
    if (port < 1 || port > 65535) throw Error('Invalid port in pairing code.');
    const prio = (BASE_PRIO[typeCode] ?? BASE_PRIO[0]) - i * 100;
    const extra = typ === 'host' ? '' : isV6 ? ' raddr :: rport 0' : ' raddr 0.0.0.0 rport 0';
    candLines.push(`a=candidate:${i + 1} 1 udp ${prio} ${addr} ${port} typ ${typ}${extra} generation 0`);
  }

  const lines = [
    'v=0',
    'o=- 1 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'a=extmap-allow-mixed',
    'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    `a=ice-ufrag:${ufrag}`,
    `a=ice-pwd:${pwd}`,
    `a=fingerprint:sha-256 ${fingerprint}`,
    `a=setup:${setup}`,
    'a=mid:0',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    ...candLines,
    'a=end-of-candidates',
    '',
  ];
  return { code: code.toUpperCase(), sdp: lines.join('\r\n'), type };
}

export const offerCode = (text) => unpackCode(text, 'offer').code;

async function describe(pc, code, description, type, online) {
  await pc.setLocalDescription(description);
  if (pc.iceGatheringState !== 'complete') {
    await new Promise((resolve) => {
      let settled = false;
      let sawHost = false;
      let sawSrflx = false;
      let graceTimer = null;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        clearTimeout(graceTimer);
        pc.onicegatheringstatechange = null;
        pc.onicecandidate = null;
        resolve();
      };
      const hardTimer = setTimeout(done, online ? 3000 : 2000);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') done();
      };
      pc.onicecandidate = (e) => {
        if (!e.candidate) return done();
        const cand = e.candidate.candidate || '';
        if (cand.includes(' typ host')) sawHost = true;
        if (cand.includes(' typ srflx')) sawSrflx = true;
        if (online && sawHost && sawSrflx && !graceTimer) {
          graceTimer = setTimeout(done, 650);
        }
      };
    });
  }
  const sdp = pc.localDescription?.sdp;
  if (!sdp?.includes('a=candidate:')) {
    throw Error('No local network candidates. Check browser network permissions.');
  }
  return packSdp(sdp, code, type);
}

// Adapt a native channel pair (reliable control + unreliable fast state)
// to the same small interface used by PeerJS.
export function directLink() {
  const iceServers = getIceServers(true);
  const online = iceServers.length > 0;
  // CRITICAL: iceCandidatePoolSize: 0 avoids Chromium's component-0 / mismatched-ufrag bug vs WebKit.
  const pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 0 });
  const events = new EventTarget();
  let channel,
    fastChannel,
    closed = false;
  function decodeData(data) {
    if (typeof data === 'string') return data;
    if (data instanceof ArrayBuffer) return textDec.decode(new Uint8Array(data));
    if (ArrayBuffer.isView(data)) return textDec.decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    return data;
  }
  function close() {
    if (closed) return;
    closed = true;
    fastChannel?.close();
    channel?.close();
    pc.close();
    events.dispatchEvent(new Event('close'));
  }
  function attach(dc) {
    if (closed) {
      dc.close();
      return;
    }
    dc.binaryType = 'arraybuffer';
    if (dc.label === 'gridlash-v1-fast') {
      if (fastChannel) {
        dc.close();
        return;
      }
      fastChannel = dc;
      dc.onclose = dc.onerror = () => {
        if (fastChannel === dc) fastChannel = null;
      };
      dc.onmessage = (e) => events.dispatchEvent(new CustomEvent('data', { detail: decodeData(e.data) }));
      return;
    }
    if (channel || dc.label !== 'gridlash-v1') {
      dc.close();
      return;
    }
    channel = dc;
    dc.onopen = () => events.dispatchEvent(new Event('open'));
    dc.onclose = dc.onerror = close;
    dc.onmessage = (e) => events.dispatchEvent(new CustomEvent('data', { detail: decodeData(e.data) }));
  }
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') {
      events.dispatchEvent(new Event('error'));
      close();
    }
  };
  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === 'failed') {
      events.dispatchEvent(new Event('error'));
      close();
    }
  };
  return {
    on(type, fn) {
      events.addEventListener(type, (e) => fn(e.detail));
    },
    get dataChannel() {
      return channel;
    },
    get open() {
      return channel?.readyState === 'open';
    },
    send(data) {
      if (channel?.readyState === 'open') channel.send(data);
    },
    sendFast(data) {
      if (fastChannel?.readyState === 'open' && fastChannel.bufferedAmount < 16384) fastChannel.send(data);
      else if (channel?.readyState === 'open') channel.send(data);
    },
    close,
    async offer(code) {
      attach(pc.createDataChannel('gridlash-v1', { ordered: true }));
      attach(pc.createDataChannel('gridlash-v1-fast', { ordered: false, maxRetransmits: 0 }));
      return describe(pc, code, await pc.createOffer(), 'offer', online);
    },
    async answer(text) {
      const offer = unpackCode(text, 'offer');
      pc.ondatachannel = (e) => attach(e.channel);
      await pc.setRemoteDescription(offer);
      return describe(pc, offer.code, await pc.createAnswer(), 'answer', online);
    },
    async accept(text, code) {
      const answer = unpackCode(text, 'answer');
      if (answer.code !== code) throw Error('This reply belongs to another room.');
      await pc.setRemoteDescription(answer);
    },
  };
}
