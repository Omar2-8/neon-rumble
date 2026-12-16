// Server-side bots: they see (field of view + line of sight), remember, path-find, strafe, pick guns by range,
// and aim like a person (reaction delay, initial aim error that settles while tracking, limited turn speed, recoil).
const P = require('./physics');
const { WEAPONS, WI } = require('./weapons');

const DIFF = {
  easy:   { react: 650, aimErr: .11, track: 2.2, turn: 5,  head: .05, jitter: .010, semi: 280, strafe: .55, loose: 2.4, jumpy: .05, rail: false },
  normal: { react: 420, aimErr: .065, track: 3.6, turn: 8,  head: .15, jitter: .006, semi: 170, strafe: .8,  loose: 1.7, jumpy: .15, rail: true },
  hard:   { react: 260, aimErr: .038, track: 6,   turn: 12, head: .30, jitter: .0035, semi: 95, strafe: 1,  loose: 1.25, jumpy: .3, rail: true },
  insane: { react: 170, aimErr: .022, track: 10,  turn: 18, head: .50, jitter: .002, semi: 55, strafe: 1,   loose: 1.0, jumpy: .45, rail: true },
};
const NAMES = ['Viper', 'Ghost', 'Rook', 'Havoc', 'Mako', 'Blitz', 'Onyx', 'Jinx', 'Sable', 'Wraith', 'Kestrel', 'Dozer', 'Nova', 'Talon'];
// preferred fighting distance per weapon id
const PREF = { knife: 1.3, pistol: 12, magnum: 18, smg: 8, ar: 14, burst: 16, lmg: 13, shotgun: 4, rail: 24, rocket: 12, gl: 10 };

let A = null; // api from the game: { G, damage, spawnProjectile, hitscan, isEnemy, isEnabled, firstEnabled }
const init = api => { A = api; };

const yawTo = (dx, dz) => Math.atan2(-dx, -dz);
const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const dirFrom = (yaw, pitch) => ({ x: -Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) });

function create(level) {
  return {
    level, d: DIFF[level], target: 0, visible: false, seenAt: 0, lastSeen: null, errY: 0, errP: 0, trueYaw: 0, truePitch: 0, headAim: false,
    path: null, pi: 0, goal: null, pathAt: 0, strafe: 1, strafeUntil: 0, ammo: WEAPONS.map(w => w.mag), reloadUntil: 0, reloadW: 0,
    switchUntil: 0, lastSwitch: 0, lastShot: 0, shotDelay: 0, burstLeft: 0, spray: 0, thinkAt: 0, stuck: { x: 0, z: 0, t: 0 },
    attacker: 0, attackedAt: 0, mood: Math.random(), moodAt: 0, huntGoal: null, huntAt: 0, moving: false,
  };
}
const setLevel = (p, level) => { p.bot.level = level; p.bot.d = DIFF[level]; };
const pickName = used => NAMES.find(n => !used.has(n)) || 'Bot' + Math.floor(Math.random() * 999);

function onSpawn(p) {
  const b = p.bot;
  Object.assign(b, { ammo: WEAPONS.map(w => w.mag), reloadUntil: 0, target: 0, visible: false, lastSeen: null, path: null, burstLeft: 0, spray: 0, huntGoal: null });
  p.w = A.isEnabled(p, WI.ar) ? WI.ar : A.firstEnabled(p); p.vx = p.vy = p.vz = 0; p.onGround = true;
}
function onHurt(p, by, now) {
  if (!by || by === p || !A.isEnemy(p, by)) return;
  const b = p.bot;
  b.attacker = by.id; b.attackedAt = now;
  if (!b.visible) { b.lastSeen = { x: by.x, y: by.y, z: by.z, t: now }; b.target = by.id; }
}

