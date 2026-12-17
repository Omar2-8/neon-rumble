// Apex Rush — racing server. Rooms run themselves: tracks rotate, a race starts when 2+ humans are in the room.
// Driving is client-authoritative (positions arrive in `st` at ~30 Hz); the server owns the race: state machine,
// progress along the centreline, checkpoints, laps, positions, finish/DNF, results and track rotation.
//
// Room states: waiting (<2 humans, free drive) → grid (3 s, teleported to slots, inputs locked) → countdown (3 s)
// → racing → results (15 s) → next track → grid | waiting.
//
// Protocol (spec section D) plus these extras the client may use:
//   welcome: + st (room state), spec (1 = spectating until the next race), spawn {x,y,z,yaw} (a 'tp'/'grid' follows too)
//   s:       + trk (track id), n (humans), need (2), rt (race clock ms), res + next (only in 'results')
//   cars[]:  + thr, brk (brake lights), last (last lap ms), cur (current lap ms), gap (ms to the car ahead), pg (ping)
//            lap = completed laps (0..lapsTotal); prog = lap + idx/N; pos 0 = not racing
//   ev:      + {t:'state', st} on every state change; results entries also carry id and laps
//   Bots (RACE_BOTS, default 3 cars per room, at most 2 bots) fill a room that has fewer humans; they appear in cars[] like any
//   driver (name 'Bot ...') and are driven by the server along the centreline. `n` and /status count humans only.
//   track message / welcome.track: w and s are run-length encoded [value, count, ...] (rle: 1); the client expands them.
//   Also: {t:'pong', c, ts} for pings, {t:'left'} after leave, {t:'full'} / {t:'noroom'} on a failed join.
const { frame } = require('../../ws');
const { TRACKS, sampleTrack } = require('./tracks');

const TICK_HZ = 60, SEND_HZ = 30;
const GRID_MS = 3000, COUNT_MS = 3000, RESULTS_MS = 15_000, AFTER_FIRST_MS = 30_000, RACE_MAX_MS = 8 * 60_000;
const MAX_HUMANS = 8, NEED = 2, EMPTY_ROOM_MS = 60_000, TIMEOUT_MS = 10_000, MAX_BUFFER = 256 * 1024;
// Bots keep a room playable when it is nearly empty: while at least one human is inside they top it up to BOT_FILL cars (never more
// than BOT_MAX bots) and leave one by one as humans join. They are not simulated with the tyre model: a bot follows the centreline
// at a speed limit taken from the corner curvature (RACE_BOTS=0 turns them off; set it in the Render environment).
const BOT_FILL = process.env.RACE_BOTS === undefined ? 3 : Math.max(0, Math.min(8, Number(process.env.RACE_BOTS) | 0)), BOT_MAX = 2;
const BOT_NAMES = ['Nova', 'Rex', 'Zed', 'Kira', 'Bolt', 'Echo'], BOT_SKILL = [0.95, 0.86]; // skill scales the cornering speed
const BOT_AY = 6.6, BOT_VMAX = 62, BOT_ACC = 8, BOT_BRK = 13; // m/s^2 lateral limit, top speed, accel, brake
const BOT_CONN = { send() {}, _send() {}, _raw() {}, close() {}, socket: { writableLength: 0 } }; // bots have no socket
const MAX_JUMP = 60;            // m per `st` update; more is treated as a teleport and ignored
const TP_GRACE_MS = 5000;       // after a server-sent grid/tp, positions near the target are accepted
const SNAPBACK_MS = 1500;       // a client whose positions keep being rejected is put back where the server has it
const RESET_COOLDOWN_MS = 1000;
const WIN_BACK = 20, WIN_FWD = 40; // centreline search window (samples)
const COLORS = ['#ff3b3b', '#1fb6ff', '#ffc531', '#3ee07a', '#c45cff', '#ff8a2a', '#ff4fb4', '#f2f2f2', '#33e0d0', '#9fb4ff', '#b8f03a', '#ff6f61'];

const SAMPLED = TRACKS.map(sampleTrack);
// w (road width) and s (surface) are constant over long stretches: they go over the wire run-length encoded as [value, count, ...]
const rle = a => { const o = []; for (let i = 0; i < a.length;) { let j = i + 1; while (j < a.length && a[j] === a[i]) j++; o.push(a[i], j - i); i = j; } return o; };
const WIRE = SAMPLED.map(t => ({ ...t, w: rle(t.w), s: rle(t.s), rle: 1 }));
const TRACK_MSG = WIRE.map(t => JSON.stringify({ t: 'track', track: t })); // pre-serialised rotation messages

const rooms = new Map();   // id -> Room
const lobby = new Set();   // connections that have not joined a room (receive the room list)
let nextId = 1;

const r2 = v => Math.round(v * 100) / 100;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, a, b, d = 0) => (Number.isFinite(v) ? clamp(v, a, b) : d);
const wrapPi = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };

