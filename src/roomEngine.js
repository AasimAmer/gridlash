import { collect, onStation, PAD_RADIUS } from '../src/stations.js';
import { rayBox } from '../src/surfaces.js';
import { CIRCUIT, QUICK_DRAW, WEAPONS, MP_MODE_IDS, mpGoal, mpModeById, normalizeMpMode } from '../src/config.js';
import { getMapPhysics } from '../src/maps.js';

const MAP_IDS = ['grid', 'relay', 'foundry', 'citadel'];
const MAX_PLAYERS = 8;
const HISTORY_CAP = 18;
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const vector = (v) => (Array.isArray(v) ? v : [v?.x, v?.y, v?.z]);
const validVector = (v) => v.length === 3 && v.every(finite);
const round3 = (n) => (typeof n === 'number' && !Number.isInteger(n) ? Math.round(n * 1000) / 1000 : n);

function recordHistory(p, now) {
  let hist = p.history;
  if (!hist) hist = p.history = [];
  if (hist.length < HISTORY_CAP) {
    hist.push({ t: now, x: p.x, y: p.y, z: p.z, crouched: p.crouched });
    p.historyHead = hist.length - 1;
  } else {
    const idx = ((p.historyHead ?? -1) + 1) % HISTORY_CAP;
    const slot = hist[idx];
    slot.t = now;
    slot.x = p.x;
    slot.y = p.y;
    slot.z = p.z;
    slot.crouched = p.crouched;
    p.historyHead = idx;
  }
  p.lastHistoryTime = now;
}

function sampleHistory(target, rewindTime) {
  const hist = target.history;
  if (
    !hist?.length ||
    rewindTime >= (target.lastHistoryTime ?? 0) ||
    (target.spawnedAt ?? 0) > rewindTime
  ) {
    return target;
  }
  const len = hist.length;
  const oldestIdx = len < HISTORY_CAP ? 0 : (target.historyHead + 1) % HISTORY_CAP;
  const oldest = hist[oldestIdx];
  if (rewindTime <= oldest.t) return oldest;
  let prev = oldest;
  for (let i = 1; i < len; i++) {
    const cur = hist[(oldestIdx + i) % len];
    if (cur.t >= rewindTime) {
      const span = cur.t - prev.t;
      if (span <= 0) return cur;
      const u = clamp((rewindTime - prev.t) / span, 0, 1);
      return {
        x: prev.x + (cur.x - prev.x) * u,
        y: prev.y + (cur.y - prev.y) * u,
        z: prev.z + (cur.z - prev.z) * u,
        crouched: cur.crouched,
      };
    }
    prev = cur;
  }
  return prev;
}

