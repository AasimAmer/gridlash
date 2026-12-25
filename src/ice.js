// Verified-live public STUN servers (PeerJS 1.5.5 defaults reference dead TURN hosts).
export const STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.nextcloud.com:443' },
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