function switchTo(p, w, now) {
  const b = p.bot;
  if (p.w === w || now - b.lastSwitch < 900) return;
  p.w = w; b.switchUntil = now + 380; b.lastSwitch = now; b.reloadUntil = 0; b.burstLeft = 0;
}
function chooseWeapon(p, dist, now) {
  const b = p.bot;
  if (now - b.moodAt > 7000) { b.moodAt = now; b.mood = Math.random(); }
  const m = b.mood, pick = arr => arr[Math.min(arr.length - 1, Math.floor(m * arr.length))];
  let id;
  if (dist < 6.5) id = m < .8 ? 'shotgun' : 'smg';
  else if (dist < 13) id = pick(b.level === 'easy' ? ['smg', 'ar', 'pistol'] : ['smg', 'ar', 'lmg', 'gl', 'rocket']);
  else if (dist < 24) id = pick(['ar', 'burst', 'lmg', 'ar', b.level === 'easy' ? 'ar' : 'rocket']);
  else id = b.d.rail ? (m < .7 ? 'rail' : 'magnum') : 'burst';
  if (b.ammo[WI[id]] === 0 && b.reloadUntil === 0) id = dist < 13 ? 'smg' : 'ar';
  if (dist < 2.6 && A.isEnabled(p, WI.knife) && (m < .45 || b.level === 'insane')) id = 'knife'; // close enough to stab
  if (!A.isEnabled(p, WI[id])) { // host disabled it: closest enabled gun for this range
    let best = A.firstEnabled(p), bd = Infinity;
    WEAPONS.forEach((w, i) => { if (!A.isEnabled(p, i)) return; const e = Math.abs((PREF[w.id] || 12) - dist) + (w.projectile && dist < 5 ? 50 : 0) + (w.melee && dist > 3.5 ? 40 : 0); if (e < bd) { bd = e; best = i; } });
    id = WEAPONS[best].id;
  }
  switchTo(p, WI[id], now);
}

function think(p, now) {
  const b = p.bot, G = A.G, d = b.d;
  const eye = { x: p.x, y: p.y + 1.6, z: p.z };
  let best = null, bestS = Infinity;
  for (const o of G.players.values()) {
    if (!o.alive || !A.isEnemy(p, o)) continue;
    const dx = o.x - p.x, dz = o.z - p.z, dist = Math.hypot(dx, o.y - p.y, dz);
    if (dist > 75) continue;
    const off = Math.abs(wrap(yawTo(dx, dz) - p.yaw));
    const alerted = (b.attacker === o.id && now - b.attackedAt < 2000) || (b.target === o.id && b.visible);
    if (off > 1.35 && dist > 5 && !alerted) continue;
    const oc = o.cr ? .5 : 0;
    if (!P.los(G.COL, eye, { x: o.x, y: o.y + 1.25 - oc, z: o.z }) && !P.los(G.COL, eye, { x: o.x, y: o.y + 1.7 - oc, z: o.z })) continue;
    const s = dist - (o.id === b.target ? 6 : 0) - (b.attacker === o.id ? 8 : 0) + (now < o.invulnUntil ? 15 : 0);
    if (s < bestS) { bestS = s; best = o; }
  }
  if (best) {
    const dist = Math.hypot(best.x - p.x, best.y - p.y, best.z - p.z);
    if (b.target !== best.id || !b.visible) {
      b.seenAt = now;
      const e = d.aimErr * (.6 + Math.random() * .8) * (1 + Math.min(1, dist / 25)), a = Math.random() * Math.PI * 2;
      b.errY = Math.cos(a) * e * 2.5; b.errP = Math.sin(a) * e * 1.5;
      b.headAim = Math.random() < d.head;
    }
    b.target = best.id; b.visible = true; b.lastSeen = { x: best.x, y: best.y, z: best.z, t: now };
    chooseWeapon(p, dist, now);
  } else {
    b.visible = false;
    if (b.target && (!b.lastSeen || now - b.lastSeen.t > 5000)) b.target = 0;
    const W = WEAPONS[p.w];
    if (b.ammo[p.w] < W.mag * .5 && !b.reloadUntil && now >= b.switchUntil) { b.reloadUntil = now + W.reload * 1000; b.reloadW = p.w; }
  }
  planPath(p, now);
}

function planPath(p, now) {
  const b = p.bot, G = A.G;
  let goal = null;
  const T = b.target && G.players.get(b.target);
  if (b.visible && T) {
    if (!P.lineWalkable(G.NAV, p.x, p.z, T.x, T.z)) goal = { x: T.x, z: T.z };
  } else {
    const ready = G.packs.filter(k => now >= k.readyAt);
    if (p.hp < 50 && ready.length) goal = ready.reduce((a, k) => (Math.hypot(k.x - p.x, k.z - p.z) < Math.hypot(a.x - p.x, a.z - p.z) ? k : a));
    else if (b.lastSeen && now - b.lastSeen.t < 5000) goal = b.lastSeen;
    else {
      if (!b.huntGoal || now > b.huntAt || Math.hypot(b.huntGoal.x - p.x, b.huntGoal.z - p.z) < 2) {
        const enemies = [...G.players.values()].filter(o => o.alive && A.isEnemy(p, o));
        const e = enemies.length && Math.random() < .75 ? enemies[Math.floor(Math.random() * enemies.length)] : null;
        const s = G.MAP.spawns[Math.floor(Math.random() * G.MAP.spawns.length)];
        b.huntGoal = e ? { x: e.x + (Math.random() - .5) * 10, z: e.z + (Math.random() - .5) * 10 } : { x: s[0], z: s[1] };
        b.huntAt = now + 4000 + Math.random() * 3000;
      }
      goal = b.huntGoal;
    }
  }
  if (!goal) { b.path = null; return; }
  if (!b.path || !b.goal || Math.hypot(goal.x - b.goal.x, goal.z - b.goal.z) > 2 || now - b.pathAt > 2000) {
    b.path = P.findPath(G.NAV, p.x, p.z, goal.x, goal.z); b.pi = 0; b.goal = { x: goal.x, z: goal.z }; b.pathAt = now;
  }
}