// ───────────────────────── track helpers ─────────────────────────
function nearestGlobal(T, x, y, z) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < T.N; i++) {
    const p = T.pts[i], dx = p[0] - x, dz = p[2] - z, dy = p[1] - y, d = dx * dx + dz * dz + dy * dy * 0.25;
    if (d < bd) { bd = d; best = i; }
  }
  return { i: best, d: Math.sqrt(bd) };
}
function nearestWindow(T, from, x, y, z) {
  let best = from, bd = Infinity;
  for (let k = -WIN_BACK; k <= WIN_FWD; k++) {
    const i = (from + k + T.N) % T.N, p = T.pts[i], dx = p[0] - x, dz = p[2] - z, dy = p[1] - y, d = dx * dx + dz * dz + dy * dy * 0.25;
    if (d < bd) { bd = d; best = i; }
  }
  return { i: best, d: Math.sqrt(bd) };
}
function yawAt(T, i) {
  const a = T.pts[(i - 2 + T.N) % T.N], b = T.pts[(i + 2) % T.N];
  return Math.atan2(b[0] - a[0], b[2] - a[2]);
}
// Spectators' cars are parked off the track, outside the barrier beside the start line, until the next race.
function pitSpot(T) {
  const p = T.pts[0], yaw = yawAt(T, 0), off = T.w[0] / 2 + 14;
  return { x: r2(p[0] + Math.cos(yaw) * off), y: p[1], z: r2(p[2] - Math.sin(yaw) * off), yaw: r2(yaw) };
}

// ───────────────────────── rooms ─────────────────────────
function makeRoom(id, name, trackIdx) {
  const room = {
    id, name, trackIdx: trackIdx % SAMPLED.length, track: null, players: new Map(), events: [],
    st: 'waiting', stAt: Date.now(), stEnd: 0, raceStart: 0, raceEnd: 0, firstFinishAt: 0, finishCount: 0,
    results: null, gone: [], prevOrder: [], bestLap: 0, finalLapCalled: false, emptySince: Date.now(), lastSend: 0,
  };
  room.track = SAMPLED[room.trackIdx];
  rooms.set(id, room);
  return room;
}
const humans = room => { let n = 0; for (const p of room.players.values()) if (!p.bot) n++; return n; }; // bots do not count
const ev = (room, e) => room.events.push(e);
const feed = (room, msg, c = '#ffffff') => ev(room, { t: 'feed', msg, c });
const sendAll = (room, obj) => { const data = Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)); for (const p of room.players.values()) p.conn._send(0x1, data); };
const roomInfo = room => ({
  id: room.id, name: room.name, mode: 'race', modeName: 'Race', map: room.track.name, n: humans(room), max: MAX_HUMANS, st: room.st,
});
const roomList = () => [...rooms.values()].map(roomInfo);

function setState(room, st, now, dur = 0) {
  room.st = st; room.stAt = now; room.stEnd = dur ? now + dur : 0;
  ev(room, { t: 'state', st });
}

// Free spawn point (a grid slot not occupied by another car) — used in `waiting`, `results` and for spectators.
function freeSlot(room, except) {
  const G = room.track.grid;
  for (const s of G) {
    let clear = true;
    for (const o of room.players.values()) if (o !== except && Math.hypot(o.x - s.x, o.z - s.z) < 6) { clear = false; break; }
    if (clear) return s;
  }
  return G[(except ? except.id : 0) % G.length];
}

function place(p, pos, now, kind) { // server-sent teleport: grid slot or tp
  const T = p.room.track;
  p.x = pos.x; p.y = pos.y; p.z = pos.z; p.yw = pos.yaw; p.pt = 0; p.rl = 0; p.spd = 0;
  p.idx = nearestGlobal(T, pos.x, pos.y, pos.z).i;
  p.tp = { x: pos.x, y: pos.y, z: pos.z, at: now }; p.rejectSince = 0;
  const slot = { x: r2(pos.x), y: r2(pos.y), z: r2(pos.z), yaw: r2(wrapPi(pos.yaw)) };
  if (kind === 'grid') { p.slot = slot; p.lastGridSend = now; p.conn.send({ t: 'grid', slot }); }
  else p.conn.send({ t: 'tp', ...slot });
}

function resetRaceFields(p) {
  p.lap = -1; p.nextCp = 10; p.fin = 0; p.dnf = false; p.best = 0; p.last = 0; p.lapStart = 0; p.prevLapStart = 0;
  p.splits = []; p.slot = null; p.gridPos = 0;
}

function startGrid(room, now) {
  const T = room.track;
  // grid order: last race's finishing order first (winner on pole), then everyone else in join order
  const all = [...room.players.values()].sort((a, b) => a.joinedAt - b.joinedAt);
  const ranked = room.prevOrder.map(id => room.players.get(id)).filter(Boolean);
  const order = [...ranked, ...all.filter(p => !ranked.includes(p))].slice(0, T.grid.length);
  room.finishCount = 0; room.firstFinishAt = 0; room.raceStart = 0; room.raceEnd = 0; room.results = null; room.gone = [];
  room.bestLap = 0; room.finalLapCalled = false;
  setState(room, 'grid', now, GRID_MS);
  for (const p of room.players.values()) { resetRaceFields(p); p.racer = false; p.spec = false; }
  order.forEach((p, i) => { p.racer = true; p.gridPos = i + 1; place(p, T.grid[i], now, 'grid'); });
  feed(room, `${T.name} — ${T.laps} laps. Get ready!`, '#ffc531');
}

