// Container Yard — first-person shooter server. Self-running rooms, no host: Free-for-all, Search & Destroy (two teams,
// bomb plant/defuse, rounds) and Knives Only. Each room rotates through the maps and only starts a match with 2+ players.
// Human movement is client-authoritative (smooth); damage, cooldowns, projectiles, respawns, rounds and the bomb are server-side.
const { frame } = require('../../ws');
const P = require('./physics');
const { MAPS } = require('./maps');
const { WEAPONS, WI } = require('./weapons');
const Bots = require('./bots');

const TICK_HZ = 64, SEND_HZ = 32;                    // wake ~64 Hz, broadcast ~32 Hz per room
const NEED = 2;                                       // players (humans + bots) needed to start a match
// Bots keep a room playable when it is nearly empty: they top it up to BOT_FILL players (never more than BOT_MAX bots) while at least
// one human is inside, and leave one by one as humans join. FPS_BOTS=0 turns them off (set it in the Render environment).
const BOT_FILL = process.env.FPS_BOTS === undefined ? 3 : Math.max(0, Math.min(8, Number(process.env.FPS_BOTS) | 0)), BOT_MAX = 2;
const BOT_LEVELS = ['normal', 'easy'], BOT_LOOKS = 4; // difficulty per bot slot; number of outfits the client knows (public/fps.html LOOKS)
const BOT_CONN = { send() {}, _send() {}, _raw() {}, close() {}, socket: { writableLength: 0 } }; // bots have no socket
const STARTING_MS = 8000, INTERMISSION_MS = 12_000, INVULN_MS = 1500, PACK_RESPAWN_MS = 15_000;
const TIMEOUT_MS = 10_000, GHOST_MS = 120_000, MAX_BUFFER = 256 * 1024, ROOM_IDLE_MS = 60_000, LOBBY_PUSH_MS = 2000;
// Search & Destroy timings (ms) and distances (m)
const SD = {
  FREEZE: 5000, LIVE: 105_000, BOMB: 40_000, POST: 5000,
  PLANT_S: 3.2, DEFUSE_S: 7, HOLD_MOVE: .6, DEFUSE_R: 1.6, PICK_R: 1.2, BLAST_R: 12,
  SWAP_AT: 6, TARGET: 6,
};
const COLORS = ['#f2c230', '#4fd16a', '#b45cf0', '#ff8a3a', '#3ae0c8', '#ff5cb8', '#9fb4ff', '#e0e0e0', '#8be04f', '#f07a9a', '#5ad1ff', '#d9a066', '#e8443a', '#3a9be8'];
const TEAMS = [{ name: 'RED', color: '#e8443a' }, { name: 'BLUE', color: '#3a9be8' }];
const KNIFE = WEAPONS[WI.knife];
const KIND = { frag: 1, fireball: 2, knife: 3, flash: 4 }; // wire ids of projectiles in the snapshot's rk entries (0 was the removed rocket)
const FRAG = WEAPONS[WI.frag], FLASH = WEAPONS[WI.flash];
const NADE_GAP_MS = 650, FLASH_MAX_DS = 60; // min time between throws; longest blindness in tenths of a second
const WHY = { elim: 'enemy team eliminated', bomb: 'the bomb exploded', defuse: 'bomb defused', time: 'time ran out' };

const idx = ids => ids.map(id => WI[id]).filter(i => i !== undefined).sort((a, b) => a - b);
// gr: grenades (frag + flash) are carried in this mode; Knives Only has none
const MODES = {
  ffa: { id: 'ffa', name: 'Free-for-all', teams: false, allowed: WEAPONS.map((w, i) => i).filter(i => !WEAPONS[i].hostOnly && !WEAPONS[i].equip), kills: 25, timeMs: 8 * 60_000, respawnMs: 3000, max: 12, packs: true, gr: true },
  snd: { id: 'snd', name: 'Search & Destroy', teams: true, allowed: idx(['pistol', 'magnum', 'smg', 'ar', 'burst', 'lmg', 'shotgun', 'rail', 'knife']), target: SD.TARGET, respawnMs: 0, max: 10, packs: false, gr: true },
  knife: { id: 'knife', name: 'Knives Only', teams: false, allowed: idx(['knife']), kills: 15, timeMs: 6 * 60_000, respawnMs: 2000, max: 12, packs: true, gr: false },
};
const MODE_ORDER = ['ffa', 'snd', 'knife'];

const r2 = v => Math.round(v * 100) / 100;
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const centroid = pts => pts.reduce((c, p) => [c[0] + p[0] / pts.length, c[1] + p[1] / pts.length], [0, 0]);
const vec3 = (v, fb) => (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? v : fb);

let nextId = 1; // one id counter for players and projectiles across every room

// ---------- map preparation (collision + S&D data with safe fallbacks) ----------
const mapCache = new Map();
function prepMap(M) {
  let c = mapCache.get(M.id);
  if (c) return c;
  const COL = P.aabbs(M.boxes);
  const okPts = a => Array.isArray(a) && a.length > 0 && a.every(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  let teamSpawns = M.teamSpawns;
  if (!(Array.isArray(teamSpawns) && teamSpawns.length === 2 && okPts(teamSpawns[0]) && okPts(teamSpawns[1]))) {
    const a = M.spawns.filter(s => s[0] < M.w / 2), b = M.spawns.filter(s => s[0] >= M.w / 2);
    teamSpawns = a.length && b.length ? [a, b] : [M.spawns, M.spawns]; // fallback: split FFA spawns by x half
  }
  let sites = (Array.isArray(M.sites) ? M.sites : []).filter(s => s && Number.isFinite(s.x) && Number.isFinite(s.z)).slice(0, 2)
    .map((s, i) => ({ n: s.n === 'A' || s.n === 'B' ? s.n : 'AB'[i], x: s.x, z: s.z, r: Number.isFinite(s.r) && s.r > 0 ? s.r : 4 }));
  if (sites.length < 2) { // fallback: the two spawn points furthest apart (defender half if it has 2+ points), radius 4
    const pool = teamSpawns[1].length >= 2 ? teamSpawns[1] : M.spawns;
    let best = [pool[0], pool[pool.length - 1]], bd = -1;
    for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) {
      const d = Math.hypot(pool[i][0] - pool[j][0], pool[i][1] - pool[j][1]);
      if (d > bd) { bd = d; best = [pool[i], pool[j]]; }
    }
    sites = [{ n: 'A', x: best[0][0], z: best[0][1], r: 4 }, { n: 'B', x: best[1][0], z: best[1][1], r: 4 }];
  }
  c = { COL, teamSpawns, sites, nav: null, M };
  mapCache.set(M.id, c);
  return c;
}

