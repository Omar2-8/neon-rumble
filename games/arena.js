// Neon Rumble 2D arena game (top-down). Served at /arena, WebSocket /ws/arena.
const { frame } = require('../ws');
// ---------- tuning ----------
const W = 1600, H = 1000;
const TICK_HZ = 60, SEND_EVERY = 2;            // simulate 60 Hz, broadcast 30 Hz
const ROUND_MS = 180_000, INTERMISSION_MS = 10_000;
const ACCEL = 1500, DRAG = 3.2, MAX_SPEED = 420, SHIP_R = 18;
const BULLET_SPEED = 820, BULLET_LIFE = 1.1, BULLET_DMG = 25;
const FIRE_CD = 0.2, RAPID_CD = 0.075;
const RESPAWN_MS = 2500, INVULN_MS = 2000, POWER_MS = 9000;
const MAX_PICKUPS = 4, PICKUP_EVERY_MS = 6000;
const COLORS = ['#ff3b6b', '#3bd1ff', '#ffd23b', '#7dff5a', '#c45bff', '#ff8c3b', '#3bffc4', '#ff5be0', '#9fb4ff', '#ffffff'];
const POWERS = ['rapid', 'triple', 'shield', 'heal'];


// ---------- game state ----------
let nextId = 1;
const players = new Map();          // id -> player
let bullets = [], rocks = [], pickups = [], events = [];
let round = { state: 'playing', endsAt: Date.now() + ROUND_MS, nextAt: 0, results: null };
let lastPickupAt = Date.now(), tickNo = 0;

const rand = (a, b) => a + Math.random() * (b - a);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function freeSpot(margin = 80) {
  let best = null, bestD = -1;
  for (let i = 0; i < 16; i++) {
    const p = { x: rand(margin, W - margin), y: rand(margin, H - margin) };
    let d = 1e9;
    for (const o of players.values()) if (o.alive) d = Math.min(d, dist(o, p));
    for (const r of rocks) d = Math.min(d, dist(r, p) - r.r);
    if (d > bestD) { bestD = d; best = p; }
  }
  return best;
}

function addRock(r = rand(28, 52), x, y) {
  if (x === undefined) ({ x, y } = freeSpot(r + 10));
  const a = rand(0, Math.PI * 2), s = rand(40, 110) * (50 / r);
  rocks.push({ id: nextId++, x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, r, hp: Math.ceil(r / 14), rot: rand(0, 6.28), spin: rand(-1.5, 1.5), seed: Math.floor(rand(0, 1e6)) });
}

function usedColors() { return new Set([...players.values()].map(p => p.color)); }

function addPlayer(conn, name) {
  const used = usedColors();
  const color = COLORS.find(c => !used.has(c)) || COLORS[Math.floor(Math.random() * COLORS.length)];
  const p = {
    id: nextId++, conn, name, color, x: 0, y: 0, vx: 0, vy: 0, angle: 0, hp: 100, alive: false,
    respawnAt: 0, invulnUntil: 0, cool: 0, power: null, powerUntil: 0, rockHitAt: 0,
    score: 0, kills: 0, deaths: 0, streak: 0, input: { u: 0, d: 0, l: 0, r: 0, f: 0, a: 0 },
  };
  players.set(p.id, p);
  respawn(p);
  feed({ msg: `${name} joined`, c: color });
  return p;
}

function respawn(p) {
  const s = freeSpot();
  Object.assign(p, { x: s.x, y: s.y, vx: 0, vy: 0, hp: 100, alive: true, invulnUntil: Date.now() + INVULN_MS, power: null });
  events.push({ t: 'spawn', x: p.x, y: p.y, c: p.color });
}

function feed(e) { events.push({ t: 'feed', ...e }); }

function fire(p) {
  p.cool = p.power === 'rapid' ? RAPID_CD : FIRE_CD;
  const spreads = p.power === 'triple' ? [-0.2, 0, 0.2] : [0];
  for (const s of spreads) {
    const a = p.angle + s;
    bullets.push({
      id: nextId++, owner: p.id, c: p.color, life: BULLET_LIFE,
      x: p.x + Math.cos(a) * (SHIP_R + 4), y: p.y + Math.sin(a) * (SHIP_R + 4),
      vx: Math.cos(a) * BULLET_SPEED + p.vx * 0.3, vy: Math.sin(a) * BULLET_SPEED + p.vy * 0.3,
    });
  }
  events.push({ t: 'shot', id: p.id });
}

function hurt(p, dmg, byId, now) {
  if (!p.alive || now < p.invulnUntil || round.state !== 'playing') return;
  if (p.power === 'shield') { events.push({ t: 'shield', x: p.x, y: p.y }); return; }
  p.hp -= dmg;
  events.push({ t: 'hit', x: p.x, y: p.y, c: p.color });
  if (p.hp <= 0) kill(p, byId, now);
}