function toWaiting(room, now, msg) {
  setState(room, 'waiting', now);
  for (const p of room.players.values()) {
    const wasSpec = p.spec;
    resetRaceFields(p); p.racer = false; p.spec = false;
    if (wasSpec) place(p, freeSlot(room, p), now, 'tp'); // bring parked spectators back onto the track
  }
  room.raceStart = 0; room.results = null; room.gone = [];
  if (msg) feed(room, msg, '#ffc531');
}

function startRace(room, now) {
  setState(room, 'racing', now);
  room.raceStart = now;
  for (const p of room.players.values()) if (p.racer) { p.lapStart = now; p.prevLapStart = now; p.lap = -1; p.nextCp = 10; if (p.bot) botInit(room, p, now); }
  feed(room, 'GO!', '#3ee07a');
}

function progOf(room, p) {
  const T = room.track;
  if (p.fin) return T.laps;
  const cap = p.nextCp >= 10 ? T.N : p.nextCp * T.cpEvery;           // can't get ahead of a missed checkpoint
  const idx = p.lap < 0 && p.idx < T.N * 0.5 ? p.idx - T.N : p.idx;   // grid cars behind the line
  return p.lap + Math.min(Math.max(idx, -T.N), cap) / T.N;
}

function ranking(room) { // racers in race order
  const rs = [...room.players.values()].filter(p => p.racer);
  for (const p of rs) p.prog = progOf(room, p);
  rs.sort((a, b) => {
    if (!!a.fin !== !!b.fin) return a.fin ? -1 : 1;
    if (a.fin && b.fin) return a.fin - b.fin;
    if (a.dnf !== b.dnf) return a.dnf ? 1 : -1;
    return b.prog - a.prog;
  });
  return rs;
}

function endRace(room, now, why) {
  const rs = ranking(room);
  for (const p of rs) if (!p.fin) p.dnf = true;
  room.raceEnd = now;
  const list = rs.map(p => ({ id: p.id, n: p.name, c: p.color, ms: p.fin || 0, best: p.best, dnf: !p.fin, laps: Math.max(0, Math.min(p.lap, room.track.laps)), prog: p.prog, gone: 0 }));
  for (const g of room.gone) list.push({ id: g.id, n: g.n, c: g.c, ms: g.fin, best: g.best, dnf: !g.fin, laps: g.laps, prog: g.prog, gone: 1 });
  // finishers by time (including ones who already left), then DNFs by distance covered, drivers who left last
  list.sort((a, b) => (a.dnf - b.dnf) || (a.dnf ? (a.gone - b.gone) || (b.prog - a.prog) : a.ms - b.ms));
  list.forEach((e, i) => { e.pos = i + 1; delete e.prog; delete e.gone; });
  room.results = list;
  room.prevOrder = list.map(e => e.id);
  setState(room, 'results', now, RESULTS_MS);
  ev(room, { t: 'results', list });
  if (why) feed(room, why, '#ffc531');
  const nextName = SAMPLED[(room.trackIdx + 1) % SAMPLED.length].name;
  feed(room, `Next track: ${nextName}`, '#9fb4ff');
}

function rotate(room, now) {
  room.trackIdx = (room.trackIdx + 1) % SAMPLED.length;
  room.track = SAMPLED[room.trackIdx];
  room.results = null;
  sendAll(room, TRACK_MSG[room.trackIdx]);
  if (room.players.size >= NEED) startGrid(room, now);
  else {
    for (const p of room.players.values()) p.spec = false;
    toWaiting(room, now, `${room.track.name} — waiting for another driver`);
    for (const p of room.players.values()) place(p, freeSlot(room, p), now, 'tp'); // everyone onto the new track
  }
}

function finish(room, p, now) {
  p.fin = now - room.raceStart;
  const pos = ++room.finishCount;
  ev(room, { t: 'finish', id: p.id, pos, ms: p.fin });
  if (pos === 1) {
    room.firstFinishAt = now;
    feed(room, `${p.name} wins!`, p.color);
    if (ranking(room).some(o => !o.fin && !o.dnf)) feed(room, `${AFTER_FIRST_MS / 1000} seconds for everyone else to finish`, '#ffc531');
  } else feed(room, `${p.name} finished P${pos}`, p.color);
}

