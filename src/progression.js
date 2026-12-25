// Pure data definitions for Weapon Mastery Skins, Career Ranks, Combat Medals & Challenges (zero DOM dependency).
export const WEAPON_SKINS = [
  {
    id: 'ceramic',
    name: 'Aero Ceramic',
    tag: 'Standard Issue',
    requirement: null,
    swatch: ['#e6eef6', '#1a62e0', '#35ecff'],
    palette: {
      ceramic: 0xe6eef6,
      ceramicRough: 0.27,
      ceramicMetal: 0.14,
      ceramicCoat: 0.68,
      frost: 0xbdcddf,
      accent: 0x1a62e0,
      accent2: 0xf08c20,
      accent3: 0x6250d4,
      metal: 0x98a8bc,
      glowBoost: 1.0,
    },
  },
  {
    id: 'obsidian',
    name: 'Obsidian Stealth',
    tag: 'Standard Issue',
    requirement: null,
    swatch: ['#1e2532', '#3a465c', '#5ce8ff'],
    palette: {
      ceramic: 0x242c3a,
      ceramicRough: 0.3,
      ceramicMetal: 0.62,
      ceramicCoat: 0.52,
      frost: 0x3b485c,
      accent: 0x194e78,
      accent2: 0x8a5228,
      accent3: 0x3d3b72,
      metal: 0x5c6d84,
      glowBoost: 1.15,
    },
  },
  {
    id: 'solar',
    name: 'Solar Forge',
    tag: '10 Eliminations',
    requirement: { key: 'kills', target: 10, label: '10 kills' },
    swatch: ['#f59e0b', '#222836', '#ffea75'],
    palette: {
      ceramic: 0xf09226,
      ceramicRough: 0.24,
      ceramicMetal: 0.42,
      ceramicCoat: 0.78,
      frost: 0x2c3442,
      accent: 0x202632,
      accent2: 0xffc63a,
      accent3: 0xb83c18,
      metal: 0xd4a460,
      glowBoost: 1.25,
    },
  },
  {
    id: 'cryo',
    name: 'Cryo Cobalt',
    tag: '25 Eliminations',
    requirement: { key: 'kills', target: 25, label: '25 kills' },
    swatch: ['#8cf0ff', '#0d4e9c', '#ffffff'],
    palette: {
      ceramic: 0xc2ecff,
      ceramicRough: 0.2,
      ceramicMetal: 0.28,
      ceramicCoat: 0.88,
      frost: 0x62b4e6,
      accent: 0x0c4eb2,
      accent2: 0x34d0ff,
      accent3: 0x3e6ee8,
      metal: 0xb4ddf4,
      glowBoost: 1.25,
    },
  },
  {
    id: 'apex',
    name: 'Apex Sovereign',
    tag: '50 Kills / 3 Wins',
    requirement: { key: 'kills', target: 50, altKey: 'wins', altTarget: 3, label: '50K / 3W' },
    swatch: ['#ffd24c', '#181e2c', '#fff0a8'],
    palette: {
      ceramic: 0xe6b842,
      ceramicRough: 0.19,
      ceramicMetal: 0.86,
      ceramicCoat: 0.9,
      frost: 0x202634,
      accent: 0x161b26,
      accent2: 0xffdc70,
      accent3: 0xd49628,
      metal: 0xf4dc88,
      glowBoost: 1.35,
    },
  },
];

export function skinUnlocked(skin, stats = {}) {
  const req = skin?.requirement;
  if (!req) return true;
  if ((stats[req.key] || 0) >= req.target) return true;
  if (req.altKey && (stats[req.altKey] || 0) >= req.altTarget) return true;
  return false;
}

export const CAREER_RANKS = [
  { level: 1, title: 'RECRUIT', color: '#8ab4e8' },
  { level: 3, title: 'OPERATIVE', color: '#58d8ff' },
  { level: 6, title: 'VANGUARD', color: '#48ffc0' },
  { level: 10, title: 'SENTINEL', color: '#ffd04c' },
  { level: 15, title: 'PHANTOM', color: '#c48eff' },
  { level: 22, title: 'APEX LEGEND', color: '#ff6478' },
];

export function rankFor(level) {
  let current = CAREER_RANKS[0];
  for (const r of CAREER_RANKS) if (level >= r.level) current = r;
  return current;
}

export const MEDALS = {
  deadeye: {
    id: 'deadeye',
    title: 'DEADEYE',
    desc: 'Long-range headshot (28m+)',
    xp: 35,
    color: '#ffe066',
  },
  demolitionist: {
    id: 'demolitionist',
    title: 'DEMOLITIONIST',
    desc: 'Plasma frag elimination',
    xp: 40,
    color: '#46f0ff',
  },
  collateral: {
    id: 'collateral',
    title: 'COLLATERAL',
    desc: 'Multi-hit Arc Railgun pierce',
    xp: 60,
    color: '#42ffc4',
  },
  cqb: {
    id: 'cqb',
    title: 'BREACHER',
    desc: 'Close-quarters SG-9 or melee KO',
    xp: 25,
    color: '#ff9634',
  },
  airborne: {
    id: 'airborne',
    title: 'AIR SUPERIORITY',
    desc: 'Mid-air elimination',
    xp: 45,
    color: '#78e0ff',
  },
  phantom: {
    id: 'phantom',
    title: 'PHANTOM STRIKE',
    desc: 'Elimination right after Exo Dash',
    xp: 35,
    color: '#b894ff',
  },
  zonebreaker: {
    id: 'zonebreaker',
    title: 'ZONE BREAKER',
    desc: 'Captured a Control Sector',
    xp: 50,
    color: '#46ffc8',
  },
  apex: {
    id: 'apex',
    title: 'APEX SLAYER',
    desc: 'Defeated a Juggernaut unit',
    xp: 80,
    color: '#ff5c78',
  },
};

export const CHALLENGES = [
  { id: 'c-kills', label: 'Eliminations', key: 'kills', target: 100 },
  { id: 'c-heads', label: 'Precision Headshots', key: 'heads', target: 30 },
  { id: 'c-wins', label: 'Match Victories', key: 'wins', target: 10 },
  { id: 'c-frags', label: 'Plasma Frag KOs', key: 'frags', target: 15 },
  { id: 'c-rail', label: 'Arc Railgun KOs', key: 'railKills', target: 15 },
  { id: 'c-caps', label: 'Control Captures', key: 'captures', target: 10 },
];