function kill(p, byId, now) {
  p.alive = false; p.hp = 0; p.deaths++; p.streak = 0; p.power = null; p.respawnAt = now + RESPAWN_MS;
  events.push({ t: 'boom', x: p.x, y: p.y, c: p.color, big: 1 });
  const k = byId && byId !== p.id ? players.get(byId) : null;
  if (k) {
    k.kills++; k.streak++; k.score += 10 + (k.streak >= 3 ? 5 : 0);
    feed({ k: k.name, kc: k.color, v: p.name, vc: p.color });
    if (k.streak === 3) feed({ msg: `${k.name} is on a rampage!`, c: k.color });
    if (k.streak === 5) feed({ msg: `${k.name} is UNSTOPPABLE!`, c: k.color });
  } else {
    p.score = Math.max(0, p.score - 3);
    feed({ msg: `${p.name} got flattened by a rock`, c: p.color });
  }
}

function breakRock(r, i, byId) {
  rocks.splice(i, 1);
  events.push({ t: 'boom', x: r.x, y: r.y, c: '#8a9bb5' });
  const k = players.get(byId); if (k) k.score += 1;
  if (r.r > 26) for (let n = 0; n < 2; n++) addRock(r.r * 0.6, r.x + rand(-8, 8), r.y + rand(-8, 8));
  if (Math.random() < 0.12 && pickups.length < MAX_PICKUPS + 2) pickups.push({ id: nextId++, x: r.x, y: r.y, type: POWERS[Math.floor(Math.random() * POWERS.length)] });
}

function startRound() {
  round = { state: 'playing', endsAt: Date.now() + ROUND_MS, nextAt: 0, results: null };
  bullets = []; pickups = []; rocks = [];
  for (const p of players.values()) { Object.assign(p, { score: 0, kills: 0, deaths: 0, streak: 0 }); respawn(p); }
  feed({ msg: 'New round — fight!', c: '#ffffff' });
}

function endRound() {
  const results = [...players.values()].sort((a, b) => b.score - a.score)
    .map(p => ({ name: p.name, c: p.color, score: p.score, kills: p.kills, deaths: p.deaths }));
  round = { state: 'intermission', endsAt: 0, nextAt: Date.now() + INTERMISSION_MS, results };
  bullets = [];
}

function tick() {
  const now = Date.now(), dt = 1 / TICK_HZ;
  if (round.state === 'playing' && now >= round.endsAt) endRound();
  if (round.state === 'intermission' && now >= round.nextAt) startRound();
  const playing = round.state === 'playing';

  // players
  for (const p of players.values()) {
    if (!p.alive) { if (playing && now >= p.respawnAt) respawn(p); continue; }
    const i = p.input;
    let ax = (i.r ? 1 : 0) - (i.l ? 1 : 0), ay = (i.d ? 1 : 0) - (i.u ? 1 : 0);
    const m = Math.hypot(ax, ay) || 1;
    p.vx += (ax / m) * ACCEL * dt; p.vy += (ay / m) * ACCEL * dt;
    const drag = Math.max(0, 1 - DRAG * dt); p.vx *= drag; p.vy *= drag;
    const sp = Math.hypot(p.vx, p.vy); if (sp > MAX_SPEED) { p.vx *= MAX_SPEED / sp; p.vy *= MAX_SPEED / sp; }
    p.x += p.vx * dt; p.y += p.vy * dt;
    if (p.x < SHIP_R) { p.x = SHIP_R; p.vx = Math.abs(p.vx) * 0.6; }
    if (p.x > W - SHIP_R) { p.x = W - SHIP_R; p.vx = -Math.abs(p.vx) * 0.6; }
    if (p.y < SHIP_R) { p.y = SHIP_R; p.vy = Math.abs(p.vy) * 0.6; }
    if (p.y > H - SHIP_R) { p.y = H - SHIP_R; p.vy = -Math.abs(p.vy) * 0.6; }
    if (Number.isFinite(i.a)) p.angle = i.a;
    if (p.cool > 0) p.cool -= dt;
    if (i.f && p.cool <= 0 && playing) fire(p);
    if (p.power && now > p.powerUntil) p.power = null;
  }

  // bullets
  for (const b of bullets) { b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt; }
  bullets = bullets.filter(b => b.life > 0 && b.x > -20 && b.x < W + 20 && b.y > -20 && b.y < H + 20);

  // rocks
  for (const r of rocks) {
    r.x += r.vx * dt; r.y += r.vy * dt; r.rot += r.spin * dt;
    if (r.x < r.r) { r.x = r.r; r.vx = Math.abs(r.vx); } if (r.x > W - r.r) { r.x = W - r.r; r.vx = -Math.abs(r.vx); }
    if (r.y < r.r) { r.y = r.r; r.vy = Math.abs(r.vy); } if (r.y > H - r.r) { r.y = H - r.r; r.vy = -Math.abs(r.vy); }
  }

  // bullet collisions
  for (let bi = bullets.length - 1; bi >= 0; bi--) {
    const b = bullets[bi]; let hit = false;
    for (const p of players.values()) {
      if (p.id === b.owner || !p.alive) continue;
      if (dist(b, p) < SHIP_R + 3) { hurt(p, BULLET_DMG, b.owner, now); hit = true; break; }
    }
    if (!hit) for (let ri = rocks.length - 1; ri >= 0; ri--) {
      const r = rocks[ri];
      if (dist(b, r) < r.r) { hit = true; if (--r.hp <= 0) breakRock(r, ri, b.owner); else events.push({ t: 'chip', x: b.x, y: b.y }); break; }
    }
    if (hit) bullets.splice(bi, 1);
  }

  // ship vs rock, ship vs pickup
  for (const p of players.values()) {
    if (!p.alive) continue;
    for (const r of rocks) {
      const d = dist(p, r), min = SHIP_R + r.r;
      if (d < min && d > 0) {
        const nx = (p.x - r.x) / d, ny = (p.y - r.y) / d;
        p.x = r.x + nx * min; p.y = r.y + ny * min;
        p.vx = nx * 300; p.vy = ny * 300; r.vx -= nx * 40; r.vy -= ny * 40;
        if (now > p.rockHitAt) { p.rockHitAt = now + 600; hurt(p, 15, null, now); }
      }
    }
    for (let k = pickups.length - 1; k >= 0; k--) {
      const u = pickups[k];
      if (dist(p, u) < SHIP_R + 16) {
        pickups.splice(k, 1);
        if (u.type === 'heal') p.hp = Math.min(100, p.hp + 50);
        else { p.power = u.type; p.powerUntil = now + POWER_MS; }
        events.push({ t: 'pickup', id: p.id, type: u.type, x: u.x, y: u.y });
      }
    }
  }

  // ship vs ship bump
  const arr = [...players.values()].filter(p => p.alive);
  for (let a = 0; a < arr.length; a++) for (let b = a + 1; b < arr.length; b++) {
    const p = arr[a], q = arr[b], d = dist(p, q);
    if (d < SHIP_R * 2 && d > 0) {
      const nx = (p.x - q.x) / d, ny = (p.y - q.y) / d, push = (SHIP_R * 2 - d) / 2;
      p.x += nx * push; p.y += ny * push; q.x -= nx * push; q.y -= ny * push;
      p.vx += nx * 120; p.vy += ny * 120; q.vx -= nx * 120; q.vy -= ny * 120;
    }
  }

  // population
  if (playing) {
    const want = 6 + Math.min(players.size, 8);
    if (rocks.length < want && Math.random() < 0.02) addRock();
    if (pickups.length < MAX_PICKUPS && now - lastPickupAt > PICKUP_EVERY_MS) {
      lastPickupAt = now; const s = freeSpot(60);
      pickups.push({ id: nextId++, x: s.x, y: s.y, type: POWERS[Math.floor(Math.random() * POWERS.length)] });
    }
  }

  if (++tickNo % SEND_EVERY === 0) broadcast(now);
}