function completeLap(room, p, now) {
  const T = room.track;
  if (p.lap < 0) { p.lap = 0; p.nextCp = 1; p.prevLapStart = p.lapStart; p.splits[0] = now - room.raceStart; return; } // crossed the line from the grid
  const ms = now - p.lapStart;
  p.lap++; p.nextCp = 1; p.last = ms; p.prevLapStart = p.lapStart; p.lapStart = now;
  p.splits[p.lap * 10] = now - room.raceStart;
  if (!p.best || ms < p.best) p.best = ms;
  ev(room, { t: 'lap', id: p.id, lap: p.lap, ms });
  if (!room.bestLap || ms < room.bestLap) {
    const first = !room.bestLap; room.bestLap = ms;
    if (!first || T.laps > 1) feed(room, `Fastest lap: ${p.name} ${fmtMs(ms)}`, '#c45cff');
  }
  if (p.lap >= T.laps) finish(room, p, now);
  else if (p.lap === T.laps - 1 && !room.finalLapCalled) { room.finalLapCalled = true; feed(room, `Final lap — ${p.name} leads`, p.color); }
}
const fmtMs = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(Math.floor(ms % 1000)).padStart(3, '0')}`;

// Advance a racer's centreline index and credit checkpoints / laps.
function track(room, p, now) {
  const T = room.track, N = T.N, prev = p.idx;
  let r = nearestWindow(T, prev, p.x, p.y, p.z), jump = false;
  if (r.d > T.w[r.i] / 2 + 40) { const g = nearestGlobal(T, p.x, p.y, p.z); if (g.d < r.d - 5) { r = g; jump = true; } }
  p.idx = r.i;
  if (room.st !== 'racing' || !p.racer || p.fin || p.dnf || jump) return;
  const delta = (((r.i - prev) % N) + N) % N;
  const fwd = delta <= WIN_FWD ? delta : delta >= N - WIN_BACK ? delta - N : 0;
  if (fwd > 0) {
    if (p.nextCp >= 1 && p.nextCp <= 9) {
      const c = p.nextCp * T.cpEvery, off = (((c - prev) % N) + N) % N;
      if (off > 0 && off <= fwd) { p.splits[Math.max(0, p.lap) * 10 + p.nextCp] = now - room.raceStart; p.nextCp++; }
    }
    if (prev + fwd >= N && prev >= N * 0.9 && r.i < N * 0.1) {
      if (p.nextCp === 10) completeLap(room, p, now);
      else if (now - (p.missAt || 0) > 4000) { p.missAt = now; feed(room, `${p.name} missed a checkpoint — lap not counted`, '#ff3b3b'); }
    }
  } else if (fwd < 0 && prev < N * 0.1 && r.i >= N * 0.9 && p.nextCp === 1 && p.lap >= 0) {
    // reversed back over the line right after crossing it: undo that crossing
    if (p.lap === 0) { p.lap = -1; } else { p.lap--; p.lapStart = p.prevLapStart; }
    p.nextCp = 10;
  }
}

// ───────────────────────── tick ─────────────────────────
function tickRoom(room, now) {
  syncBots(room, now);
  const n = room.players.size, hum = humans(room);
  for (const p of room.players.values()) if (!p.bot && now - p.lastMsg > TIMEOUT_MS) p.conn.close();
  switch (room.st) {
    case 'waiting':
      if (n >= NEED) startGrid(room, now);
      break;
    case 'grid':
    case 'countdown': {
      const racers = [...room.players.values()].filter(p => p.racer).length;
      if (n < NEED || racers < NEED) { toWaiting(room, now, 'Not enough drivers — waiting for another player'); break; }
      if (now >= room.stEnd) {
        if (room.st === 'grid') setState(room, 'countdown', now, COUNT_MS);
        else startRace(room, now);
      }
      break;
    }
    case 'racing': {
      const racers = [...room.players.values()].filter(p => p.racer);
      for (const p of racers) if (p.bot) botDrive(room, p, now);
      if (racers.length < NEED && room.finishCount === 0) {
        toWaiting(room, now, 'Race cancelled — not enough drivers left');
        break;
      }
      if (!racers.some(p => !p.fin && !p.dnf)) endRace(room, now, null);
      else if (room.firstFinishAt && now >= room.firstFinishAt + AFTER_FIRST_MS) endRace(room, now, 'Time is up — unfinished drivers are DNF');
      else if (now >= room.raceStart + RACE_MAX_MS) endRace(room, now, 'Race time limit reached');
      break;
    }
    case 'results':
      if (now >= room.stEnd) rotate(room, now);
      break;
  }
  if (hum === 0) { if (!room.emptySince) room.emptySince = now; } else room.emptySince = 0;
}

function snapshot(room, now) {
  const T = room.track, rs = ranking(room);
  const pos = new Map();
  if (room.st === 'racing' || room.st === 'results') rs.forEach((p, i) => pos.set(p.id, i + 1));
  else if (room.st === 'grid' || room.st === 'countdown') rs.forEach(p => pos.set(p.id, p.gridPos));
  // gap to the car ahead (ms) from timing splits; finished cars: finish-time difference
  const gap = new Map();
  if (room.st === 'racing' || room.st === 'results') for (let i = 1; i < rs.length; i++) {
    const a = rs[i - 1], b = rs[i];
    if (b.fin && a.fin) { gap.set(b.id, b.fin - a.fin); continue; }
    const k = b.splits.length - 1;
    if (k >= 0 && a.splits[k] !== undefined && b.splits[k] !== undefined) gap.set(b.id, Math.max(0, b.splits[k] - a.splits[k]));
  }
  let left = 0;
  if (room.st === 'grid' || room.st === 'countdown' || room.st === 'results') left = Math.max(0, room.stEnd - now);
  else if (room.st === 'racing') left = Math.max(0, room.firstFinishAt ? room.firstFinishAt + AFTER_FIRST_MS - now : room.raceStart + RACE_MAX_MS - now);
  const racing = room.st === 'racing';
  const msg = {
    t: 's', ts: now, st: room.st, left, lapsTotal: T.laps, trk: T.id, n: humans(room), need: NEED,
    rt: racing ? now - room.raceStart : room.st === 'results' && room.raceStart ? room.raceEnd - room.raceStart : 0,
    cars: [...room.players.values()].map(p => ({
      id: p.id, n: p.name, c: p.color, x: r2(p.x), y: r2(p.y), z: r2(p.z), yw: r2(p.yw), pt: r2(p.pt), rl: r2(p.rl),
      spd: r2(p.spd), steer: r2(p.steer), thr: r2(p.thr), brk: r2(p.brk), hb: p.hb, slip: r2(p.slip), g: p.g, rpm: Math.round(p.rpm),
      lap: p.racer ? clamp(p.lap, 0, T.laps) : 0, pos: pos.get(p.id) || 0, fin: p.fin, dnf: p.dnf ? 1 : 0,
      prog: p.racer ? Math.max(0, Math.round((p.prog || 0) * 1000) / 1000) : 0, spec: p.spec ? 1 : 0, best: p.best, last: p.last,
      cur: racing && p.racer && !p.fin ? now - p.lapStart : 0, gap: gap.get(p.id) || 0, pg: p.ping,
    })),
    ev: room.events,
  };
  if (room.st === 'results') { msg.res = room.results; msg.next = SAMPLED[(room.trackIdx + 1) % SAMPLED.length].name; }
  room.events = [];
  return msg;
}

let lastLobby = 0;
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    tickRoom(room, now);
    if (now - room.lastSend >= 1000 / SEND_HZ - 2) {
      room.lastSend = now;
      if (!humans(room)) { room.events = []; continue; }
      const data = frame(0x1, Buffer.from(JSON.stringify(snapshot(room, now)))); // one frame shared by every client in the room
      for (const p of room.players.values()) {
        if (p.bot || p.conn.socket.writableLength > MAX_BUFFER) continue; // slow client: drop this snapshot instead of queueing lag
        p.conn._raw(data);
      }
    }
    if (room.id !== 'race-1' && room.emptySince && now - room.emptySince > EMPTY_ROOM_MS) rooms.delete(room.id);
  }
  if (now - lastLobby >= 2000 && lobby.size) {
    lastLobby = now;
    const data = frame(0x1, Buffer.from(JSON.stringify({ t: 'rooms', list: roomList() })));
    for (const c of lobby) if (c.socket.writableLength <= MAX_BUFFER) c._raw(data);
  }
}, 1000 / TICK_HZ);

// ───────────────────────── joining ─────────────────────────
// Quick join: the fullest non-full room, but a room where you would drive straight away (someone waiting for a
// partner, the grid still forming, or results before the next grid) beats one where you would spectate a race.
function quickRoom() {
  const score = r => humans(r) + (humans(r) > 0 && r.st !== 'countdown' && r.st !== 'racing' ? 100 : 0);
  let best = null;
  for (const r of rooms.values()) if (humans(r) < MAX_HUMANS && (!best || score(r) > score(best))) best = r;
  if (best) return best;
  let k = 2; while (rooms.has(`race-${k}`)) k++;
  return makeRoom(`race-${k}`, `Race #${k}`, k - 1);
}

