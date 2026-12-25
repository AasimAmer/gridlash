import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRelayBatcher,
  decodeMqttPackets,
  deriveRoomCrypto,
  encodeMqttConnect,
  encodeMqttDisconnect,
  encodeMqttPingreq,
  encodeMqttPublish,
  encodeMqttSubscribe,
} from '../src/relay.js';

test('MQTT 3.1.1 encode/decode handles single, multi-packet, large (>127B), and truncated buffers', () => {
  const smallPub = encodeMqttPublish('gl2/abcd/h', '{"op":"hello"}');
  const bigText = 'X'.repeat(350);
  const bigPub = encodeMqttPublish('gl2/abcd/b', bigText);
  const connack = new Uint8Array([0x20, 0x02, 0x00, 0x00]);
  const suback = new Uint8Array([0x90, 0x03, 0x00, 0x07, 0x00]);
  const pingresp = new Uint8Array([0xd0, 0x00]);

  // Combine multiple packets into one frame
  const parts = [connack, suback, smallPub, bigPub, pingresp];
  const combined = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    combined.set(p, offset);
    offset += p.length;
  }

  const decoded = decodeMqttPackets(combined);
  assert.equal(decoded.length, 5);
  assert.deepEqual(decoded[0], { type: 2, returnCode: 0 });
  assert.deepEqual(decoded[1], { type: 9, packetId: 7 });
  assert.equal(decoded[2].type, 3);
  assert.equal(decoded[2].topic, 'gl2/abcd/h');
  assert.equal(new TextDecoder().decode(decoded[2].payload), '{"op":"hello"}');
  assert.equal(decoded[3].type, 3);
  assert.equal(decoded[3].topic, 'gl2/abcd/b');
  assert.equal(new TextDecoder().decode(decoded[3].payload), bigText);
  assert.deepEqual(decoded[4], { type: 13 });

  // Truncated buffer should stop safely without throwing
  const truncated = bigPub.subarray(0, bigPub.length - 25);
  assert.deepEqual(decodeMqttPackets(truncated), []);

  // Sanity-check control packet headers
  assert.equal(encodeMqttConnect('gl_test', 30)[0], 0x10);
  assert.equal(encodeMqttSubscribe(1, 'gl2/abcd/h')[0], 0x82);
  assert.deepEqual(encodeMqttPingreq(), new Uint8Array([0xc0, 0x00]));
  assert.deepEqual(encodeMqttDisconnect(), new Uint8Array([0xe0, 0x00]));
});

test('deriveRoomCrypto uses AES-256-GCM and rejects wrong room codes or tampered bytes', async () => {
  const roomA = await deriveRoomCrypto('a1b2c3');
  const roomB = await deriveRoomCrypto('D4E5F6');
  assert.equal(roomA.encrypted, true);
  assert.notEqual(roomA.topicHash, roomB.topicHash);
  assert.equal(roomA.hostTopic, `gl2/${roomA.topicHash}/h`);
  assert.equal(roomA.broadcastTopic, `gl2/${roomA.topicHash}/b`);

  const payload = { op: 'dl', s: 'SESS1', ev: [['g1', '{"type":"pong"}']] };
  const sealed = await roomA.seal(payload);
  assert.equal(sealed[0], 0x01);

  const opened = await roomA.open(sealed);
  assert.deepEqual(opened, payload);

  // Wrong room key fails authentication
  assert.equal(await roomB.open(sealed), null);

  // Tampered ciphertext fails authentication
  const tampered = sealed.slice();
  tampered[tampered.length - 1] ^= 0xff;
  assert.equal(await roomA.open(tampered), null);

  // Truncated buffer rejected safely
  assert.equal(await roomA.open(sealed.subarray(0, 10)), null);
});

test('createRelayBatcher enforces minIntervalMs, coalesces volatile frames, and preserves reliable order', async () => {
  const flushes = [];
  let t = 1000;
  const batcher = createRelayBatcher({
    minIntervalMs: 115,
    now: () => t,
    onFlush: (batch) => flushes.push({ t, ...batch }),
  });

  // First call flushes immediately
  batcher.setVolatile('state-1');
  assert.equal(flushes.length, 1);
  assert.equal(flushes[0].volatile, 'state-1');
  assert.deepEqual(flushes[0].events, []);

  // Rapid burst inside 115ms window coalesces volatile and preserves reliable order
  t = 1020;
  batcher.setVolatile('state-2');
  batcher.pushEvent('ev-1');
  batcher.setVolatile('state-3');
  batcher.pushEvent('ev-2');
  assert.equal(flushes.length, 1, 'must not flush before minIntervalMs');

  // Wait for scheduled timer
  await new Promise((r) => setTimeout(r, 140));
  assert.equal(flushes.length, 2);
  assert.equal(flushes[1].volatile, 'state-3');
  assert.deepEqual(flushes[1].events, ['ev-1', 'ev-2']);

  batcher.dispose();
});

test('createRelayBatcher with allowUrgent flushes critical events immediately while pacing volatile updates', async () => {
  const flushes = [];
  let t = 1000;
  const batcher = createRelayBatcher({
    minIntervalMs: 50,
    allowUrgent: true,
    minUrgentMs: 12,
    now: () => t,
    onFlush: (batch) => flushes.push({ t, ...batch }),
  });

  // First volatile flushes immediately
  batcher.setVolatile('s1');
  assert.equal(flushes.length, 1);

  // Second volatile within 50ms is held back
  t = 1015;
  batcher.setVolatile('s2');
  assert.equal(flushes.length, 1);

  // Urgent reliable event after minUrgentMs (15ms >= 12ms) flushes IMMEDIATELY and piggybacks s2!
  batcher.pushEvent('shoot-1');
  assert.equal(flushes.length, 2);
  assert.equal(flushes[1].volatile, 's2');
  assert.deepEqual(flushes[1].events, ['shoot-1']);

  // Another volatile right after is still paced at 50ms
  t = 1020;
  batcher.setVolatile('s3');
  assert.equal(flushes.length, 2);

  batcher.dispose();
});