function followPath(p) {
  const b = p.bot, nav = A.G.NAV;
  if (!b.path || b.pi >= b.path.length) return null;
  for (let k = Math.min(b.path.length - 1, b.pi + 6); k > b.pi; k--) if (P.lineWalkable(nav, p.x, p.z, b.path[k].x, b.path[k].z)) { b.pi = k; break; }
  const wp = b.path[b.pi], dx = wp.x - p.x, dz = wp.z - p.z, dd = Math.hypot(dx, dz);
  if (dd < .5) { b.pi++; return followPath(p); }
  return [dx / dd, dz / dd];
}

function move(p, dt, now) {
  const b = p.bot, G = A.G, d = b.d, W = WEAPONS[p.w];
  let wx = 0, wz = 0, jump = false;
  const T = b.target && G.players.get(b.target);
  if (b.visible && T && T.alive) {
    const dx = T.x - p.x, dz = T.z - p.z, dist = Math.hypot(dx, dz) || 1, ux = dx / dist, uz = dz / dist;
    const pref = PREF[W.id] || 12;
    const fwd = W.melee ? (dist > pref ? 1 : dist < .7 ? -.5 : 0) : dist > pref + 2 ? 1 : dist < pref - 2 ? -.7 : 0;
    if (now > b.strafeUntil) { b.strafe = Math.random() < .5 ? -1 : 1; b.strafeUntil = now + 400 + Math.random() * 900; }
    let s = b.strafe * d.strafe;
    if (fwd > 0 && b.path && !P.lineWalkable(G.NAV, p.x, p.z, T.x, T.z)) { const f = followPath(p); if (f) [wx, wz] = f; }
    else { wx = ux * fwd - uz * s; wz = uz * fwd + ux * s; }
    const L = Math.hypot(wx, wz) || 1;
    if (!P.walkableAt(G.NAV, p.x + wx / L * .9, p.z + wz / L * .9)) {
      b.strafe *= -1; b.strafeUntil = now + 500; s = b.strafe * d.strafe;
      wx = ux * fwd - uz * s; wz = uz * fwd + ux * s;
    }
    if (p.onGround && Math.random() < d.jumpy * dt) jump = true;
    if (W.zoom && dist > 15) { wx *= .25; wz *= .25; } // hold still to snipe
  } else {
    const f = followPath(p); if (f) [wx, wz] = f;
  }
  const L = Math.hypot(wx, wz), spd = P.SPEED * (W.move || 1);
  if (L > 0) { wx = wx / L * spd * Math.min(1, L); wz = wz / L * spd * Math.min(1, L); }
  if (now - b.stuck.t > 700) {
    if (L > .2 && Math.hypot(p.x - b.stuck.x, p.z - b.stuck.z) < .35) { jump = true; b.path = null; b.pathAt = 0; b.strafe *= -1; b.huntGoal = null; }
    b.stuck = { x: p.x, z: p.z, t: now };
  }
  P.stepBody(G.COL, p, wx, wz, jump, dt, G.MAP.w, G.MAP.d);
  b.moving = Math.hypot(p.vx, p.vz) > 1;
}

function aim(p, dt, now) {
  const b = p.bot, d = b.d, G = A.G, W = WEAPONS[p.w];
  let ty = p.yaw, tp = 0;
  const T = b.target && G.players.get(b.target);
  if (b.visible && T && T.alive) {
    let ax = T.x, ay = T.y + (b.headAim ? 1.66 : 1.15) - (T.cr ? .5 : 0), az = T.z;
    const dist = Math.hypot(T.x - p.x, T.z - p.z);
    if (W.projectile) {
      const tt = dist / W.speed; ax += (T.vx || 0) * tt; az += (T.vz || 0) * tt; ay = T.y + (T.onGround === false ? .9 : .25);
      if (W.projectile === 'grenade') ay += dist * dist * .028; // lob
    }
    const dx = ax - p.x, dy = ay - (p.y + 1.6), dz = az - p.z;
    b.trueYaw = yawTo(dx, dz); b.truePitch = Math.atan2(dy, Math.hypot(dx, dz));
    const k = Math.exp(-d.track * dt); b.errY *= k; b.errP *= k;
    b.errY += (Math.random() - .5) * d.jitter; b.errP += (Math.random() - .5) * d.jitter;
    b.spray *= Math.exp(-4 * dt);
    ty = b.trueYaw + b.errY; tp = b.truePitch + b.errP + b.spray;
  } else if (b.lastSeen && now - b.lastSeen.t < 5000) {
    ty = yawTo(b.lastSeen.x - p.x, b.lastSeen.z - p.z); tp = 0;
  } else if (Math.hypot(p.vx, p.vz) > .5) ty = yawTo(p.vx, p.vz);
  const maxT = d.turn * dt, sm = 1 - Math.exp(-14 * dt);
  p.yaw = wrap(p.yaw + P.clamp(wrap(ty - p.yaw) * sm, -maxT, maxT));
  p.pitch = P.clamp(p.pitch + P.clamp((tp - p.pitch) * sm, -maxT, maxT), -1.5, 1.5);
}