// ============================================================ Room
class Room {
  constructor(mode, num, mapIdx) {
    this.mode = mode; this.M = MODES[mode]; this.num = num;
    this.id = `${mode}-${num}`; this.name = `${this.M.name} #${num}`;
    this.allowed = new Set(this.M.allowed);
    this.players = new Map(); this.projectiles = []; this.events = []; this.packs = [];
    this.ghosts = new Map();  // name -> { kills, deaths, team, matchId, until } for reconnecting players
    this.matchId = 0; this.lastSend = 0; this.emptySince = Date.now();
    this.sd = null;           // Search & Destroy match state while a match is running
    this.bots = [];           // bot players (also in this.players); see syncBots
    this.botApi = {
      G: this, spawnProjectile: (p, w, o, d) => this.spawnProjectile(p, w, o, d), hitscan: (p, w, o, dirs, now) => this.botShot(p, w, o, dirs, now),
      isEnemy: (a, b) => this.isEnemy(a, b), isEnabled: (p, i) => this.allowed.has(i), firstEnabled: () => this.M.allowed[0],
    };
    this.loadMap(mapIdx);
    this.round = { state: 'waiting', endsAt: 0, nextAt: 0, results: null, next: null, win: null };
  }
  get snd() { return this.mode === 'snd'; }
  get n() { return this.players.size - this.bots.length; } // humans (what the lobby and the room limit count)
  get total() { return this.players.size; }                 // humans + bots (what starts a match)
  get NAV() { const c = this.mc; return c.nav || (c.nav = P.makeNav(c.M, c.COL)); } // bot navigation grid, built on first use per map
  info() { return { id: this.id, name: this.name, mode: this.mode, modeName: this.M.name, map: this.MAP.name, n: this.n, max: this.M.max, st: this.round.state, bt: this.bots.length }; }

  loadMap(i) {
    this.mapIdx = ((i % MAPS.length) + MAPS.length) % MAPS.length; this.MAP = MAPS[this.mapIdx];
    const c = prepMap(this.MAP);
    this.COL = c.COL; this.TS = c.teamSpawns; this.SITES = c.sites; this.mc = c;
    this.packs = this.M.packs ? this.MAP.packs.map(([x, z]) => ({ x, z, readyAt: 0 })) : [];
    this.projectiles = [];
  }
  mapInfo() {
    const M = this.MAP;
    return { id: M.id, name: M.name, w: M.w, d: M.d, theme: M.theme, boxes: M.boxes, packs: this.M.packs ? M.packs : [], sites: this.SITES, teamSpawns: this.TS };
  }
  ev(e) { this.events.push(e); }
  feed(msg, c) { this.ev({ t: 'feed', msg, c }); }
  sendAll(obj) { const s = Buffer.from(JSON.stringify(obj)); for (const p of this.players.values()) p.conn._send(0x1, s); }
  isEnemy(a, b) { return a !== b && (!this.snd || a.team !== b.team); }
  colorOf(p) { return this.snd && p.team >= 0 ? TEAMS[p.team].color : p.color; }
  att() { return this.sd ? this.sd.att : 0; }
  sideOf(p) { return p.team === this.att() ? 0 : 1; } // 0 = attacker side spawns, 1 = defender side
  // can anybody deal damage right now?
  canFight() {
    if (this.round.state !== 'playing') return false;
    return !this.snd || (!!this.sd && (this.sd.ph === 'live' || this.sd.ph === 'planted'));
  }

  // ---------- players ----------
  makePlayer(name, conn) {
    const used = new Set([...this.players.values()].map(p => p.color));
    return {
      id: nextId++, conn, name, color: COLORS.find(c => !used.has(c)) || COLORS[nextId % COLORS.length], team: -1,
      x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, w: this.M.allowed[0], hp: 100, alive: false, life: 0,
      respawnAt: 0, invulnUntil: 0, kills: 0, deaths: 0, streak: 0, lastFire: {}, kn: KNIFE.throws, knAt: 0, lastThrow: 0, lo: -1, nf: 0, ns: 0, lastNade: 0,
      ping: 0, fps: 0, lastMsg: Date.now(), lastSt: 0, cr: 0, useOn: false, anchor: null,
    };
  }
  teamCounts(except) {
    const c = [0, 0];
    for (const p of this.players.values()) if (p !== except && p.team >= 0) c[p.team]++;
    return c;
  }
  assignTeam(p) {
    if (!this.snd) { p.team = -1; return; }
    const c = this.teamCounts(p);
    p.team = c[0] === c[1] ? Math.floor(Math.random() * 2) : c[0] < c[1] ? 0 : 1;
  }
  // S&D: keep the teams within one player of each other (newest players move first)
  balance(now, respawnMoved) {
    if (!this.snd) return;
    for (let guard = 0; guard < 12; guard++) {
      const c = this.teamCounts(), big = c[0] > c[1] ? 0 : 1;
      if (Math.abs(c[0] - c[1]) <= 1) return;
      const p = [...this.players.values()].filter(q => q.team === big).sort((a, b) => b.id - a.id)[0];
      p.team = 1 - big;
      this.feed(`${p.name} moved to ${TEAMS[p.team].name} to balance the teams`, TEAMS[p.team].color);
      if (respawnMoved) this.spawn(p, now);
    }
  }

  // pick a spawn point: S&D → own side's team spawns, else the FFA spawn furthest from enemies
  spawnPoint(p) {
    if (this.snd && p.team >= 0) {
      const side = this.sideOf(p), pts = this.TS[side], others = [...this.players.values()].filter(o => o !== p && o.alive);
      let best = pts[0], bestScore = -Infinity;
      for (const s of pts) {
        let d = 40;
        for (const o of others) d = Math.min(d, Math.hypot(o.x - s[0], o.z - s[1]));
        const score = d + Math.random() * .5;
        if (score > bestScore) { bestScore = score; best = s; }
      }
      return best;
    }
    const enemies = [...this.players.values()].filter(o => o.alive && this.isEnemy(p, o));
    let best = this.MAP.spawns[0], bestScore = -Infinity;
    for (const s of this.MAP.spawns) {
      let d = 1e9;
      for (const e of enemies) d = Math.min(d, Math.hypot(e.x - s[0], e.z - s[1]));
      const score = Math.min(d, 40) + Math.random() * 4;
      if (score > bestScore) { bestScore = score; best = s; }
    }
    return best;
  }
  spawn(p, now, pt) {
    pt = pt || this.spawnPoint(p);
    let face = [this.MAP.w / 2, this.MAP.d / 2];
    if (this.snd && p.team >= 0) face = centroid(this.TS[1 - this.sideOf(p)]);
    let yaw = Math.atan2(-(face[0] - pt[0]), -(face[1] - pt[1]));
    if (!Number.isFinite(yaw)) yaw = 0;
    Object.assign(p, {
      x: pt[0], y: 0, z: pt[1], vx: 0, vz: 0, yaw, pitch: 0, hp: 100, alive: true, streak: 0, kn: KNIFE.throws, knAt: 0,
      invulnUntil: this.snd ? 0 : now + INVULN_MS, useOn: false, anchor: { x: pt[0], z: pt[1] },
      nf: this.M.gr ? FRAG.count : 0, ns: this.M.gr ? FLASH.count : 0, // grenades are per life
    });
    // first spawn, or after changing the starting weapon: the chosen loadout (else the mode's first weapon); every later spawn: the weapon held at death
    if (!(p.life > 0 && !p.loNew && this.allowed.has(p.w))) p.w = this.allowed.has(p.lo) ? p.lo : this.M.allowed[0];
    p.loNew = false;
    if (p.bot) { Bots.init(this.botApi); Bots.onSpawn(p); }
    p.life++;
    this.ev({ t: 'spawn', id: p.id, l: p.life, x: p.x, y: 0, z: p.z, yaw, w: p.w });
  }
  // starting weapon: a gun id string from the client, accepted only if this room allows it (never host-only, equipment or removed weapons)
  setLoadout(p, id) {
    const i = typeof id === 'string' && id.length < 16 && Object.hasOwn(WI, id) ? WI[id] : -1;
    const lo = i >= 0 && this.allowed.has(i) && !WEAPONS[i].melee ? i : -1;
    if (lo !== p.lo) p.loNew = true; p.lo = lo;
  }
  // put a player who must spectate (S&D mid-round join) at their side without making them alive
  park(p) {
    const pt = this.spawnPoint(p);
    Object.assign(p, { x: pt[0], y: 0, z: pt[1], alive: false, hp: 0, respawnAt: 0, useOn: false });
  }