const r1 = v => Math.round(v * 10) / 10;
function broadcast(now) {
  const msg = {
    t: 's',
    rd: { st: round.state, left: round.state === 'playing' ? round.endsAt - now : round.nextAt - now, res: round.results },
    p: [...players.values()].map(p => ({
      id: p.id, n: p.name, c: p.color, x: r1(p.x), y: r1(p.y), a: r1(p.angle * 10) / 10, hp: p.hp, al: p.alive ? 1 : 0,
      iv: now < p.invulnUntil ? 1 : 0, pw: p.power, pl: p.power ? p.powerUntil - now : 0,
      s: p.score, k: p.kills, d: p.deaths, rs: p.alive ? 0 : Math.max(0, p.respawnAt - now),
    })),
    b: bullets.map(b => [b.id, r1(b.x), r1(b.y), b.c]),
    r: rocks.map(r => [r.id, r1(r.x), r1(r.y), r.r, r1(r.rot), r.seed]),
    u: pickups.map(u => [u.id, r1(u.x), r1(u.y), u.type]),
    ev: events,
  };
  events = [];
  const data = frame(0x1, Buffer.from(JSON.stringify(msg))); // one frame shared by every client
  for (const p of players.values()) if (p.conn.socket.writableLength < 256 * 1024) p.conn._raw(data); // slow client: drop this snapshot
}

function onConnect(conn) {
  let me = null;
  conn.onmessage = m => {
    if (m.t === 'join' && !me) {
      if (players.size >= 16) { conn.send({ t: 'full' }); return conn.close(); }
      const name = String(m.name || '').replace(/[^\p{L}\p{N} _\-.!]/gu, '').trim().slice(0, 14) || 'Pilot' + nextId;
      me = addPlayer(conn, name);
      conn.send({ t: 'welcome', id: me.id, W, H });
    } else if (m.t === 'in' && me) {
      const i = me.input;
      i.u = m.u ? 1 : 0; i.d = m.d ? 1 : 0; i.l = m.l ? 1 : 0; i.r = m.r ? 1 : 0; i.f = m.f ? 1 : 0;
      if (Number.isFinite(m.a)) i.a = m.a;
    }
  };
  conn.onclose = () => {
    if (me && players.delete(me.id)) feed({ msg: `${me.name} left`, c: me.color });
  };
}

for (let i = 0; i < 8; i++) addRock();
setInterval(tick, 1000 / TICK_HZ);

module.exports = { onConnect };
