// Two fast global anycast STUN servers avoid Chromium's >=5 server discovery throttle
// and prevent Symmetric NAT from emitting 5x dead IPv4 srflx ports on Android.
export const STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

function extraIceServers() {
  const raw = import.meta.env?.VITE_ICE_SERVERS;
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s) => s && typeof s === 'object' && s.urls) : [];
  } catch {
    return [];
  }
}

export function getIceServers(forLan = false) {
  const extra = extraIceServers();
  if (forLan) {
    if (globalThis.navigator?.onLine === false) return [];
    // Use a single fast STUN server for Direct LAN so Symmetric NAT doesn't emit
    // multiple duplicate-IP ports that crowd out LAN/mDNS candidates.
    return [STUN_SERVERS[0], ...extra];
  }
  return [...STUN_SERVERS, ...extra];
}