  damage(t, dmg, by, w, hs, now) {
    if (!t.alive || dmg <= 0 || !this.canFight() || now < t.invulnUntil) return;
    if (by && by !== t && !this.isEnemy(by, t)) return; // no friendly fire
    const was = t.hp; t.hp = Math.max(0, Math.round(t.hp - dmg));
    this.ev({ t: 'hurt', id: t.id, by: by ? by.id : 0, x: by ? by.x : t.x, z: by ? by.z : t.z, hs: hs ? 1 : 0, m: WEAPONS[w] && WEAPONS[w].melee ? 1 : 0, d: was - t.hp });
    if (t.bot) { Bots.init(this.botApi); Bots.onHurt(t, by, now); }
    if (t.hp <= 0) this.kill(t, by, w, hs, now);
  }
  kill(t, by, w, hs, now, bomb) {
    t.alive = false; t.deaths++; t.streak = 0; t.useOn = false; t.hp = 0;
    t.respawnAt = now + (this.M.respawnMs || 0);
    const sd = this.sd;
    if (sd) {
      if (sd.bomb.st === 'carried' && sd.bomb.by === t.id) this.dropBomb(t);
      if (sd.act && sd.act.id === t.id) sd.act = null;
    }
    if (bomb) { this.ev({ t: 'kill', k: t.id, v: t.id, w, hs: 0, bomb: 1 }); return; }
    if (by && by !== t) {
      by.kills++; by.streak++;
      this.ev({ t: 'kill', k: by.id, v: t.id, w, hs: hs === 2 ? 2 : hs ? 1 : 0 });
      const s = by.streak, c = this.colorOf(by);
      if (s === 3) this.feed(`${by.name} is on a 3 kill streak`, c);
      if (s === 5) this.feed(`${by.name} is on a RAMPAGE (5)`, c);
      if (s === 10) this.feed(`${by.name} is UNSTOPPABLE (10)`, c);
      if (!this.snd && by.kills >= this.M.kills) this.endMatch(now);
    } else {
      t.kills = Math.max(0, t.kills - 1);
      this.ev({ t: 'kill', k: t.id, v: t.id, w, hs: 0 });
    }
  }