function cleanName(raw, room, id) {
  let name = String(raw || '').replace(/[^\p{L}\p{N} _\-.!]/gu, '').trim().slice(0, 14) || 'Driver' + id;
  const taken = new Set([...room.players.values()].map(p => p.name));
  if (taken.has(name)) { let k = 2; while (taken.has(name.slice(0, 11) + '#' + k)) k++; name = name.slice(0, 11) + '#' + k; }
  return name;
}

function join(conn, m, now) {
  let room;
  if (m.room != null) { room = rooms.get(String(m.room)); if (!room) { conn.send({ t: 'noroom' }); return null; } }
  else room = quickRoom();
  if (humans(room) >= MAX_HUMANS) { conn.send({ t: 'full' }); return null; }
  const id = nextId++;
  const used = new Set([...room.players.values()].map(p => p.color));
  const p = {
    id, conn, room, name: cleanName(m.name, room, id), color: COLORS.find(c => !used.has(c)) || COLORS[id % COLORS.length],
    x: 0, y: 0, z: 0, yw: 0, pt: 0, rl: 0, spd: 0, steer: 0, thr: 0, brk: 0, hb: 0, slip: 0, g: 1, rpm: 900,
    idx: 0, prog: 0, racer: false, spec: false, ping: 0, fps: 0, joinedAt: now, lastMsg: now, lastReset: 0,
    tp: null, rejectSince: 0, lastSnap: 0, lastGridSend: 0, missAt: 0,
  };
  resetRaceFields(p);
  room.players.set(id, p);
  room.emptySince = 0;
  lobby.delete(conn);
  // joining while the grid is forming (before the countdown) still gets you a slot in this race
  let gridIdx = -1;
  if (room.st === 'grid') {
    const usedSlots = new Set([...room.players.values()].filter(o => o.racer).map(o => o.gridPos - 1));
    for (let i = 0; i < room.track.grid.length; i++) if (!usedSlots.has(i)) { gridIdx = i; break; }
  }
  p.spec = gridIdx < 0 && (room.st === 'grid' || room.st === 'countdown' || room.st === 'racing');
  const spawn = gridIdx >= 0 ? room.track.grid[gridIdx] : p.spec ? pitSpot(room.track) : freeSlot(room, p);
  conn.send({ t: 'welcome', id, name: p.name, room: { id: room.id, name: room.name, max: MAX_HUMANS }, track: WIRE[room.trackIdx], ts: now, st: room.st, spec: p.spec ? 1 : 0, spawn });
  if (gridIdx >= 0) { p.racer = true; p.gridPos = gridIdx + 1; place(p, spawn, now, 'grid'); }
  else place(p, spawn, now, 'tp');
  feed(room, `${p.name} joined${p.spec ? ' — spectating until the next race' : ''}`, p.color);
  return p;
}

