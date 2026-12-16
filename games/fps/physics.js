// Shared server-side physics: player body vs boxes (mirrors the client), rays, nav grid + A*.
const R = .35, STEP = .55, HEIGHT = 1.8, GRAV = 20, JUMP = 6.9, SPEED = 6.4, EYE = 1.62;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const aabbs = boxes => boxes.map(b => ({ minX: b.x - b.w / 2, maxX: b.x + b.w / 2, minZ: b.z - b.d / 2, maxZ: b.z + b.d / 2, minY: b.y, maxY: b.y + b.h }));

function groundAt(col, x, z, feet) {
  let g = 0;
  for (const b of col) if (x + R > b.minX && x - R < b.maxX && z + R > b.minZ && z - R < b.maxZ && b.maxY <= feet + STEP && b.maxY > g) g = b.maxY;
  return g;
}
function moveAxis(col, e, axis, delta) {
  if (!delta) return false;
  e[axis] += delta; let hit = false;
  for (const b of col) {
    if (!(e.x + R > b.minX && e.x - R < b.maxX && e.z + R > b.minZ && e.z - R < b.maxZ)) continue;
    if (b.maxY <= e.y + STEP || b.minY >= e.y + HEIGHT) continue;
    const mn = axis === 'x' ? b.minX : b.minZ, mx = axis === 'x' ? b.maxX : b.maxZ;
    e[axis] = delta > 0 ? mn - R - 1e-4 : mx + R + 1e-4; e['v' + axis] = 0; hit = true;
  }
  return hit;
}
// Same movement model as the client: e has x,y,z,vx,vy,vz,onGround. Returns true if it bumped a wall.
function stepBody(col, e, wx, wz, jump, dt, W, D) {
  const k = 1 - Math.exp(-(e.onGround ? 14 : 2.2) * dt);
  e.vx += (wx - e.vx) * k; e.vz += (wz - e.vz) * k;
  if (jump && e.onGround) { e.vy = JUMP; e.onGround = false; }
  e.vy -= GRAV * dt;
  const hx = moveAxis(col, e, 'x', e.vx * dt), hz = moveAxis(col, e, 'z', e.vz * dt);
  const head0 = e.y + HEIGHT;
  e.y += e.vy * dt;
  if (e.vy > 0) for (const b of col) { // ceiling: stop under low roofs instead of being snapped sideways (matches the client)
    if (b.minY >= head0 - 1e-3 && b.minY < e.y + HEIGHT && e.x + R > b.minX && e.x - R < b.maxX && e.z + R > b.minZ && e.z - R < b.maxZ) { e.y = b.minY - HEIGHT - 1e-3; e.vy = 0; }
  }
  const g = groundAt(col, e.x, e.z, e.y);
  if (e.y <= g) { e.y = g; if (e.vy < 0) e.vy = 0; e.onGround = true; } else e.onGround = e.y - g < .02 && e.vy <= 0;
  e.x = clamp(e.x, R, W - R); e.z = clamp(e.z, R, D - R);
  return hx || hz;
}

function rayBox(o, d, b) {
  let tmin = 0, tmax = Infinity;
  for (const [a, mn, mx] of [['x', b.minX, b.maxX], ['y', b.minY, b.maxY], ['z', b.minZ, b.maxZ]]) {
    if (Math.abs(d[a]) < 1e-9) { if (o[a] < mn || o[a] > mx) return null; continue; }
    let t1 = (mn - o[a]) / d[a], t2 = (mx - o[a]) / d[a]; if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2); if (tmax < tmin) return null;
  }
  return tmin;
}
function worldHit(col, o, d, range) {
  let t = range;
  if (d.y < 0) t = Math.min(t, -o.y / d.y);
  for (const b of col) { const h = rayBox(o, d, b); if (h !== null && h < t) t = h; }
  return t;
}
function los(col, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, L = Math.hypot(dx, dy, dz);
  if (L < 1e-3) return true;
  return worldHit(col, a, { x: dx / L, y: dy / L, z: dz / L }, L) >= L - .05;
}
// hit boxes (must match the client)
const CROUCH = .5; // crouching lowers head and shoulders by this much
const headBox = p => { const c = p.cr ? CROUCH : 0; return { minX: p.x - .21, maxX: p.x + .21, minY: p.y + 1.47 - c, maxY: p.y + 1.88 - c, minZ: p.z - .21, maxZ: p.z + .21 }; };
const bodyBox = p => { const c = p.cr ? CROUCH : 0; return { minX: p.x - .38, maxX: p.x + .38, minY: p.y, maxY: p.y + 1.48 - c, minZ: p.z - .38, maxZ: p.z + .38 }; };