  // ---------- weapons ----------
  // attacker behind the victim (victim facing away)?
  static behind(p, t) {
    const fx = -Math.sin(t.yaw), fz = -Math.cos(t.yaw), dx = p.x - t.x, dz = p.z - t.z, L = Math.hypot(dx, dz) || 1;
    return (fx * dx + fz * dz) / L < -.35;
  }
  // damage for n pellets (hs of them headshots); melee hits count once, backstabs kill. Returns [dmg, flag] where flag 2 = backstab.
  static hitDamage(p, t, W, n, hs) {
    if (W.melee) return Room.behind(p, t) ? [W.backstab, 2] : [W.dmg, 0];
    return [W.dmg * (n - hs) + W.dmg * W.head * hs, hs > 0 ? 1 : 0];
  }
  spawnProjectile(p, w, o, d, kind, speed) {
    const W = WEAPONS[w], len = Math.hypot(d.x, d.y, d.z) || 1;
    kind = kind || W.projectile; speed = speed || W.speed;
    this.projectiles.push({ id: nextId++, kind, w, owner: p.id, x: o.x, y: o.y, z: o.z, vx: d.x / len * speed, vy: d.y / len * speed + (kind === 'knife' ? 1 : W.lob || 0), vz: d.z / len * speed, age: 0 });
    this.ev({ t: 'shot', id: p.id, w, o: [o.x, o.y, o.z], e: [] });
  }
  onFire(p, m, now) {
    if (!p.alive || m.l !== p.life || !this.canFight()) return;
    const W = WEAPONS[m.w];
    if (!W) return;
    if (W.equip) return this.throwNade(p, m, W, now);
    if (!this.allowed.has(m.w)) return;
    const o = vec3(m.o, [p.x, p.y + 1.6, p.z]);
    if (m.throw) { // thrown knife
      if (!W.melee || p.kn <= 0 || now - p.lastThrow < 450) return;
      const d = vec3(m.d, [0, 0, -1]);
      p.kn--; p.lastThrow = now; p.w = m.w; if (p.knAt < now) p.knAt = now + W.throwRegen * 1000;
      return this.spawnProjectile(p, m.w, { x: o[0], y: o[1], z: o[2] }, { x: d[0], y: d[1], z: d[2] }, 'knife', W.throwSpeed);
    }
    const gap = (W.burst ? W.burstGap : W.rate) * 1000 * .7;
    if (now - (p.lastFire[m.w] || 0) < gap) return;
    p.lastFire[m.w] = now; p.w = m.w;
    if (W.projectile) {
      const d = vec3(m.d, [0, 0, -1]);
      return this.spawnProjectile(p, m.w, { x: o[0], y: o[1], z: o[2] }, { x: d[0], y: d[1], z: d[2] });
    }
    const ends = (Array.isArray(m.e) ? m.e : []).slice(0, W.pellets).filter(e => Array.isArray(e) && e.length === 3 && e.every(Number.isFinite));
    this.ev({ t: 'shot', id: p.id, w: m.w, o, e: ends });
    let pellets = W.pellets;
    for (const h of (Array.isArray(m.hits) ? m.hits : [])) {
      if (!Array.isArray(h) || pellets <= 0) break;
      const t = this.players.get(h[0]);
      if (!t || t === p || !t.alive || !this.isEnemy(p, t)) continue;
      if (Math.hypot(t.x - p.x, t.y - p.y, t.z - p.z) > W.range + (W.melee ? 1.2 : 3)) continue;
      const n = Math.max(0, Math.min(pellets, h[1] | 0)), hs = Math.max(0, Math.min(n, h[2] | 0));
      pellets -= n;
      const [dmg, flag] = Room.hitDamage(p, t, W, n, hs);
      this.damage(t, dmg, p, m.w, flag, now);
    }
  }
  // frag / flashbang: counts, cooldown and the spawn point are checked here; the throw direction is the client's aim
  throwNade(p, m, W, now) {
    const frag = W === FRAG, k = frag ? 'nf' : 'ns';
    if (!this.M.gr || p[k] <= 0 || now - p.lastNade < NADE_GAP_MS) return;
    const eye = [p.x, p.y + 1.6, p.z], d = vec3(m.d, [0, 0, -1]);
    let o = vec3(m.o, eye);
    if (Math.hypot(o[0] - eye[0], o[1] - eye[1], o[2] - eye[2]) > 2.5) o = eye; // a modified client cannot throw from across the map
    p[k]--; p.lastNade = now;
    this.spawnProjectile(p, m.w, { x: o[0], y: o[1], z: o[2] }, { x: d[0], y: d[1], z: d[2] });
  }
  // a bot's hitscan shot: same rays, hit boxes and damage rules as a human's reported hits, but resolved here
  botShot(p, w, o, dirs, now) {
    const W = WEAPONS[w], ends = [], hit = new Map();
    for (const d of dirs) {
      let t = P.worldHit(this.COL, o, d, W.range), who = null, head = false;
      for (const q of this.players.values()) {
        if (q === p || !q.alive || !this.isEnemy(p, q)) continue;
        const th = P.rayBox(o, d, P.headBox(q)), tb = P.rayBox(o, d, P.bodyBox(q));
        if (th !== null && th < t) { t = th; who = q; head = true; }
        if (tb !== null && tb < t) { t = tb; who = q; head = false; }
      }
      ends.push([r2(o.x + d.x * t), r2(o.y + d.y * t), r2(o.z + d.z * t)]);
      if (who) { const h = hit.get(who) || [0, 0]; h[0]++; if (head) h[1]++; hit.set(who, h); }
    }
    this.ev({ t: 'shot', id: p.id, w, o: [r2(o.x), r2(o.y), r2(o.z)], e: ends });
    for (const [q, [n, hs]] of hit) { const [dmg, flag] = Room.hitDamage(p, q, W, n, hs); this.damage(q, dmg, p, w, flag, now); }
  }
  // keep the bot count right for the humans inside: top up while at least one human is here, drop the newest as humans join
  syncBots(now) {
    const humans = this.players.size - this.bots.length;
    const want = humans ? Math.max(0, Math.min(BOT_MAX, BOT_FILL - humans)) : 0;
    while (this.bots.length > want) this.dropBot(now);
    while (this.bots.length < want) this.addBot(now);
  }
  addBot(now) {
    const used = new Set([...this.players.values()].map(q => q.name)), look = [1, 2, 3, 4].find(l => l <= BOT_LOOKS && !this.bots.some(b => b.lk === l)) || 1;
    const p = this.makePlayer(Bots.pickName(used), BOT_CONN);
    Object.assign(p, { bot: Bots.create(BOT_LEVELS[this.bots.length % BOT_LEVELS.length]), lk: look, vy: 0, onGround: true });
    if (this.snd) this.assignTeam(p);
    this.players.set(p.id, p); this.bots.push(p);
    if (this.snd && this.sd && this.round.state === 'playing' && this.sd.ph !== 'freeze') this.park(p); // same rule as humans: wait for the next round
    else this.spawn(p, now);
    if (this.snd) this.balance(now, false);
  }
  dropBot(now) {
    let p = this.bots[this.bots.length - 1];
    if (this.snd) { const c = this.teamCounts(), big = c[0] > c[1] ? 0 : c[1] > c[0] ? 1 : -1; p = [...this.bots].reverse().find(b => b.team === big) || p; }
    this.remove(p, now);
  }
  // visible from a to b, with no wall between?
  clear(ax, ay, az, bx, by, bz) { return P.los(this.COL, { x: ax, y: ay, z: az }, { x: bx, y: by, z: bz }); }
  // flashbang: blindness in tenths of a second per player, from distance, facing and walls (self included, teammates spared in S&D)
  flashBang(r, owner) {
    const out = [], R = FLASH.radius;
    for (const p of this.players.values()) {
      if (!p.alive || (this.snd && owner && p !== owner && p.team === owner.team)) continue;
      const ey = p.y + (p.cr ? 1.1 : 1.6), dx = r.x - p.x, dy = r.y - ey, dz = r.z - p.z, d = Math.hypot(dx, dy, dz);
      if (d > R || !this.clear(r.x, r.y + .15, r.z, p.x, ey, p.z)) continue;
      const cp = Math.cos(p.pitch), dot = d < .3 ? 1 : (-Math.sin(p.yaw) * cp * dx + Math.sin(p.pitch) * dy - Math.cos(p.yaw) * cp * dz) / d;
      const face = dot > .45 ? 1 : dot > -.2 ? .4 : .14, ds = Math.round(FLASH_MAX_DS * face * (1 - .65 * d / R));
      if (ds >= 3) out.push([p.id, ds]);
    }
    this.ev({ t: 'fb', x: r2(r.x), y: r2(r.y), z: r2(r.z), b: out });
  }
  knifeHit(r, now) {
    const t = r.hitP, owner = this.players.get(r.owner), W = WEAPONS[r.w];
    this.ev({ t: 'stick', x: r.x, y: r.y, z: r.z, h: t ? 1 : 0 });
    if (!t) return;
    const head = r.y > t.y + 1.47;
    this.damage(t, W.throwDmg * (head ? 1.5 : 1), owner || null, r.w, head ? 1 : 0, now);
  }
  explode(r, now) {
    this.ev({ t: 'boom', x: r2(r.x), y: r2(r.y), z: r2(r.z), k: KIND[r.kind] || 0 });
    const W = WEAPONS[r.w], owner = this.players.get(r.owner);
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const d = Math.hypot(p.x - r.x, p.y + .9 - r.y, p.z - r.z);
      if (d >= W.radius) continue;
      if (W.equip && !this.clear(r.x, r.y + .15, r.z, p.x, p.y + 1.0, p.z) && !this.clear(r.x, r.y + .15, r.z, p.x, p.y + 1.6, p.z)) continue; // frags do not go through walls
      const f = 1 - Math.max(0, d - .5) / (W.radius - .5);
      this.damage(p, W.dmg * f * (p === owner ? (W.self ?? .35) : 1), owner || null, r.w, false, now);
    }
  }
  stepProjectiles(dt, now) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const r = this.projectiles[i]; r.age += dt;
      const W = WEAPONS[r.w], owner = this.players.get(r.owner), nade = W.equip;
      let boom = false;
      for (let s = 0; s < 4 && !boom; s++) {
        const h = dt / 4, px = r.x, py = r.y, pz = r.z;
        if (nade) r.vy -= P.GRAV * .8 * h;
        else if (r.kind === 'knife') r.vy -= P.GRAV * .35 * h;
        r.x += r.vx * h; r.y += r.vy * h; r.z += r.vz * h;
        if (nade) { // grenades bounce off the map edge and the ceiling instead of vanishing
          if (r.x < .1 || r.x > this.MAP.w - .1) { r.x = px; r.vx *= -.5; }
          if (r.z < .1 || r.z > this.MAP.d - .1) { r.z = pz; r.vz *= -.5; }
          if (r.y > 30) { r.y = py; r.vy = -Math.abs(r.vy) * .3; }
        } else if (r.x < 0 || r.z < 0 || r.x > this.MAP.w || r.z > this.MAP.d || r.y > 30) { boom = true; break; }
        if (!nade) for (const p of this.players.values()) { // grenades roll past players: only the fuse sets them off
          if (!p.alive || (p.id === r.owner && r.age < .3) || (owner && p !== owner && !this.isEnemy(owner, p))) continue;
          const hr = W.hitR || .5;
          if (Math.hypot(p.x - r.x, p.z - r.z) < hr && r.y > p.y - hr * .5 && r.y < p.y + 1.85 + hr * .5) { boom = true; r.hitP = p; break; }
        }
        if (boom) break;
        if (!nade) {
          if (r.y <= (W.hitR ? W.hitR * .4 : .05) || this.COL.some(b => r.x > b.minX && r.x < b.maxX && r.z > b.minZ && r.z < b.maxZ && r.y > b.minY && r.y < b.maxY)) boom = true;
        } else {
          if (r.y <= .08) { r.y = .08; r.vy = Math.abs(r.vy) * .45; r.vx *= .7; r.vz *= .7; if (Math.abs(r.vy) > 1.5) this.ev({ t: 'bounce', x: r2(r.x), y: r2(r.y), z: r2(r.z) }); }
          for (const b of this.COL) {
            if (!(r.x > b.minX && r.x < b.maxX && r.z > b.minZ && r.z < b.maxZ && r.y > b.minY && r.y < b.maxY)) continue;
            const wasInX = px > b.minX && px < b.maxX, wasInZ = pz > b.minZ && pz < b.maxZ;
            r.x = px; r.y = py; r.z = pz;
            if (!wasInX) r.vx *= -.5; else if (!wasInZ) r.vz *= -.5; else { r.vy = py >= b.maxY ? Math.abs(r.vy) * .45 : -Math.abs(r.vy) * .5; r.vx *= .7; r.vz *= .7; }
            this.ev({ t: 'bounce', x: r2(r.x), y: r2(r.y), z: r2(r.z) });
            break;
          }
        }
      }
      if (boom || r.age > (nade ? W.fuse : 4)) {
        this.projectiles.splice(i, 1);
        if (r.kind === 'knife') this.knifeHit(r, now); else if (r.kind === 'flash') this.flashBang(r, owner); else this.explode(r, now);
      }
    }
  }

  // ---------- room life cycle: waiting → starting → playing → intermission → (next map) ----------
  resetScores() { for (const p of this.players.values()) Object.assign(p, { kills: 0, deaths: 0, streak: 0 }); }
  setWaiting(now, dropped) {
    this.round = { state: 'waiting', endsAt: 0, nextAt: 0, results: null, next: null, win: null };
    this.sd = null; this.projectiles = [];
    for (const p of this.players.values()) { p.useOn = false; if (!p.alive) this.spawn(p, now); }
    this.ev({ t: 'match', st: 'waiting' });
    if (dropped) this.feed('Not enough players — waiting for another player', '#ffc531');
  }
  setStarting(now) {
    this.round = { state: 'starting', endsAt: now + STARTING_MS, nextAt: 0, results: null, next: null, win: null };
    this.balance(now, true);
    for (const p of this.players.values()) if (!p.alive) this.spawn(p, now);
    this.ev({ t: 'match', st: 'starting' });
    this.feed(`Match starts in ${Math.round(STARTING_MS / 1000)} seconds`, '#ffc531');
  }
  startMatch(now) {
    this.matchId++; this.ghosts.clear(); this.projectiles = [];
    for (const k of this.packs) k.readyAt = 0;
    this.round = { state: 'playing', startedAt: now, endsAt: this.snd ? 0 : now + this.M.timeMs, nextAt: 0, results: null, next: null, win: null };
    this.resetScores();
    this.ev({ t: 'match', st: 'playing' });
    if (this.snd) {
      this.feed(`${this.MAP.name} — Search & Destroy, first team to ${SD.TARGET} rounds`, '#ffffff');
      this.sd = { rnd: 0, att: 0, wins: [0, 0], ph: 'freeze', phEnd: now, bomb: { st: 'carried', by: 0, x: 0, y: 0, z: 0, site: null }, act: null };
      this.sdRound(now);
    } else {
      for (const p of this.players.values()) this.spawn(p, now);
      this.feed(`${this.MAP.name} — ${this.M.name}, first to ${this.M.kills} kills`, '#ffffff');
    }
  }
  endMatch(now) {
    if (this.round.state !== 'playing') return;
    const list = [...this.players.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    const results = list.map(p => ({ id: p.id, n: p.name, c: this.colorOf(p), k: p.kills, d: p.deaths, b: 0, tm: p.team, gl: 0 }));
    let win = null;
    if (this.snd && this.sd) {
      const [a, b] = this.sd.wins; win = a === b ? -1 : a > b ? 0 : 1;
      if (this.sd.act) this.sd.act = null;
      this.feed(win >= 0 ? `${TEAMS[win].name} wins the match ${Math.max(a, b)}–${Math.min(a, b)}` : 'The match is a draw', win >= 0 ? TEAMS[win].color : '#ffffff');
    } else if (list.length) this.feed(`${list[0].name} wins the match with ${list[0].kills} kills`, this.colorOf(list[0]));
    for (const p of this.players.values()) p.useOn = false;
    this.round = { state: 'intermission', endsAt: 0, nextAt: now + INTERMISSION_MS, results, next: MAPS[(this.mapIdx + 1) % MAPS.length].name, win };
  }
  nextMap(now) {
    this.loadMap(this.mapIdx + 1);
    this.sendAll({ t: 'map', map: this.mapInfo(), mi: this.mapIdx });
    this.sd = null; this.resetScores();
    const enough = this.total >= NEED;
    this.round = { state: enough ? 'starting' : 'waiting', endsAt: enough ? now + STARTING_MS : 0, nextAt: 0, results: null, next: null, win: null };
    this.balance(now, false);
    for (const p of this.players.values()) this.spawn(p, now);
    this.ev({ t: 'match', st: this.round.state });
    this.feed(enough ? `${this.MAP.name} — match starts in ${Math.round(STARTING_MS / 1000)} seconds` : `${this.MAP.name} — waiting for another player`, '#ffc531');
  }

  // ---------- Search & Destroy ----------
  sdRound(now) {
    const sd = this.sd;
    sd.rnd++;
    sd.att = sd.rnd >= SD.SWAP_AT ? 1 : 0;
    sd.ph = 'freeze'; sd.phEnd = now + SD.FREEZE; sd.act = null;
    this.projectiles = [];
    if (sd.rnd === SD.SWAP_AT) this.feed('Half time — sides swapped', '#ffc531');
    this.balance(now, false);
    for (let side = 0; side < 2; side++) { // everyone back to their side, on distinct points
      const team = side === 0 ? sd.att : 1 - sd.att, pts = shuffle(this.TS[side].slice());
      [...this.players.values()].filter(p => p.team === team).forEach((p, i) => this.spawn(p, now, pts[i % pts.length]));
    }
    const atk = [...this.players.values()].filter(p => p.alive && p.team === sd.att && !p.bot); // bots do not plant, so a human carries the bomb
    if (atk.length) {
      const c = atk[Math.floor(Math.random() * atk.length)];
      sd.bomb = { st: 'carried', by: c.id, x: c.x, y: c.y, z: c.z, site: null };
    } else {
      const s = this.TS[0][0];
      sd.bomb = { st: 'dropped', by: 0, x: s[0], y: 0, z: s[1], site: null };
    }
    this.feed(`Round ${sd.rnd} — ${TEAMS[sd.att].name} attacks, ${TEAMS[1 - sd.att].name} defends`, TEAMS[sd.att].color);
  }
  sdAlive() {
    const a = [0, 0];
    for (const p of this.players.values()) if (p.alive && p.team >= 0) a[p.team]++;
    return a;
  }
  groundY(x, z, y) { return P.groundAt(this.COL, x, z, y + .05); }
  siteAt(p) {
    if (Math.abs(p.y - this.groundY(p.x, p.z, p.y)) > .2) return null; // must be standing on something, not mid-jump
    for (const s of this.SITES) if (Math.hypot(p.x - s.x, p.z - s.z) < s.r) return s;
    return null;
  }
  nearBomb(p) {
    const b = this.sd.bomb;
    return Math.hypot(p.x - b.x, p.z - b.z) < SD.DEFUSE_R && Math.abs(p.y - b.y) < 2;
  }
  dropBomb(p) {
    const b = this.sd.bomb, x = p ? p.x : b.x, z = p ? p.z : b.z, y0 = p ? p.y : b.y;
    const y = r2(this.groundY(x, z, y0));
    this.sd.bomb = { st: 'dropped', by: 0, x: r2(x), y, z: r2(z), site: null };
    if (this.sd.act && this.sd.act.kind === 'plant') this.sd.act = null;
    this.ev({ t: 'bombdrop', x: r2(x), y, z: r2(z) });
  }
  roundWin(team, why, now) {
    const sd = this.sd;
    sd.wins[team]++; sd.ph = 'post'; sd.phEnd = now + SD.POST; sd.act = null;
    this.projectiles = [];
    this.ev({ t: 'rwin', team, why });
    this.feed(`${TEAMS[team].name} wins the round — ${WHY[why]}`, TEAMS[team].color);
  }
  bombExplode(now) {
    const b = this.sd.bomb;
    b.st = 'exploded';
    this.ev({ t: 'bomb', x: b.x, y: b.y, z: b.z });
    for (const p of this.players.values()) {
      if (!p.alive || Math.hypot(p.x - b.x, p.y + .9 - b.y, p.z - b.z) >= SD.BLAST_R) continue;
      this.ev({ t: 'hurt', id: p.id, by: 0, x: b.x, z: b.z, hs: 0, m: 0 });
      this.kill(p, null, -1, 0, now, true);
    }
  }
  // plant / defuse: server-authoritative progress while E is held
  sdAction(dt, now) {
    const sd = this.sd;
    let a = sd.act;
    if (a) {
      const p = this.players.get(a.id);
      const ok = p && p.alive && p.useOn && Math.hypot(p.x - a.x0, p.z - a.z0) <= SD.HOLD_MOVE && (a.kind === 'plant'
        ? sd.ph === 'live' && sd.bomb.st === 'carried' && sd.bomb.by === p.id && (this.siteAt(p) || {}).n === a.site
        : sd.ph === 'planted' && p.team !== sd.att && this.nearBomb(p));
      if (!ok) a = sd.act = null;
    }
    if (!a) {
      for (const p of this.players.values()) {
        if (!p.alive || !p.useOn) continue;
        if (sd.ph === 'live' && p.team === sd.att && sd.bomb.st === 'carried' && sd.bomb.by === p.id) {
          const s = this.siteAt(p);
          if (s) { a = { id: p.id, kind: 'plant', site: s.n, x0: p.x, z0: p.z, t: 0, dur: SD.PLANT_S }; break; }
        } else if (sd.ph === 'planted' && p.team !== sd.att && this.nearBomb(p)) {
          a = { id: p.id, kind: 'defuse', site: sd.bomb.site, x0: p.x, z0: p.z, t: 0, dur: SD.DEFUSE_S }; break;
        }
      }
      sd.act = a;
      if (!a) return;
    }
    a.t += dt;
    if (a.t < a.dur) return;
    const p = this.players.get(a.id);
    sd.act = null;
    if (a.kind === 'plant') {
      const y = r2(this.groundY(p.x, p.z, p.y));
      sd.bomb = { st: 'planted', by: p.id, x: r2(p.x), y, z: r2(p.z), site: a.site };
      sd.ph = 'planted'; sd.phEnd = now + SD.BOMB;
      p.useOn = false;
      this.ev({ t: 'planted', site: a.site, by: p.id });
      this.feed(`${p.name} planted the bomb at site ${a.site}`, TEAMS[sd.att].color);
    } else {
      sd.bomb = { ...sd.bomb, st: 'defused', by: p.id };
      p.useOn = false;
      this.ev({ t: 'defused', by: p.id });
      this.feed(`${p.name} defused the bomb`, TEAMS[p.team].color);
      this.roundWin(1 - sd.att, 'defuse', now);
    }
  }
  sdTick(dt, now) {
    const sd = this.sd;
    if (!sd || this.round.state !== 'playing') return;
    if (sd.ph === 'post') {
      if (now >= sd.phEnd) { if (Math.max(...sd.wins) >= SD.TARGET) this.endMatch(now); else this.sdRound(now); }
      return;
    }
    const b = sd.bomb;
    if (b.st === 'carried') {
      const c = this.players.get(b.by);
      if (!c || !c.alive || c.team !== sd.att) this.dropBomb(c && c.alive ? c : null);
      else { b.x = r2(c.x); b.y = r2(c.y); b.z = r2(c.z); }
    } else if (b.st === 'dropped' && sd.ph !== 'planted') {
      for (const p of this.players.values()) {
        if (!p.alive || p.bot || p.team !== sd.att || Math.hypot(p.x - b.x, p.z - b.z) >= SD.PICK_R || Math.abs(p.y - b.y) > 1.6) continue;
        sd.bomb = { st: 'carried', by: p.id, x: r2(p.x), y: r2(p.y), z: r2(p.z), site: null };
        this.ev({ t: 'bombpick', by: p.id });
        break;
      }
    }
    if (sd.ph === 'freeze') {
      if (now < sd.phEnd) return;
      sd.ph = 'live'; sd.phEnd = now + SD.LIVE;
    }
    this.sdAction(dt, now);
    if (sd.ph === 'post') return; // defused
    const alive = this.sdAlive(), att = sd.att, def = 1 - att;
    if (sd.ph === 'live') {
      if (alive[att] === 0) return this.roundWin(def, 'elim', now);
      if (alive[def] === 0) return this.roundWin(att, 'elim', now);
      if (now >= sd.phEnd) return this.roundWin(def, 'time', now);
    } else if (sd.ph === 'planted') {
      if (now >= sd.phEnd) { this.bombExplode(now); return this.roundWin(att, 'bomb', now); }
      if (alive[def] === 0) return this.roundWin(att, 'elim', now); // after the plant only the defenders' wipe ends it early
    }
  }

  // ---------- join / leave ----------
  join(conn, name, now, lo) {
    const used = new Set([...this.players.values()].map(p => p.name));
    if (used.has(name)) { const base = name.slice(0, 11); for (let i = 2; i < 100 && used.has(name); i++) name = `${base}#${i}`; }
    const me = this.makePlayer(name, conn);
    this.setLoadout(me, lo);
    const gh = this.ghosts.get(name);
    const back = !!(gh && gh.matchId === this.matchId && now < gh.until);
    if (back) { me.kills = gh.kills; me.deaths = gh.deaths; this.ghosts.delete(name); }
    if (this.snd) {
      if (back && gh.team >= 0 && this.teamCounts()[gh.team] <= this.teamCounts()[1 - gh.team]) me.team = gh.team;
      else this.assignTeam(me);
    }
    this.players.set(me.id, me);
    // S&D: a player arriving after the freeze spectates until the next round (one life per round)
    if (this.snd && this.sd && this.round.state === 'playing' && this.sd.ph !== 'freeze') this.park(me);
    else if (this.snd && this.sd && this.round.state === 'playing') this.spawn(me, now, this.spawnPoint(me));
    else this.spawn(me, now);
    conn.send({
      t: 'welcome', id: me.id, name, l: me.life, al: me.alive ? 1 : 0, map: this.mapInfo(), mi: this.mapIdx, maps: MAPS.map(x => x.name),
      weapons: WEAPONS, teams: TEAMS, spawn: { x: me.x, y: me.y, z: me.z, yaw: me.yaw, w: me.w }, ts: now,
      room: { id: this.id, name: this.name, mode: this.mode, modeName: this.M.name, max: this.M.max }, allowed: this.M.allowed,
    });
    this.feed(`${name} ${back ? 'reconnected' : 'joined'}${this.snd ? ' ' + TEAMS[me.team].name : ''}`, this.colorOf(me));
    return me;
  }
  remove(p, now) {
    if (!this.players.delete(p.id)) return;
    if (p.bot) this.bots.splice(this.bots.indexOf(p), 1);
    const sd = this.sd;
    if (sd) {
      if (sd.bomb.st === 'carried' && sd.bomb.by === p.id) this.dropBomb(p.alive ? p : null);
      if (sd.act && sd.act.id === p.id) sd.act = null;
    }
    if (!p.bot) { // bots come and go quietly
      this.ghosts.set(p.name, { kills: p.kills, deaths: p.deaths, team: p.team, matchId: this.matchId, until: now + GHOST_MS });
      this.feed(`${p.name} left`, this.colorOf(p));
    }
    if (!this.players.size) this.emptySince = now;
  }

  // ---------- simulation ----------
  tick(dt) {
    const now = Date.now();
    this.syncBots(now);
    const st = this.round.state;
    if (st === 'waiting' && this.total >= NEED) this.setStarting(now);
    else if ((st === 'starting' || st === 'playing') && this.total < NEED) this.setWaiting(now, true);
    else if (st === 'starting' && now >= this.round.endsAt) this.startMatch(now);
    else if (st === 'playing' && !this.snd && now >= this.round.endsAt) this.endMatch(now);
    else if (st === 'intermission' && now >= this.round.nextAt) this.nextMap(now);
    if (this.snd) this.sdTick(dt, now);

    const state = this.round.state, noRespawn = state === 'intermission' || (this.snd && state === 'playing');
    for (const p of this.players.values()) {
      if (!p.bot && now - p.lastMsg > TIMEOUT_MS) { p.conn.close(); continue; }
      if (!p.alive && !noRespawn && now >= p.respawnAt) this.spawn(p, now);
      if (p.kn < KNIFE.throws && now >= p.knAt) { p.kn++; p.knAt = now + KNIFE.throwRegen * 1000; }
    }
    if (this.bots.length && this.canFight()) { Bots.init(this.botApi); for (const p of this.bots) Bots.update(p, dt, now); } // bots move and fight only while humans can
    this.stepProjectiles(dt, now);

    this.packs.forEach((k, i) => {
      if (now < k.readyAt) return;
      for (const p of this.players.values()) {
        if (p.alive && p.hp < 100 && p.y < 1.5 && Math.hypot(p.x - k.x, p.z - k.z) < 1.0) {
          p.hp = Math.min(100, p.hp + 50); k.readyAt = now + PACK_RESPAWN_MS;
          this.ev({ t: 'pack', id: p.id, i }); break;
        }
      }
    });

    if (now - this.lastSend >= 1000 / SEND_HZ - 4) { this.lastSend = now; this.broadcast(now); }
  }

  sdSnap(now) {
    const sd = this.sd, b = sd.bomb, a = sd.act;
    return {
      ph: sd.ph, left: Math.max(0, sd.phEnd - now), rnd: sd.rnd, att: sd.att, wins: sd.wins, target: SD.TARGET,
      bomb: { st: b.st, by: b.by || 0, x: b.x, y: b.y, z: b.z, site: b.site || null },
      act: a ? { id: a.id, kind: a.kind, p: r2(Math.min(1, a.t / a.dur)) } : null,
      alive: this.sdAlive(),
    };
  }
  roundLeft(now) {
    const R = this.round;
    if (R.state === 'starting') return Math.max(0, R.endsAt - now);
    if (R.state === 'playing') return this.snd ? (this.sd ? Math.max(0, this.sd.phEnd - now) : 0) : Math.max(0, R.endsAt - now);
    if (R.state === 'intermission') return Math.max(0, R.nextAt - now);
    return 0;
  }
  broadcast(now) {
    if (!this.players.size) { this.events = []; return; }
    const R = this.round, sd = this.sd, sndPlay = this.snd && R.state === 'playing';
    const msg = {
      t: 's', ts: now, mi: this.mapIdx,
      rd: {
        st: R.state, left: this.roundLeft(now), need: NEED, n: this.total, res: R.results, next: R.next,
        fl: this.snd ? SD.TARGET : this.M.kills, mode: this.mode, ts: sd ? sd.wins : [0, 0], win: R.win,
      },
      cf: { mode: this.mode, allowed: this.M.allowed },
      p: [...this.players.values()].map(p => ({
        id: p.id, n: p.name, c: this.colorOf(p), tm: p.team, b: p.lk || 0, x: r2(p.x), y: r2(p.y), z: r2(p.z), yw: r2(p.yaw), pt: r2(p.pitch), w: p.w,
        hp: p.hp, al: p.alive ? 1 : 0, iv: now < p.invulnUntil ? 1 : 0, k: p.kills, d: p.deaths, pg: p.ping, kn: p.kn, gr: p.nf * 10 + p.ns, cr: p.cr || 0,
        rs: p.alive || sndPlay ? 0 : Math.max(0, p.respawnAt - now),
      })),
      rk: this.projectiles.map(r => [r.id, r2(r.x), r2(r.y), r2(r.z), KIND[r.kind]]),
      pk: this.packs.map(k => (now >= k.readyAt ? 1 : 0)),
      ev: this.events,
    };
    if (this.snd && sd && (R.state === 'playing' || R.state === 'intermission')) msg.sd = this.sdSnap(now);
    this.events = [];
    const data = frame(0x1, Buffer.from(JSON.stringify(msg))); // one frame shared by every client in the room
    for (const p of this.players.values()) {
      if (p.bot || p.conn.socket.writableLength > MAX_BUFFER) continue; // slow client: drop this snapshot instead of queueing lag
      p.conn._raw(data);
    }
  }
}