function removePlayer(p, why) {
  const room = p.room;
  if (!room.players.delete(p.id)) return;
  if (p.racer && room.st === 'racing' && !p.bot) { // keep their entry for the results table
    p.prog = progOf(room, p);
    room.gone.push({ id: p.id, n: p.name, c: p.color, fin: p.fin, best: p.best, laps: clamp(p.lap, 0, room.track.laps), prog: p.prog });
  }
  if (!p.bot) feed(room, `${p.name} ${why}`, p.color);
  if (!humans(room)) room.emptySince = Date.now();
}

// ───────────────────────── bots ─────────────────────────
const BOTP = [];       // per track: speed limit (m/s) at every centreline sample, computed on first use
function botProfile(room) {
  if (BOTP[room.trackIdx]) return BOTP[room.trackIdx];
  const T = room.track, N = T.N, ds = T.len / N, v = new Float32Array(N), P = T.pts;
  const hd = i => Math.atan2(P[(i + 1) % N][0] - P[i][0], P[(i + 1) % N][2] - P[i][2]);
  for (let i = 0; i < N; i++) v[i] = Math.min(BOT_VMAX, Math.sqrt(BOT_AY / Math.max(Math.abs(wrapPi(hd((i + 3) % N) - hd((i - 3 + N) % N))) / (6 * ds), 1e-4)));
  for (let k = 2 * N - 1; k >= 0; k--) { const i = k % N, j = (i + 1) % N; v[i] = Math.min(v[i], Math.sqrt(v[j] * v[j] + 2 * 0.7 * BOT_BRK * ds)); } // brake early enough for every corner
  for (let k = 0; k < 2 * N; k++) { const i = k % N, j = (i - 1 + N) % N; v[i] = Math.min(v[i], Math.sqrt(v[j] * v[j] + 2 * 5 * ds)); }
  return (BOTP[room.trackIdx] = v);
}
function latOf(T, o) { // signed lateral offset of a car from the centreline (client convention: normal = (-tz, tx))
  const a = T.pts[o.idx], b = T.pts[(o.idx + 1) % T.N], l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
  return ((o.x - a[0]) * -(b[2] - a[2]) + (o.z - a[2]) * (b[0] - a[0])) / l;
}
function addBot(room, now) {
  const ps = [...room.players.values()], used = new Set(ps.map(p => p.color)), names = new Set(ps.map(p => p.name)), id = nextId++, k = ps.filter(p => p.bot).length;
  let name = '', j = id; for (let t = 0; t < BOT_NAMES.length && (!name || names.has(name)); t++) name = 'Bot ' + BOT_NAMES[j++ % BOT_NAMES.length];
  const p = {
    id, conn: BOT_CONN, room, bot: 1, name, color: COLORS.find(c => !used.has(c)) || COLORS[id % COLORS.length],
    x: 0, y: 0, z: 0, yw: 0, pt: 0, rl: 0, spd: 0, steer: 0, thr: 0, brk: 0, hb: 0, slip: 0, g: 1, rpm: 900,
    idx: 0, prog: 0, racer: false, spec: false, ping: 0, fps: 0, joinedAt: now, lastMsg: now, lastReset: 0,
    tp: null, rejectSince: 0, lastSnap: 0, lastGridSend: 0, missAt: 0,
    skill: BOT_SKILL[k % BOT_SKILL.length], lane: k % 2 ? 0.25 : -0.25, s: 0, d: 0, v: 0, botT: now,
  };
  resetRaceFields(p);
  room.players.set(id, p);
  place(p, freeSlot(room, p), now, 'tp');
}
// Top the room up with bots (only between races) and drop them as humans arrive; no humans = no bots.
function syncBots(room, now) {
  let hum = 0, have = 0;
  for (const p of room.players.values()) if (p.bot) have++; else hum++;
  if (!have && (!hum || BOT_FILL <= hum)) return;
  const want = hum ? Math.max(0, Math.min(BOT_MAX, BOT_FILL - hum, room.track.grid.length - hum)) : 0;
  if (have === want) return;
  const idle = room.st === 'waiting' || room.st === 'results';
  if (have > want && (idle || !hum)) { for (const p of [...room.players.values()]) { if (have <= want) break; if (p.bot) { removePlayer(p, 'left'); have--; } } }
  else if (have < want && idle) for (; have < want; have++) addBot(room, now);
}
function botInit(room, p, now) { // at the green light: find where on the centreline the grid slot is
  const T = room.track, a = T.pts[p.idx], b = T.pts[(p.idx + 1) % T.N], sx = b[0] - a[0], sz = b[2] - a[2], l2 = sx * sx + sz * sz || 1;
  p.s = p.idx + clamp(((p.x - a[0]) * sx + (p.z - a[2]) * sz) / l2, 0, 1); p.d = latOf(T, p); p.v = 0; p.botT = now; p.yprev = p.yw;
}
function botDrive(room, p, now) {
  const dt = Math.min(0.05, (now - p.botT) / 1000); p.botT = now;
  if (dt <= 0) return;
  const T = room.track, N = T.N, ds = T.len / N, P = T.pts, i0 = Math.floor(p.s) % N, i1 = (i0 + 1) % N, f = p.s - Math.floor(p.s);
  let vt = botProfile(room)[i0] * p.skill, hw = T.w[i0] / 2 - 1.8, target = p.lane * hw;
  if (p.fin) vt = Math.min(vt, 25);
  for (const o of room.players.values()) { // traffic: slow behind a car in my lane and go around it
    if (o === p || !o.racer || o.fin) continue;
    const gap = (((o.idx - i0) % N) + N) % N * ds;
    if (gap < 1 || gap > 16) continue;
    const ol = latOf(T, o);
    if (Math.abs(ol - p.d) > 2.7) continue;
    if (gap < 8) vt = Math.min(vt, Math.max(o.spd, 0) * 0.97);
    target = ol + (ol > 0 ? -3.2 : 3.2);
  }
  p.v = Math.max(0, p.v + clamp(vt - p.v, -BOT_BRK * dt, Math.max(0.5, BOT_ACC * (1 - p.v / 75)) * dt));
  p.s = (p.s + p.v * dt / ds) % N;
  p.d += clamp(clamp(target, -hw, hw) - p.d, -3 * dt, 3 * dt);
  const a = P[i0], b = P[i1], sx = b[0] - a[0], sz = b[2] - a[2], l = Math.hypot(sx, sz) || 1;
  p.x = a[0] + sx * f - sz / l * p.d; p.z = a[2] + sz * f + sx / l * p.d; p.y = a[1] + (b[1] - a[1]) * f;
  const yaw = Math.atan2(sx, sz), rate = wrapPi(yaw - p.yprev) / dt; p.yprev = p.yw = yaw;
  p.steer += (clamp(-rate / Math.max(p.v, 3) * 2.65 / 0.42, -1, 1) - p.steer) * Math.min(1, dt * 12);
  p.pt = -Math.atan((b[1] - a[1]) / (l || 1)); p.spd = p.v; p.thr = vt > p.v + 0.3 ? 1 : 0.15; p.brk = vt < p.v - 1 ? 1 : 0;
  p.g = clamp(1 + Math.floor(p.v / 11), 1, 6); p.rpm = 2400 + (p.v % 11) / 11 * 4600;
  track(room, p, now); // lap / checkpoint credit goes through the same code as for human drivers
}