// ---------------- navigation grid (ground level) ----------------
function makeNav(map, col) {
  const cell = .5, cols = Math.ceil(map.w / cell), rows = Math.ceil(map.d / cell), walk = new Uint8Array(cols * rows), clr = .42;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const cx = (c + .5) * cell, cz = (r + .5) * cell;
    let ok = cx > clr + .6 && cz > clr + .6 && cx < map.w - clr - .6 && cz < map.d - clr - .6;
    if (ok) for (const b of col) {
      if (b.maxY > STEP && b.minY < HEIGHT && cx + clr > b.minX && cx - clr < b.maxX && cz + clr > b.minZ && cz - clr < b.maxZ) { ok = false; break; }
    }
    walk[r * cols + c] = ok ? 1 : 0;
  }
  return { cell, cols, rows, walk };
}
const cellOf = (nav, x, z) => [clamp(Math.floor(x / nav.cell), 0, nav.cols - 1), clamp(Math.floor(z / nav.cell), 0, nav.rows - 1)];
const walkableAt = (nav, x, z) => { const [c, r] = cellOf(nav, x, z); return nav.walk[r * nav.cols + c] === 1; };
function nearestWalk(nav, c, r) {
  if (nav.walk[r * nav.cols + c]) return [c, r];
  for (let rad = 1; rad <= 8; rad++) for (let dr = -rad; dr <= rad; dr++) for (let dc = -rad; dc <= rad; dc++) {
    if (Math.max(Math.abs(dr), Math.abs(dc)) !== rad) continue;
    const cc = c + dc, rr = r + dr;
    if (cc >= 0 && rr >= 0 && cc < nav.cols && rr < nav.rows && nav.walk[rr * nav.cols + cc]) return [cc, rr];
  }
  return null;
}
function lineWalkable(nav, ax, az, bx, bz) {
  const L = Math.hypot(bx - ax, bz - az), n = Math.ceil(L / .25);
  for (let i = 1; i <= n; i++) { const t = i / n; if (!walkableAt(nav, ax + (bx - ax) * t, az + (bz - az) * t)) return false; }
  return true;
}
function findPath(nav, sx, sz, tx, tz) {
  const { cols, rows, walk, cell } = nav;
  const s = nearestWalk(nav, ...cellOf(nav, sx, sz)), t = nearestWalk(nav, ...cellOf(nav, tx, tz));
  if (!s || !t) return null;
  const N = cols * rows, start = s[1] * cols + s[0], goal = t[1] * cols + t[0];
  const g = new Float32Array(N).fill(Infinity), came = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const heap = []; // [f, idx] binary min-heap
  const push = (f, i) => { heap.push([f, i]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
  const h = i => { const dx = Math.abs(i % cols - t[0]), dz = Math.abs(((i / cols) | 0) - t[1]); return Math.max(dx, dz) + .414 * Math.min(dx, dz); };
  g[start] = 0; push(h(start), start);
  let iter = 0;
  while (heap.length && iter++ < 30000) {
    const [, cur] = pop();
    if (cur === goal) break;
    if (closed[cur]) continue; closed[cur] = 1;
    const cc = cur % cols, cr = (cur / cols) | 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nc = cc + dx, nr = cr + dz;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const ni = nr * cols + nc;
      if (!walk[ni] || closed[ni]) continue;
      if (dx && dz && (!walk[cr * cols + nc] || !walk[nr * cols + cc])) continue; // no corner cutting
      const ng = g[cur] + (dx && dz ? 1.414 : 1);
      if (ng < g[ni]) { g[ni] = ng; came[ni] = cur; push(ng + h(ni), ni); }
    }
  }
  if (came[goal] === -1 && goal !== start) return null;
  const pts = [];
  for (let i = goal; i !== -1; i = came[i]) pts.push({ x: (i % cols + .5) * cell, z: (((i / cols) | 0) + .5) * cell });
  pts.reverse();
  return pts;
}

module.exports = { R, STEP, HEIGHT, GRAV, JUMP, SPEED, EYE, clamp, aabbs, groundAt, stepBody, rayBox, worldHit, los, headBox, bodyBox, makeNav, walkableAt, lineWalkable, findPath };