// ============================================================ room registry
const rooms = new Map();
const lobby = new Set(); // connections that are not in a room (they receive the room list)
function createRoom(mode, num, mapIdx) {
  if (mapIdx === undefined) mapIdx = Math.floor(Math.random() * MAPS.length);
  const r = new Room(mode, num, mapIdx);
  rooms.set(r.id, r);
  return r;
}
function quickRoom(mode) {
  let best = null;
  for (const r of rooms.values()) {
    if (r.mode !== mode || r.n >= r.M.max) continue;
    if (!best || r.n > best.n || (r.n === best.n && r.num < best.num)) best = r;
  }
  if (best) return best;
  let num = 2;
  while (rooms.has(`${mode}-${num}`)) num++;
  return createRoom(mode, num);
}
function roomList() {
  return [...rooms.values()].sort((a, b) => MODE_ORDER.indexOf(a.mode) - MODE_ORDER.indexOf(b.mode) || a.num - b.num).map(r => r.info());
}
const mapIndex = id => Math.max(0, MAPS.findIndex(m => m.id === id));
// starting rooms: different maps so the lobby shows variety (S&D opens on Sandstone when it exists)
createRoom('ffa', 1, 0);
createRoom('snd', 1, MAPS.some(m => m.id === 'sandstone') ? mapIndex('sandstone') : 1 % MAPS.length);
createRoom('knife', 1, 2 % MAPS.length);