// ───────────────────────── messages ─────────────────────────
function onSt(p, m, now) {
  const room = p.room;
  if (![m.x, m.y, m.z].every(Number.isFinite)) return;
  if (p.spec && room.st !== 'waiting' && room.st !== 'results') return; // spectators don't drive during a race
  const x = clamp(m.x, -800, 800), y = clamp(m.y, -100, 400), z = clamp(m.z, -800, 800);
  let ok = Math.hypot(x - p.x, y - p.y, z - p.z) <= MAX_JUMP;
  if (!ok && p.tp && now - p.tp.at < TP_GRACE_MS && Math.hypot(x - p.tp.x, y - p.tp.y, z - p.tp.z) <= MAX_JUMP) ok = true;
  if (!ok) { // teleport: ignore; if it keeps happening, put the client back where the server has it
    if (!p.rejectSince) p.rejectSince = now;
    else if (now - p.rejectSince > SNAPBACK_MS && now - p.lastSnap > SNAPBACK_MS) {
      p.lastSnap = now;
      const r = nearestGlobal(room.track, p.x, p.y, p.z);
      place(p, { x: p.x, y: p.y, z: p.z, yaw: Number.isFinite(p.yw) ? p.yw : yawAt(room.track, r.i) }, now, 'tp');
    }
    return;
  }
  p.rejectSince = 0;
  if ((room.st === 'grid' || room.st === 'countdown') && p.racer && p.slot) {
    // inputs are locked on the grid: hold the car at its slot (re-send the slot if the client is somewhere else)
    if (Math.hypot(x - p.slot.x, z - p.slot.z) > 4) {
      if (now - p.lastGridSend > 1000) { p.lastGridSend = now; p.tp = { ...p.slot, at: now }; p.conn.send({ t: 'grid', slot: p.slot }); }
      return;
    }
  }
  p.x = x; p.y = y; p.z = z;
  p.yw = Number.isFinite(m.yw) ? wrapPi(m.yw) : p.yw;
  p.pt = num(m.pt, -Math.PI, Math.PI); p.rl = num(m.rl, -Math.PI, Math.PI);
  p.spd = num(m.spd, -60, 150); p.steer = num(m.steer, -1, 1); p.thr = num(m.thr, 0, 1); p.brk = num(m.brk, 0, 1);
  p.hb = m.hb ? 1 : 0; p.slip = num(m.slip, 0, 1); p.g = Math.round(num(m.g, -1, 9, 1)); p.rpm = num(m.rpm, 0, 12000, 900);
  track(room, p, now);
}

