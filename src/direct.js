// Manual, data-only pairing. No STUN, TURN, broker or candidate trickling.
// Exchange complete session descriptions over a channel chosen by the players.
function decode(text, type) {
  const parts = /^GL1-([A-F0-9]{6})-([A-Za-z0-9+/=]{20,16384})$/.exec(text.trim());
  if (!parts) throw Error('Paste the entire Gridlash pairing text.');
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
export const offerCode = (text) => decode(text, 'offer').code;

async function describe(pc, code, description) {
  await pc.setLocalDescription(description);
  if (pc.iceGatheringState !== 'complete')
    await new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        pc.onicegatheringstatechange = null;
        resolve();
      };
      const timer = setTimeout(done, 4000);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') done();
      };
    });
  const sdp = pc.localDescription?.sdp;
  if (!sdp?.includes('a=candidate:'))
    throw Error('No local network candidates. Check browser network permissions.');
  return 'GL1-' + code + '-' + btoa(sdp);
}

// Adapt a native channel pair (reliable control + unreliable fast state)
// to the same small interface used by PeerJS.
export function directLink() {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const events = new EventTarget();
  let channel,
    fastChannel,
    closed = false;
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
    if (dc.label === 'gridlash-v1-fast') {
      if (fastChannel) {
        dc.close();
        return;
      }
      fastChannel = dc;
      dc.onclose = dc.onerror = () => {
        if (fastChannel === dc) fastChannel = null;
      };
      dc.onmessage = (e) => events.dispatchEvent(new CustomEvent('data', { detail: e.data }));
      return;
    }
    if (channel || dc.label !== 'gridlash-v1') {
      dc.close();
      return;
    }
    channel = dc;
    dc.onopen = () => events.dispatchEvent(new Event('open'));
    dc.onclose = dc.onerror = close;
    dc.onmessage = (e) => events.dispatchEvent(new CustomEvent('data', { detail: e.data }));
  }
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') close();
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
      channel.send(data);
    },
    sendFast(data) {
      if (fastChannel?.readyState === 'open' && fastChannel.bufferedAmount < 16384) fastChannel.send(data);
      else if (channel?.readyState === 'open') channel.send(data);
    },
    close,
    async offer(code) {
      attach(pc.createDataChannel('gridlash-v1', { ordered: true }));
      attach(pc.createDataChannel('gridlash-v1-fast', { ordered: false, maxRetransmits: 0 }));
      return describe(pc, code, await pc.createOffer());
    },
    async answer(text) {
      const offer = decode(text, 'offer');
      pc.ondatachannel = (e) => attach(e.channel);
      await pc.setRemoteDescription(offer);
      return describe(pc, offer.code, await pc.createAnswer());
    },
    async accept(text, code) {
      const answer = decode(text, 'answer');
      if (answer.code !== code) throw Error('This reply belongs to another room.');
      await pc.setRemoteDescription(answer);
    },
  };
}
