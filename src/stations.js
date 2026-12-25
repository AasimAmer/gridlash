// Both clients and the room server measure cooldowns in seconds. Positions
// are checked in 3D so a deck pickup can't be taken from its underpass.
export const COLORS = { health: '#46ffc0', speed: '#ffcf40', pad: '#b797ff' };
export const BOOST = 8;
export const NEAR = 1.05;
export const PAD_RADIUS = 1.38;
export function onStation(s, pos, r = NEAR) {
  return Math.abs(pos.y - s.y) < 0.62 && (pos.x - s.x) ** 2 + (pos.z - s.z) ** 2 < r * r;
}
export function collect(stations, ready, player, now) {
  if (!player.health) return;
  for (const [index, s] of stations.entries()) {
    if (s.kind === 'pad' || ready[index] > now || !onStation(s, player.pos ?? player)) continue;
    let amount;
    if (s.kind === 'health') {
      amount = Math.min(40, 100 - player.health);
      if (amount <= 0) continue;
      player.health += amount;
    } else {
      if (player.boostUntil > now) continue;
      amount = BOOST;
      player.boostUntil = now + BOOST;
    }
    ready[index] = now + 16;
    return { kind: s.kind, amount, index };
  }
}