// One simulation for the dedicated server and browser-hosted rooms.
// Each transport supplies a connection with deliver(type, detail) and close().
export function createRoomEngine(options = {}) {
  const rooms = new Map();
  const physicsFor = options.physicsFor || getMapPhysics;
  const clock = options.clock || Date.now;
  const respawnMs = options.respawnMs ?? 3000;
  const goalFor = (mode, ffa = false) => options.scoreLimit || mpGoal(mode, ffa);

  function buildStandings(room) {
    return [...room.players.values()]
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || b.kills - a.kills || a.deaths - b.deaths)
      .map((m) => ({
        id: m.id,
        name: m.name,
        team: m.team,
        score: Math.floor(m.score ?? 0),
        kills: m.kills,
        deaths: m.deaths,
      }));
  }
  function syncFfaScores(room) {
    const sorted = buildStandings(room);
    room.scores = {
      blue: sorted[0]?.score ?? 0,
      red: sorted[1]?.score ?? 0,
      leaderId: sorted[0]?.id ?? null,
      leaderName: sorted[0]?.name ?? '',
    };
  }
  function rebalanceTeams(room) {
    const limit = room.maxPlayers / 2;
    const members = [...room.players.values()];
    let blue = 0,
      red = 0;
    for (const m of members) {
      if (m.team === 'blue' && blue < limit) blue++;
      else if (m.team === 'red' && red < limit) red++;
      else if (blue <= red && blue < limit) {
        m.team = 'blue';
        blue++;
      } else {
        m.team = 'red';
        red++;
      }
    }
  }

  function send(ws, type, detail) {
    ws.deliver(type, detail);
  }
  function broadcast(room, type, detail) {
    for (const p of room.players.values()) send(p.ws, type, detail);
  }
  function error(ws, message) {
    send(ws, 'error', message);
  }
  function publicControl(room) {
    const c = room.control;
    if (!c) return undefined;
    const out = {
      index: c.index,
      owner: c.owner,
      state: c.state,
      progress: round3(c.progress),
      timer: round3(Math.max(0, c.timer)),
      blue: round3(c.blue),
      red: round3(c.red),
    };
    if (room.ffa) {
      out.ownerId = c.ownerId || null;
      out.ownerName = c.ownerName || null;
    }
    return out;
  }
  function publicPlayer(p, includeInventory = true) {
    const out = {
      id: p.id,
      name: p.name,
      team: p.team,
      x: round3(p.x),
      y: round3(p.y),
      z: round3(p.z),
      yaw: round3(p.yaw),
      pitch: round3(p.pitch),
      weapon: p.weapon,
      health: p.health,
      boost: round3(Math.max(0, p.boostUntil - clock() / 1000)),
      kills: p.kills,
      deaths: p.deaths,
      score: round3(p.score ?? 0),
      respawnAt: p.respawnAt,
      crouched: p.crouched,
      sliding: p.sliding,
      sprint: round3(p.sprint),
      airborne: p.airborne,
      aim: round3(p.aim),
      ammo: p.inventory[p.weapon]?.ammo ?? 0,
      reserve: p.inventory[p.weapon]?.reserve ?? 0,
      reloadingUntil: p.reloadingUntil,
    };
    if (includeInventory) out.inventory = p.inventory;
    return out;
  }
  function waits(room) {
    const time = clock() / 1000;
    return room.ready?.map((t) => round3(Math.max(0, t - time))) ?? [];
  }
  function publicRoom(room) {
    const out = {
      code: room.code,
      hostId: room.hostId,
      map: room.map,
      mode: room.mode,
      ffa: !!room.ffa,
      started: room.started,
      players: [...room.players.values()].map((p) => publicPlayer(p, true)),
      scores: { ...room.scores },
      stationWait: waits(room),
      maxPlayers: room.maxPlayers,
      scoreLimit: room.scoreLimit,
      round: room.round || 1,
    };
    if (room.control) out.control = publicControl(room);
    return out;
  }
  function sendSnapshots(room, now) {
    room.snapSeq = (room.snapSeq || 0) + 1;
    const stationWait = waits(room);
    const scores = { ...room.scores };
    const control = room.control ? publicControl(room) : undefined;
    const remaining =
      room.mode === 'overdrive' && room.endsAt ? round3(Math.max(0, (room.endsAt - now) / 1000)) : undefined;
    const round = room.mode === 'survival' ? room.round || 1 : undefined;
    const members = [...room.players.values()];
    const basePlayers = members.map((p) => publicPlayer(p, false));
    for (let i = 0; i < members.length; i++) {
      const recipient = members[i];
      const players = basePlayers.slice();
      players[i] = { ...basePlayers[i], inventory: recipient.inventory };
      const detail = {
        seq: room.snapSeq,
        stationWait,
        players,
        scores,
        time: now,
      };
      if (control) detail.control = control;
      if (remaining !== undefined) {
        detail.remaining = remaining;
        detail.chain = now < (recipient.chainUntil || 0) ? recipient.chain || 0 : 0;
        detail.chainLeft = round3(Math.max(0, ((recipient.chainUntil || 0) - now) / 1000));
      }
      if (round !== undefined) detail.round = round;
      send(recipient.ws, 'snapshot', detail);
    }
  }
  function roomUpdate(room) {
    broadcast(room, 'room', publicRoom(room));
  }
  function spawn(room, p, resetStats = false) {
    const now = clock();
    if (resetStats) {
      p.kills = 0;
      p.deaths = 0;
      p.score = 0;
    }
    let candidate;
    if (room.ffa) {
      const pool = [...room.physics.spawns, ...(room.physics.botSpawns || [])];
      const others = [...room.players.values()].filter((other) => other.id !== p.id && other.health > 0);
      if (!resetStats && others.length && pool.length) {
        let best = pool[0],
          bestDist = -1;
        for (const pt of pool) {
          const minD = Math.min(...others.map((o) => Math.hypot(pt[0] - o.x, pt[2] - o.z)));
          if (minD > bestDist) {
            bestDist = minD;
            best = pt;
          }
        }
        candidate = best;
      } else {
        const allPlayers = [...room.players.values()];
        const idx = Math.max(0, allPlayers.indexOf(p));
        candidate = pool[idx % pool.length] || [0, 0, 0];
      }
      [p.x, p.y, p.z] = candidate;
      p.yaw = Math.atan2(p.x, p.z);
    } else {
      const points = p.team === 'blue' ? room.physics.spawns : room.physics.botSpawns || room.physics.spawns;
      const roster = [...room.players.values()].filter((other) => other.team === p.team);
      const index = Math.max(0, roster.indexOf(p));
      candidate = points[index % points.length] || [0, 0, 0];
      [p.x, p.y, p.z] = candidate;
      p.yaw = p.team === 'blue' ? 0 : Math.PI;
    }
    p.pitch = 0;
    p.health = 100;
    p.boostUntil = 0;
    p.launchUntil = 0;
    p.respawnAt = 0;
    p.lastState = now;
    p.spawnedAt = now;
    p.lastShot = p.lastNonBlade = -Infinity;
    p.aim = 0;
    p.weapon = room.mode === 'circuit' ? CIRCUIT[p.kills % CIRCUIT.length] : 'rifle';
    p.reloadingUntil = 0;
    p.reloadWeapon = null;
    p.crouched = false;
    p.sliding = false;
    p.sprint = 0;
    p.airborne = false;
    p.dashCharges = 2;
    p.dashRechargeAt = now;
    p.dashUntil = 0;
    p.chain = 0;
    p.chainUntil = 0;
    p.inventory = Object.fromEntries(
      Object.entries(WEAPONS).map(([id, w]) => [id, { ammo: w.mag, reserve: w.reserve }]),
    );
    p.history = [];
    p.historyHead = 0;
    recordHistory(p, now);
  }
  function leave(ws) {
    const room = rooms.get(ws.roomCode);
    if (!room) return;
    room.players.delete(ws.playerId);
    ws.roomCode = null;
    if (!room.players.size) {
      rooms.delete(room.code);
      return;
    }
    if (room.hostId === ws.playerId) room.hostId = room.players.keys().next().value;
    if (room.started && (room.ffa ? room.players.size < 2 : new Set([...room.players.values()].map((p) => p.team)).size < 2)) {
      const survivor = [...room.players.values()][0];
      finishRoom(room, survivor.team, 'opponent-left', room.ffa ? survivor : null);
      return;
    }
    roomUpdate(room);
  }
  function joinRoom(ws, room, name) {
    if (room.players.size >= room.maxPlayers)
      return error(ws, 'Room is full. Ask the host for an open slot.');
    leave(ws);
    const blueCount = [...room.players.values()].filter((p) => p.team === 'blue').length;
    const redCount = room.players.size - blueCount;
    const p = {
      id: ws.playerId,
      ws,
      name: ((typeof name === 'string' && name) || 'Operator').replace(/[<>\x00-\x1f]/g, '').slice(0, 24),
      team: blueCount <= redCount ? 'blue' : 'red',
      kills: 0,
      deaths: 0,
      score: 0,
      rtt: 0,
      lastStateSeq: 0,
    };
    // Portal guests commonly have the same default name. Keep the scoreboard
    // unambiguous without changing a player's saved profile.
    const taken = new Set([...room.players.values()].map((member) => member.name));
    const base = (p.name = p.name.trim() || 'Operator');
    for (let n = 2; taken.has(p.name); n++) p.name = base.slice(0, 21) + ' ' + n;
    room.players.set(p.id, p);
    ws.roomCode = room.code;
    spawn(room, p);
    send(ws, 'joined', { id: p.id, room: publicRoom(room) });
    roomUpdate(room);
    if (room.started) send(ws, 'started', publicRoom(room));
  }
  function initControl(room) {
    const zones = room.physics.controlZones?.length
      ? room.physics.controlZones
      : [{ x: 0, y: 0, z: 0, label: 'SECTOR A' }];
    return {
      zones,
      index: 0,
      owner: null,
      ownerId: null,
      ownerName: null,
      capturing: null,
      capturingId: null,
      state: 'neutral',
      progress: 0,
      timer: 35,
      blue: 0,
      red: 0,
    };
  }
  function finishRoom(room, winner, reason, winnerPlayer = null) {
    room.started = false;
    room.roundResetAt = 0;
    const payload = { winner, room: publicRoom(room), standings: buildStandings(room) };
    if (reason) payload.reason = reason;
    if (winnerPlayer) {
      payload.winnerId = winnerPlayer.id;
      payload.winnerName = winnerPlayer.name;
    }
    broadcast(room, 'ended', payload);
    roomUpdate(room);
  }
  function startRound(ws, room) {
    if (room.hostId !== ws.playerId) return error(ws, 'Only the host can start the match.');
    if (room.started) return;
    if (room.ffa) {
      if (room.players.size < 2) return error(ws, 'At least two players are needed to start Free For All.');
    } else if (!['blue', 'red'].every((team) => [...room.players.values()].some((p) => p.team === team))) {
      return error(ws, 'At least one player on each team is needed. Share your room code.');
    }
    const now = clock();
    room.started = true;
    room.snapSeq = 0;
    room.lastTick = now;
    room.ready = (room.physics.stations || []).map(() => 0);
    room.scores = { blue: 0, red: 0 };
    room.round = 1;
    room.roundResetAt = 0;
    room.control = room.mode === 'control' ? initControl(room) : null;
    room.endsAt = room.mode === 'overdrive' ? now + (mpModeById('overdrive').seconds || 90) * 1000 : 0;
    for (const p of room.players.values()) spawn(room, p, true);
    broadcast(room, 'started', publicRoom(room));
    roomUpdate(room);
  }
  function completeReload(p, now) {
    if (!p.reloadingUntil || now < p.reloadingUntil) return;
    const inventory = p.inventory[p.reloadWeapon],
      spec = WEAPONS[p.reloadWeapon];
    const count = Math.min(spec.mag - inventory.ammo, inventory.reserve);
    inventory.ammo += count;
    inventory.reserve -= count;
    p.reloadingUntil = 0;
    p.reloadWeapon = null;
    send(p.ws, 'ammo', { weapon: p.weapon, ...p.inventory[p.weapon], reloadingUntil: 0 });
  }
  function applyState(room, p, data, now) {
    if (!room.started || p.health <= 0) return;
    if (finite(data.seq)) {
      if (data.seq <= (p.lastStateSeq || 0)) return;
      p.lastStateSeq = data.seq;
    }
    const values = [data.x, data.y, data.z, data.yaw, data.pitch];
    if (!values.every(finite)) return;
    const elapsed = clamp(now - p.lastState, 0, 250);
    if (elapsed < 8) return;
    const x = clamp(data.x, -room.physics.bounds + 0.45, room.physics.bounds - 0.45);
    const depth = room.physics.depth ?? room.physics.bounds;
    const z = clamp(data.z, -depth + 0.45, depth - 0.45);
    const y = clamp(data.y, 0, room.physics.maxHeight ?? 3);
    const delta = [x - p.x, y - p.y, z - p.z],
      distance = Math.hypot(...delta);
    const stations = room.physics.stations || [];
    if (stations.some((s) => s.kind === 'pad' && onStation(s, p, PAD_RADIUS + 0.8)))
      p.launchUntil = now + 1400;
    const maxSpeed = p.dashUntil > now ? 23 : 15;
    const allowance = (maxSpeed * elapsed) / 1000 + 0.18;
    p.lastState = now;
    let valid =
      distance <= allowance ||
      (p.launchUntil > now &&
        Math.hypot(delta[0], delta[2]) <= allowance &&
        Math.abs(delta[1]) <= elapsed * 0.018 + 0.18) ||
      (delta[1] < 0 && Math.hypot(delta[0], delta[2]) <= allowance && -delta[1] <= elapsed * 0.018 + 0.18);
    if (valid && distance > 0.001) {
      const direction = delta.map((v) => v / distance);
      // Expand cover by player width, checking the horizontal body center.
      const origin = [p.x, p.y + 0.85, p.z];
      for (const box of room.physics.colliders) {
        const min = [box.min[0] - 0.3, box.min[1] - 0.7, box.min[2] - 0.3];
        const max = [box.max[0] + 0.3, box.max[1] + 0.7, box.max[2] + 0.3];
        const slope = box.slope && { ...box.slope, padding: 0.7 + 0.3 * Math.abs(box.slope.grade) };
        if (rayBox(origin, direction, min, max, slope) < distance - 0.01) {
          valid = false;
          break;
        }
      }
    }
    if (valid) {
      p.x = x;
      p.y = y;
      p.z = z;
      recordHistory(p, now);
      const item = collect(stations, room.ready, p, now / 1000);
      if (item) send(p.ws, 'pickup', item);
    } else send(p.ws, 'correction', publicPlayer(p, true));
    p.yaw = data.yaw % (Math.PI * 2);
    p.pitch = clamp(data.pitch, -1.5, 1.5);
    p.crouched = Boolean(data.crouched);
    p.sliding = Boolean(p.crouched && data.sliding);
    p.sprint = finite(data.sprint) ? clamp(data.sprint, 0, 1) : 0;
    p.airborne = Boolean(data.airborne);
    p.aim = finite(data.aim) ? clamp(data.aim, 0, 1) : 0;
    if (
      room.mode !== 'circuit' &&
      typeof data.weapon === 'string' &&
      Object.hasOwn(WEAPONS, data.weapon) &&
      p.weapon !== data.weapon
    ) {
      p.weapon = data.weapon;
      p.reloadingUntil = 0;
      p.reloadWeapon = null;
    }
  }
  function shoot(room, p, data, now) {
    if (!room.started || p.health <= 0) return;
    const weapon =
      typeof data.weapon === 'string' && Object.hasOwn(WEAPONS, data.weapon) ? data.weapon : null;
    if (!weapon) return;
    if (room.mode === 'circuit' && weapon !== CIRCUIT[p.kills % CIRCUIT.length]) return;
    const spec = WEAPONS[weapon],
      origin = vector(data.origin),
      direction = vector(data.direction);
    if (!validVector(origin) || !validVector(direction)) return;
    const magnitude = Math.hypot(...direction);
    if (
      magnitude < 0.9 ||
      magnitude > 1.1 ||
      Math.hypot(origin[0] - p.x, origin[1] - (p.y + (p.crouched ? 1.08 : 1.65)), origin[2] - p.z) > 0.8
    )
      return;
    for (let i = 0; i < 3; i++) direction[i] /= magnitude;
    completeReload(p, now);
    // A blade contact starts the short draw delay, not the incoming
    // weapon's full repeat timer. Keep the previous ranged cooldown too.
    const readyAt = spec.mag
      ? Math.max(p.lastNonBlade + spec.rate * 1000, p.lastShot + QUICK_DRAW * 1000)
      : p.lastShot + spec.rate * 1000;
    if (now < readyAt - 4 || p.reloadingUntil) return;
    if (spec.mag && p.inventory[weapon].ammo <= 0) return;
    p.weapon = weapon;
    p.lastShot = now;
    if (weapon !== 'knife') p.lastNonBlade = now;
    if (spec.mag) p.inventory[weapon].ammo--;
    send(p.ws, 'ammo', { weapon, ...p.inventory[weapon], reloadingUntil: p.reloadingUntil });

    const rtt = clamp(p.rtt || 0, 0, 250);
    const interpMs = clamp(finite(data.interpMs) ? data.interpMs : 0, 0, 120);
    const rewindMs = clamp(rtt * 0.5 + interpMs, 0, 250);
    const rewindTime = now - rewindMs;
    const power = spec.pierce ? clamp(finite(data.power) ? data.power : 1, 0.85, 1.25) : 1;
    const choke = spec.pellets ? clamp(finite(data.choke) ? data.choke : 0, 0, 1) : 0;

    const traceRay = (dir) => {
      let wallD = spec.range;
      for (const box of room.physics.colliders)
        wallD = Math.min(wallD, rayBox(origin, dir, box.min, box.max, box.slope));
      const hits = [];
      for (const target of room.players.values()) {
        if (target.id === p.id || target.health <= 0) continue;
        const pose = rewindMs > 0 ? sampleHistory(target, rewindTime) : target;
        const height = pose.crouched ? 0.68 : 1;
        const bodyDistance = rayBox(
          origin,
          dir,
          [pose.x - 0.32, pose.y + 0.2, pose.z - 0.32],
          [pose.x + 0.32, pose.y + 1.48 * height, pose.z + 0.32],
        );
        const headDistance = rayBox(
          origin,
          dir,
          [pose.x - 0.21, pose.y + 1.48 * height, pose.z - 0.21],
          [pose.x + 0.21, pose.y + 1.93 * height, pose.z + 0.21],
        );
        const distance = Math.min(bodyDistance, headDistance);
        if (distance < wallD) hits.push({ target, distance, headshot: headDistance < bodyDistance });
      }
      hits.sort((a, b) => a.distance - b.distance);
      return { wallD, hits };
    };
    const applyHit = (hit, headshot, dist) => {
      if (!hit || (!room.ffa && hit.team === p.team) || hit.health <= 0 || !room.started) return;
      const falloffStart = spec.pellets ? 7 + choke * 4 : 7;
      const falloffRange = spec.falloff ? (spec.pellets ? spec.falloff * (1 + choke * 0.45) : spec.falloff) : 0;
      const falloff = falloffRange ? Math.max(0.32, 1 - Math.max(0, dist - falloffStart) / falloffRange) : 1;
      const damage = Math.round(spec.damage * power * falloff * (headshot ? spec.head : 1));
      hit.health = Math.max(0, hit.health - damage);
      broadcast(room, 'damage', { id: hit.id, attackerId: p.id, health: hit.health, damage, headshot });
      if (hit.health === 0) {
        p.kills++;
        hit.deaths++;
        hit.chain = 0;
        hit.chainUntil = 0;
        hit.respawnAt = room.mode === 'survival' ? 0 : now + respawnMs;

        let nextWeapon;
        let earned;
        let won = false;
        let wipedRound = false;
        let winnerPlayer = p;
        let roundWinner = null;

        if (room.mode === 'circuit') {
          nextWeapon = CIRCUIT[p.kills % CIRCUIT.length];
          const specNext = WEAPONS[nextWeapon];
          p.inventory[nextWeapon] = { ammo: specNext.mag, reserve: specNext.reserve };
          p.weapon = nextWeapon;
          p.reloadingUntil = 0;
          p.reloadWeapon = null;
          send(p.ws, 'ammo', { weapon: nextWeapon, ...p.inventory[nextWeapon], reloadingUntil: 0 });
          if (room.ffa) {
            p.score = p.kills;
            syncFfaScores(room);
          } else {
            room.scores[p.team] = Math.max(room.scores[p.team], p.kills);
          }
          won = p.kills >= room.scoreLimit;
        } else if (room.mode === 'control') {
          if (room.ffa) {
            p.score = Math.min(room.scoreLimit, (p.score || 0) + 2);
            syncFfaScores(room);
            won = p.score >= room.scoreLimit;
          } else if (room.control) {
            room.control[p.team] = Math.min(room.scoreLimit, room.control[p.team] + 2);
            room.scores[p.team] = Math.floor(room.control[p.team]);
            won = room.control[p.team] >= room.scoreLimit;
          }
        } else if (room.mode === 'overdrive') {
          p.chain = now < (p.chainUntil || 0) ? Math.min(4, (p.chain || 0) + 1) : 1;
          p.chainUntil = now + 7000;
          const remainingSec = room.endsAt ? (room.endsAt - now) / 1000 : 90;
          const surge = remainingSec <= 15;
          earned = (headshot ? 125 : 100) * p.chain * (surge ? 2 : 1);
          if (room.ffa) {
            p.score = (p.score || 0) + earned;
            syncFfaScores(room);
          } else {
            room.scores[p.team] += earned;
          }
          if (p.chain === 4) p.boostUntil = Math.max(p.boostUntil, p.chainUntil / 1000);
        } else if (room.mode === 'survival') {
          if (room.ffa) {
            const alive = [...room.players.values()].filter((member) => member.health > 0);
            if (alive.length <= 1 && !room.roundResetAt) {
              roundWinner = alive[0] || p;
              roundWinner.score = (roundWinner.score || 0) + 1;
              syncFfaScores(room);
              if (roundWinner.score >= room.scoreLimit) {
                won = true;
                winnerPlayer = roundWinner;
              } else {
                room.roundResetAt = now + 2600;
                wipedRound = true;
              }
            }
          } else {
            const aliveEnemies = [...room.players.values()].some(
              (member) => member.team === hit.team && member.health > 0,
            );
            if (!aliveEnemies && !room.roundResetAt) {
              room.scores[p.team]++;
              if (room.scores[p.team] >= room.scoreLimit) won = true;
              else {
                room.roundResetAt = now + 2600;
                wipedRound = true;
              }
            }
          }
        } else {
          if (room.ffa) {
            p.score = p.kills;
            syncFfaScores(room);
            won = p.kills >= room.scoreLimit;
          } else {
            room.scores[p.team]++;
            won = room.scores[p.team] >= room.scoreLimit;
          }
        }

        const killPayload = {
          killerId: p.id,
          killerTeam: p.team,
          victimId: hit.id,
          killer: p.name,
          victim: hit.name,
          weapon,
          headshot,
          scores: { ...room.scores },
        };
        if (nextWeapon) killPayload.nextWeapon = nextWeapon;
        if (earned) {
          killPayload.earned = earned;
          killPayload.chain = p.chain;
        }
        broadcast(room, 'kill', killPayload);

        if (wipedRound) {
          const rw = roundWinner || p;
          const roundPayload = {
            round: room.round || 1,
            winner: rw.team,
            scores: { ...room.scores },
            nextAt: room.roundResetAt,
          };
          if (room.ffa) {
            roundPayload.winnerId = rw.id;
            roundPayload.winnerName = rw.name;
          }
          broadcast(room, 'round', roundPayload);
        }
        if (won) finishRoom(room, winnerPlayer.team, null, room.ffa ? winnerPlayer : null);
      }
    };
    if (spec.pellets) {
      const base = traceRay(direction);
      const endpoint = origin.map((v, i) => v + direction[i] * base.wallD);
      broadcast(room, 'shot', { id: p.id, weapon, origin, direction, endpoint, choke: round3(choke) });
      const spreadTighten = Math.max(0.32, 1 - choke * 0.42);
      for (let i = 0; i < spec.pellets; i++) {
        const a = (i / spec.pellets) * Math.PI * 2;
        const r = i === 0 ? 0 : spec.spread * (i % 2 ? 0.55 : 1.0) * spreadTighten;
        const dir = [direction[0] + Math.cos(a) * r, direction[1] + Math.sin(a) * r * 0.82, direction[2]];
        const len = Math.hypot(dir[0], dir[1], dir[2]);
        const norm = [dir[0] / len, dir[1] / len, dir[2] / len];
        const res = traceRay(norm);
        if (res.hits[0]) applyHit(res.hits[0].target, res.hits[0].headshot, res.hits[0].distance);
      }
      return;
    }
    const res = traceRay(direction);
    const endpoint = origin.map(
      (v, i) => v + direction[i] * (spec.pierce ? res.wallD : res.hits[0]?.distance ?? res.wallD),
    );
    const shotPayload = { id: p.id, weapon, origin, direction, endpoint };
    if (spec.pierce) shotPayload.power = round3(power);
    broadcast(room, 'shot', shotPayload);
    if (spec.pierce) {
      for (const h of res.hits) applyHit(h.target, h.headshot, h.distance);
    } else if (res.hits[0]) {
      applyHit(res.hits[0].target, res.hits[0].headshot, res.hits[0].distance);
    }
  }

  function stepControl(room, dt) {
    const c = room.control;
    if (!c) return false;
    c.timer -= dt;
    if (c.timer <= 0) {
      c.index = (c.index + 1) % c.zones.length;
      c.timer = 35;
      c.owner = null;
      c.ownerId = null;
      c.ownerName = null;
      c.capturing = null;
      c.capturingId = null;
      c.progress = 0;
      c.state = 'neutral';
    }
    const z = c.zones[c.index];
    if (room.ffa) {
      const inside = [];
      for (const p of room.players.values()) {
        if (p.health <= 0) continue;
        if (Math.abs(p.y - z.y) < 1.8 && Math.hypot(p.x - z.x, p.z - z.z) <= 4.8) inside.push(p);
      }
      if (inside.length >= 2) {
        c.state = 'contested';
      } else if (inside.length === 1) {
        const holder = inside[0];
        if (c.ownerId === holder.id) {
          c.capturingId = null;
          c.progress = 1;
          c.state = 'owned';
        } else if (c.capturingId !== holder.id) {
          if (c.progress > 0) c.progress = Math.max(0, c.progress - dt / 2.2);
          if (c.progress <= 0) {
            c.capturingId = holder.id;
            c.ownerId = null;
            c.ownerName = null;
          }
          c.state = 'capturing';
        } else {
          c.progress = Math.min(1, c.progress + dt / 2.2);
          if (c.progress >= 1) {
            c.ownerId = holder.id;
            c.ownerName = holder.name;
            c.capturingId = null;
            c.state = 'owned';
          } else {
            c.state = 'capturing';
          }
        }
      } else {
        c.state = c.ownerId ? 'owned' : 'neutral';
      }
      if (c.state !== 'contested' && c.ownerId) {
        const owner = room.players.get(c.ownerId);
        if (owner) {
          owner.score = Math.min(room.scoreLimit, (owner.score || 0) + dt * 2.0);
          syncFfaScores(room);
          if (owner.score >= room.scoreLimit) {
            finishRoom(room, owner.team, null, owner);
            return true;
          }
        }
      }
      return false;
    }
    let inBlue = false;
    let inRed = false;
    for (const p of room.players.values()) {
      if (p.health <= 0) continue;
      if (Math.abs(p.y - z.y) < 1.8 && Math.hypot(p.x - z.x, p.z - z.z) <= 4.8) {
        if (p.team === 'blue') inBlue = true;
        else inRed = true;
      }
    }
    if (inBlue && inRed) {
      c.state = 'contested';
    } else if (inBlue || inRed) {
      const side = inBlue ? 'blue' : 'red';
      if (c.owner === side) {
        c.capturing = null;
        c.progress = 1;
        c.state = side;
      } else {
        if (c.capturing !== side) {
          if (c.progress > 0) c.progress = Math.max(0, c.progress - dt / 2.2);
          if (c.progress <= 0) {
            c.capturing = side;
            c.owner = null;
          }
        } else {
          c.progress = Math.min(1, c.progress + dt / 2.2);
          if (c.progress >= 1) {
            c.owner = side;
            c.capturing = null;
          }
        }
        c.state = c.owner === side ? side : 'capturing';
      }
    } else {
      c.state = c.owner || 'neutral';
    }
    if (c.state !== 'contested' && c.owner) {
      c[c.owner] = Math.min(room.scoreLimit, c[c.owner] + dt * 2.0);
    }
    room.scores.blue = Math.floor(c.blue);
    room.scores.red = Math.floor(c.red);
    if (c.blue >= room.scoreLimit) {
      finishRoom(room, 'blue');
      return true;
    }
    if (c.red >= room.scoreLimit) {
      finishRoom(room, 'red');
      return true;
    }
    return false;
  }

  function attach(ws, id) {
    ws.playerId = id;
    ws.rateWindow = clock();
    ws.messages = 0;
  }
  function receive(ws, raw) {
    const now = clock();
    if (now - ws.rateWindow > 1000) {
      ws.rateWindow = now;
      ws.messages = 0;
    }
    if (++ws.messages > 180) {
      ws.close(1008, 'Message rate exceeded');
      return;
    }
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return error(ws, 'Invalid message.');
    }
    if (!message || typeof message !== 'object') return;
    const { type } = message;
    const data = message.detail || {};

    if (type === 'ping') {
      const activeRoom = rooms.get(ws.roomCode);
      const member = activeRoom?.players.get(ws.playerId);
      if (member && finite(data.rtt)) member.rtt = clamp(data.rtt, 0, 350);
      send(ws, 'pong', { t: data.t, serverTime: now });
      return;
    }
    if (type === 'create') {
      if (options.hostOnly && (!ws.owner || rooms.size)) return error(ws, 'Only the host can create a room.');
      if (rooms.size >= 128) return error(ws, 'Server is busy. Try again shortly.');
      const map = MAP_IDS.includes(data.map) ? data.map : 'grid';
      const mode = normalizeMpMode(data.mode);
      const ffa = Boolean(data.ffa);
      const maxPlayers = ffa
        ? Number.isInteger(data.maxPlayers) && data.maxPlayers >= 2 && data.maxPlayers <= MAX_PLAYERS
          ? data.maxPlayers
          : Number.isInteger(data.teamSize) && data.teamSize >= 1 && data.teamSize <= MAX_PLAYERS / 2
            ? data.teamSize * 2
            : MAX_PLAYERS
        : Number.isInteger(data.teamSize) && data.teamSize >= 1 && data.teamSize <= MAX_PLAYERS / 2
          ? data.teamSize * 2
          : MAX_PLAYERS;
      let code;
      do {
        code = options.generateCode();
      } while (rooms.has(code));
      const room = {
        code,
        map,
        mode,
        ffa,
        scoreLimit: goalFor(mode, ffa),
        maxPlayers,
        hostId: ws.playerId,
        players: new Map(),
        started: false,
        scores: { blue: 0, red: 0 },
        round: 1,
        roundResetAt: 0,
        endsAt: 0,
        control: null,
        snapSeq: 0,
        lastTick: now,
        physics: physicsFor(map),
      };
      rooms.set(code, room);
      joinRoom(ws, room, data.name);
      return;
    }
    if (type === 'join') {
      if (typeof data.code !== 'string') return error(ws, 'Invalid room ID.');
      const room = rooms.get(data.code.trim().toUpperCase());
      if (!room) return error(ws, 'Room not found. Check the six-character code.');
      if (ws.roomCode === room.code) return send(ws, 'joined', { id: ws.playerId, room: publicRoom(room) });
      joinRoom(ws, room, data.name);
      return;
    }
    if (type === 'leave') {
      leave(ws);
      send(ws, 'left', {});
      return;
    }
    const room = rooms.get(ws.roomCode),
      p = room?.players.get(ws.playerId);
    if (!room || !p) return;
    if (type === 'team') {
      if (room.ffa) return;
      if (room.started) return error(ws, 'Choose a team between matches.');
      if (!['blue', 'red'].includes(data.team) || data.team === p.team) return;
      const count = [...room.players.values()].filter((member) => member.team === data.team).length;
      if (count >= room.maxPlayers / 2) return error(ws, 'That team is full.');
      p.team = data.team;
      spawn(room, p);
      roomUpdate(room);
      return;
    }
    if (type === 'start') startRound(ws, room);
    if (type === 'map' && room.hostId === p.id && !room.started && MAP_IDS.includes(data.map)) {
      room.map = data.map;
      room.physics = physicsFor(data.map);
      for (const member of room.players.values()) spawn(room, member);
      roomUpdate(room);
    }
    if (
      type === 'mode' &&
      room.hostId === p.id &&
      !room.started &&
      (MP_MODE_IDS.includes(data.mode) || data.mode === 'versus')
    ) {
      room.mode = normalizeMpMode(data.mode);
      room.scoreLimit = goalFor(room.mode, room.ffa);
      room.control = null;
      room.round = 1;
      room.roundResetAt = 0;
      room.endsAt = 0;
      for (const member of room.players.values()) spawn(room, member, true);
      roomUpdate(room);
    }
    if (type === 'ffa' && room.hostId === p.id && !room.started) {
      const nextFfa = Boolean(data.ffa);
      if (room.ffa !== nextFfa) {
        room.ffa = nextFfa;
        room.scoreLimit = goalFor(room.mode, room.ffa);
        if (!room.ffa) {
          room.maxPlayers = Math.min(MAX_PLAYERS, Math.max(2, Math.ceil(room.maxPlayers / 2) * 2));
          rebalanceTeams(room);
        }
        room.control = null;
        room.round = 1;
        room.roundResetAt = 0;
        room.endsAt = 0;
        for (const member of room.players.values()) spawn(room, member, true);
        roomUpdate(room);
      }
    }
    if (type === 'size' && room.hostId === p.id && !room.started) {
      if (room.ffa) {
        const cap = Number.isInteger(data.maxPlayers)
          ? data.maxPlayers
          : Number.isInteger(data.teamSize)
            ? data.teamSize * 2
            : 0;
        if (cap >= Math.max(2, room.players.size) && cap <= MAX_PLAYERS) {
          room.maxPlayers = cap;
          roomUpdate(room);
        }
      } else if (
        Number.isInteger(data.teamSize) &&
        data.teamSize >= 1 &&
        data.teamSize <= MAX_PLAYERS / 2 &&
        data.teamSize * 2 >= room.players.size
      ) {
        room.maxPlayers = data.teamSize * 2;
        rebalanceTeams(room);
        roomUpdate(room);
      }
    }
    if (type === 'dash' && room.started && p.health > 0) {
      const gained = Math.floor((now - (p.dashRechargeAt || now)) / 3600);
      if (gained > 0 && p.dashCharges < 2) {
        p.dashCharges = Math.min(2, p.dashCharges + gained);
        p.dashRechargeAt = p.dashCharges >= 2 ? now : (p.dashRechargeAt || now) + gained * 3600;
      }
      if (p.dashCharges >= 1) {
        if (p.dashCharges === 2) p.dashRechargeAt = now;
        p.dashCharges--;
        p.dashUntil = now + 280;
      }
    }
    if (type === 'state') applyState(room, p, data, now);
    if (type === 'shoot') shoot(room, p, data, now);
    if (type === 'reload' && room.started && p.health > 0) {
      const weapon =
        typeof data.weapon === 'string' && Object.hasOwn(WEAPONS, data.weapon) ? data.weapon : p.weapon;
      const spec = WEAPONS[weapon],
        inventory = p.inventory[weapon];
      completeReload(p, now);
      if (spec.mag && inventory.ammo < spec.mag && inventory.reserve > 0 && !p.reloadingUntil) {
        p.weapon = weapon;
        p.reloadWeapon = weapon;
        p.reloadingUntil = now + spec.reload * 1000;
        send(ws, 'reload', { weapon, until: p.reloadingUntil });
      }
    }
  }
  function tick() {
    const now = clock();
    for (const room of rooms.values()) {
      if (!room.started) continue;
      const dt = clamp((now - (room.lastTick || now)) / 1000, 0, 0.2);
      room.lastTick = now;

      for (const p of room.players.values()) {
        completeReload(p, now);
        if (room.mode !== 'survival' && p.health <= 0 && p.respawnAt && now >= p.respawnAt) {
          spawn(room, p);
          broadcast(room, 'respawn', publicPlayer(p, true));
        }
        if (p.health > 0) recordHistory(p, now);
      }

      if (room.mode === 'control' && stepControl(room, dt)) continue;

      if (room.mode === 'overdrive' && room.endsAt && now >= room.endsAt) {
        if (room.ffa) {
          const top = buildStandings(room)[0];
          const wp = top ? room.players.get(top.id) : null;
          finishRoom(room, top?.team || 'blue', 'time-up', wp);
          continue;
        }
        let winner = 'blue';
        if (room.scores.red > room.scores.blue) winner = 'red';
        else if (room.scores.red === room.scores.blue) {
          const kills = { blue: 0, red: 0 };
          for (const p of room.players.values()) kills[p.team] += p.kills;
          winner = kills.red > kills.blue ? 'red' : 'blue';
        }
        finishRoom(room, winner, 'time-up');
        continue;
      }

      if (room.mode === 'survival' && room.roundResetAt && now >= room.roundResetAt) {
        room.round = (room.round || 1) + 1;
        room.roundResetAt = 0;
        room.ready = (room.physics.stations || []).map(() => 0);
        for (const p of room.players.values()) spawn(room, p, false);
        broadcast(room, 'roundStart', { round: room.round, room: publicRoom(room) });
      }

      sendSnapshots(room, now);
    }
  }
  return { rooms, attach, leave, receive, tick };
}