// ---------- main loop ----------
// Windows timers fire every ~15.6 ms, so the loop simulates the real elapsed time on every wake-up (≤ 1/30 s steps)
// and each room sends snapshots on the wall clock.
let last = Date.now(), lastLobby = 0;
setInterval(() => {
  const now = Date.now();
  let el = Math.min(.1, (now - last) / 1000); last = now; // after a stall, don't try to catch up more than 100 ms
  while (el > 1e-4) {
    const d = Math.min(el, 1 / 30);
    for (const r of rooms.values()) { try { r.tick(d); } catch (e) { console.error(`[fps ${r.id}]`, e); } }
    el -= d;
  }
  for (const r of rooms.values()) if (r.num >= 2 && !r.players.size && now - r.emptySince > ROOM_IDLE_MS) rooms.delete(r.id);
  if (now - lastLobby >= LOBBY_PUSH_MS && lobby.size) {
    lastLobby = now;
    const s = frame(0x1, Buffer.from(JSON.stringify({ t: 'rooms', list: roomList() })));
    for (const c of lobby) if (!c.socket || c.socket.writableLength < MAX_BUFFER) c._raw(s);
  }
}, 1000 / TICK_HZ);

// ---------- connections ----------
// '#' is allowed so a de-duplicated name ("Fox#2") survives a reconnect and finds its ghost score
const cleanName = s => String(s || '').replace(/[^\p{L}\p{N} _\-.!#]/gu, '').trim().slice(0, 14);
function onConnect(conn) {
  let me = null, room = null;
  lobby.add(conn);
  conn.send({ t: 'rooms', list: roomList() });
  const leaveRoom = now => {
    if (!me) return;
    room.remove(me, now);
    me = null; room = null;
  };
  conn.onmessage = m => {
    if (!m || typeof m !== 'object') return;
    const now = Date.now();
    if (me) me.lastMsg = now;
    switch (m.t) {
      case 'ping':
        conn.send({ t: 'pong', c: m.c, ts: now });
        if (me && Number.isFinite(m.rtt)) me.ping = Math.round(Math.max(0, Math.min(9999, m.rtt)));
        if (me && Number.isFinite(m.fps)) me.fps = Math.round(Math.max(0, Math.min(999, m.fps)));
        return;
      case 'rooms':
        conn.send({ t: 'rooms', list: roomList() });
        return;
      case 'join': {
        let r = null;
        if (typeof m.room === 'string') {
          r = rooms.get(m.room);
          if (!r) return conn.send({ t: 'noroom' });
        } else {
          const mode = typeof m.mode === 'string' ? m.mode : 'ffa';
          if (!MODES[mode]) return conn.send({ t: 'noroom' });
          r = quickRoom(mode);
        }
        if (me && room === r) return; // already here
        if (r.n >= r.M.max) return conn.send({ t: 'full' });
        leaveRoom(now); // switching rooms
        room = r;
        me = r.join(conn, cleanName(m.name) || 'Player' + nextId, now, m.lo);
        lobby.delete(conn);
        return;
      }
      case 'leave':
        leaveRoom(now);
        conn.send({ t: 'left' });
        lobby.add(conn);
        conn.send({ t: 'rooms', list: roomList() });
        return;
    }
    if (!me) return;
    if (m.t === 'st') {
      if (!me.alive || m.l !== me.life) return;
      if ([m.x, m.y, m.z, m.yw, m.pt].every(Number.isFinite)) {
        let x = P.clamp(m.x, .3, room.MAP.w - .3), z = P.clamp(m.z, .3, room.MAP.d - .3);
        // S&D freeze time: stay on the spawn spot (the client locks movement; this just stops a modified client)
        if (room.sd && room.round.state === 'playing' && room.sd.ph === 'freeze' && me.anchor) {
          const dx = x - me.anchor.x, dz = z - me.anchor.z, L = Math.hypot(dx, dz);
          if (L > 1) { x = me.anchor.x + dx / L; z = me.anchor.z + dz / L; }
        }
        const dts = (now - me.lastSt) / 1000;
        if (dts > 0 && dts < .5) { me.vx = me.vx * .5 + (x - me.x) / dts * .5; me.vz = me.vz * .5 + (z - me.z) / dts * .5; }
        me.x = x; me.y = P.clamp(m.y, 0, 12); me.z = z; me.lastSt = now;
        me.yaw = m.yw; me.pitch = P.clamp(m.pt, -1.6, 1.6); me.cr = m.c ? 1 : 0;
      }
      if (Number.isInteger(m.w) && room.allowed.has(m.w)) me.w = m.w;
    } else if (m.t === 'fire') room.onFire(me, m, now);
    else if (m.t === 'lo') room.setLoadout(me, m.w);
    else if (m.t === 'use') me.useOn = !!m.on;
  };
  conn.onclose = () => {
    lobby.delete(conn);
    leaveRoom(Date.now());
  };
}

function status() {
  const list = roomList();
  return { rooms: list, players: list.reduce((s, r) => s + r.n, 0) };
}

module.exports = { onConnect, status };
