import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offerCode, packSdp, unpackCode } from '../src/direct.js';

const SAMPLE_SDP_OFFER = [
  'v=0',
  'o=- 2716741848355890766 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'a=extmap-allow-mixed',
  'a=msid-semantic: WMS',
  'm=application 12027 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 106.215.172.177',
  'a=candidate:3635974155 1 udp 2113937151 e4f00270-7fa5-4e9c-980e-825b0e2d1e6e.local 52750 typ host generation 0 network-cost 999',
  'a=candidate:660545964 1 udp 2113939711 07d0c19c-7835-4b63-8da6-e0d02bcf485c.local 54963 typ host generation 0 network-cost 999',
  'a=candidate:1543821801 1 udp 1677729535 106.215.172.177 12027 typ srflx raddr 0.0.0.0 rport 0 generation 0 network-cost 999',
  'a=candidate:2967778898 1 udp 1677732095 2401:4900:8fcd:1bb:4530:c4a7:64eb:70b7 54963 typ srflx raddr :: rport 0 generation 0 network-cost 999',
  'a=candidate:999 1 udp 2113937151 fe80::1 54000 typ host generation 0',
  'a=candidate:1543821801 1 udp 1677729535 106.215.172.177 12027 typ srflx raddr 0.0.0.0 rport 0 generation 0 network-cost 999',
  'a=candidate:111 1 udp 2122260223 192.168.1.42 49152 typ host generation 0',
  'a=ice-ufrag:gpAP',
  'a=ice-pwd:sPYxeWA3FTQTBugK4GLc6cXz',
  'a=ice-options:trickle',
  'a=fingerprint:sha-256 22:BE:A1:FE:7E:30:14:72:F4:C4:72:F6:A3:46:D7:F6:F1:DC:24:43:DB:E7:65:7E:36:3F:40:24:B8:47:F8:6F',
  'a=setup:actpass',
  'a=mid:0',
  'a=sctp-port:5000',
  'a=max-message-size:262144',
  '',
].join('\r\n');

const SAMPLE_SDP_ANSWER = SAMPLE_SDP_OFFER.replace('a=setup:actpass', 'a=setup:active');

test('packSdp produces compact GL2 code under 200 chars and round-trips cleanly', () => {
  const packed = packSdp(SAMPLE_SDP_OFFER, 'A1B2C3', 'offer');
  assert.ok(packed.startsWith('GL2-'), 'expected GL2- prefix');
  assert.ok(packed.length < 200, `expected compact code < 200 chars, got ${packed.length}`);

  const decoded = unpackCode(packed, 'offer');
  assert.equal(decoded.code, 'A1B2C3');
  assert.equal(decoded.type, 'offer');
  assert.ok(decoded.sdp.includes('a=ice-ufrag:gpAP\r\n'));
  assert.ok(decoded.sdp.includes('a=ice-pwd:sPYxeWA3FTQTBugK4GLc6cXz\r\n'));
  assert.ok(
    decoded.sdp.includes(
      'a=fingerprint:sha-256 22:BE:A1:FE:7E:30:14:72:F4:C4:72:F6:A3:46:D7:F6:F1:DC:24:43:DB:E7:65:7E:36:3F:40:24:B8:47:F8:6F\r\n',
    ),
  );
  assert.ok(decoded.sdp.includes('a=setup:actpass\r\n'));
  assert.ok(decoded.sdp.includes('a=mid:0\r\n'));
  assert.ok(decoded.sdp.includes('a=sctp-port:5000\r\n'));
  // IPv4 host prioritized first, then IPv4 srflx, then IPv6 srflx, then .local UUID (link-local skipped)
  assert.ok(decoded.sdp.includes('192.168.1.42 49152 typ host'));
  assert.ok(decoded.sdp.includes('106.215.172.177 12027 typ srflx raddr 0.0.0.0 rport 0'));
  assert.ok(decoded.sdp.includes('2401:4900:8fcd:1bb:4530:c4a7:64eb:70b7 54963 typ srflx raddr :: rport 0'));
  assert.ok(decoded.sdp.includes('07d0c19c-7835-4b63-8da6-e0d02bcf485c.local 54963 typ host'));
  assert.ok(!decoded.sdp.includes('fe80:'));
  const candCount = decoded.sdp.match(/^a=candidate:/gm)?.length ?? 0;
  assert.equal(candCount, 4);
});

test('offerCode extracts GL2 code wrapped in chat text or split by whitespace', () => {
  const packed = packSdp(SAMPLE_SDP_OFFER, '0F9E8D', 'offer');
  const wrapped = `Join my Gridlash LAN match!\n${packed}\nLet's play!`;
  assert.equal(offerCode(wrapped), '0F9E8D');
  const broken = packed.slice(0, 60) + '\n  ' + packed.slice(60);
  assert.equal(offerCode(broken), '0F9E8D');
});

test('unpackCode rejects mismatched offer/answer types with clear messages', () => {
  const offer = packSdp(SAMPLE_SDP_OFFER, 'ABCDEF', 'offer');
  const answer = packSdp(SAMPLE_SDP_ANSWER, 'ABCDEF', 'answer');
  assert.throws(() => unpackCode(offer, 'answer'), /host invite/i);
  assert.throws(() => unpackCode(answer, 'offer'), /guest reply/i);
  assert.equal(unpackCode(answer, 'answer').code, 'ABCDEF');
});

test('unpackCode retains legacy GL1 fallback compatibility', () => {
  const legacy = 'GL1-C0FFEE-' + Buffer.from(SAMPLE_SDP_OFFER, 'utf8').toString('base64');
  const decoded = unpackCode(legacy, 'offer');
  assert.equal(decoded.code, 'C0FFEE');
  assert.equal(decoded.type, 'offer');
  assert.ok(decoded.sdp.includes('a=setup:actpass'));
});