function onReset(p, now) {
  const room = p.room, T = room.track;
  if (now - p.lastReset < RESET_COOLDOWN_MS) return;
  p.lastReset = now;
  if ((room.st === 'grid' || room.st === 'countdown') && p.racer && p.slot) { place(p, { ...p.slot }, now, 'grid'); return; }
  if (p.spec && room.st !== 'waiting' && room.st !== 'results') return;
  let i = nearestWindow(T, p.idx, p.x, p.y, p.z).i;
  const g = nearestGlobal(T, p.x, p.y, p.z);
  if (g.d < Math.hypot(T.pts[i][0] - p.x, T.pts[i][2] - p.z) - 5) i = g.i;
  // nearest centreline point facing forward; step aside / back if another car is sitting there
  let spot = null;
  for (let back = 0; back <= 8 && !spot; back += 4) {
    if (back && i < back) break; // never put a car back across the start/finish line
    const k = (i - back + T.N) % T.N, pt = T.pts[k], yaw = yawAt(T, k), rx = Math.cos(yaw), rz = -Math.sin(yaw);
    for (const off of [0, T.w[k] * 0.25, -T.w[k] * 0.25]) {
      const c = { x: r2(pt[0] + rx * off), y: pt[1], z: r2(pt[2] + rz * off), yaw: r2(yaw) };
      let clear = true;
      for (const o of room.players.values()) if (o !== p && !o.spec && Math.hypot(o.x - c.x, o.z - c.z) < 5) { clear = false; break; }
      if (clear) { spot = c; break; }
    }
  }
  if (!spot) { const pt = T.pts[i]; spot = { x: pt[0], y: pt[1], z: pt[2], yaw: r2(yawAt(T, i)) }; }
  const keepIdx = p.idx;
  place(p, spot, now, 'tp');
  // a reset never moves you along the track for progress purposes beyond the nearest point
  const fwd = (((p.idx - keepIdx) % T.N) + T.N) % T.N;
  if (fwd > WIN_FWD && fwd < T.N - WIN_BACK) p.idx = keepIdx;
}

function onConnect(conn) {
  let me = null;
  lobby.add(conn);
  conn.send({ t: 'rooms', list: roomList() });
  conn.onmessage = m => {
    if (!m || typeof m !== 'object') return;
    const now = Date.now();
    if (me) me.lastMsg = now;
    switch (m.t) {
      case 'ping':
        conn.send({ t: 'pong', c: m.c, ts: now });
        if (me && Number.isFinite(m.rtt)) me.ping = Math.round(clamp(m.rtt, 0, 9999));
        if (me && Number.isFinite(m.fps)) me.fps = Math.round(clamp(m.fps, 0, 999));
        return;
      case 'rooms': conn.send({ t: 'rooms', list: roomList() }); return;
      case 'join': if (!me) me = join(conn, m, now); return;
      case 'leave':
        if (!me) return;
        removePlayer(me, 'left'); me = null;
        lobby.add(conn); conn.send({ t: 'left' }); conn.send({ t: 'rooms', list: roomList() });
        return;
      case 'st': if (me) onSt(me, m, now); return;
      case 'reset': if (me) onReset(me, now); return;
    }
  };
  conn.onclose = () => {
    lobby.delete(conn);
    if (me) { removePlayer(me, 'left'); me = null; }
  };
}

const status = () => ({ rooms: roomList(), players: [...rooms.values()].reduce((s, r) => s + humans(r), 0) });

makeRoom('race-1', 'Race #1', 0);
module.exports = { onConnect, status };