function fire(p, now) {
  const b = p.bot, d = b.d, G = A.G;
  if (b.reloadUntil && now >= b.reloadUntil) { b.ammo[b.reloadW] = WEAPONS[b.reloadW].mag; b.reloadUntil = 0; }
  const T = b.target && G.players.get(b.target);
  if (T && !A.isEnemy(p, T)) { b.target = 0; b.visible = false; b.burstLeft = 0; return; }
  if (!A.isEnabled(p, p.w)) { b.burstLeft = 0; p.w = A.firstEnabled(p); b.lastSwitch = 0; return; }
  const W = WEAPONS[p.w];
  if (b.burstLeft > 0) { if (now - b.lastShot >= W.burstGap * 1000) shoot(p, now); return; }
  if (!b.visible || !T || !T.alive || G.round.state !== 'playing' || now < T.invulnUntil) return;
  if (now - b.seenAt < d.react || now < b.switchUntil || b.reloadUntil) return;
  if (now - b.lastShot < W.rate * 1000 + b.shotDelay) return;
  if (b.ammo[p.w] <= 0) { b.reloadUntil = now + W.reload * 1000; b.reloadW = p.w; return; }
  const dist = Math.hypot(T.x - p.x, T.y - p.y, T.z - p.z);
  if (W.melee && dist > W.range) return;
  if (W.projectile && dist < 4) { // don't blow yourself up
    const alt = [WI.shotgun, WI.smg, WI.ar, WI.pistol].find(i => A.isEnabled(p, i));
    if (alt !== undefined) return switchTo(p, alt, now);
    if (dist < 2.5) return;
  }
  const tol = Math.atan2(W.pellets > 1 ? .7 : .42, dist) + (W.projectile ? .06 : 0);
  const off = Math.hypot(wrap(p.yaw - b.trueYaw), p.pitch - b.truePitch);
  if (off > tol * d.loose * (W.zoom ? .8 : 1)) return;
  if (W.burst) b.burstLeft = W.burst;
  shoot(p, now);
}

function shoot(p, now) {
  const b = p.bot, W = WEAPONS[p.w];
  if (b.ammo[p.w] <= 0) { b.burstLeft = 0; return; }
  b.lastShot = now; if (!W.melee) b.ammo[p.w]--;
  if (b.burstLeft > 0) b.burstLeft--;
  b.shotDelay = W.auto ? (Math.random() < .08 ? 220 : 0) : b.d.semi * (.5 + Math.random());
  b.spray += W.kick * (W.auto ? .45 : .25) * (1 - (b.d.track / 14));
  const o = { x: p.x, y: p.y + 1.6, z: p.z };
  if (W.projectile) {
    const dir = dirFrom(p.yaw, p.pitch);
    A.spawnProjectile(p, p.w, { x: o.x + dir.x * .7, y: o.y + dir.y * .7, z: o.z + dir.z * .7 }, dir);
    return;
  }
  let spread = (W.spread || 0) + (b.moving ? .012 : 0) + (p.onGround ? 0 : .03);
  if (W.melee) spread = .05;
  if (W.zoom) spread = b.moving ? .035 : 0;
  const dirs = [];
  for (let i = 0; i < W.pellets; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * spread;
    dirs.push(dirFrom(p.yaw + Math.cos(a) * r, p.pitch + Math.sin(a) * r));
  }
  A.hitscan(p, p.w, o, dirs, now);
}

function update(p, dt, now) {
  if (!p.alive) return;
  const b = p.bot;
  if (now >= b.thinkAt) { think(p, now); b.thinkAt = now + 80 + Math.random() * 60; }
  move(p, dt, now);
  aim(p, dt, now);
  fire(p, now);
}

module.exports = { init, create, setLevel, pickName, onSpawn, onHurt, update, LEVELS: Object.keys(DIFF) };
