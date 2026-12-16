// Neon Rumble — multi-game server (LAN or public through a tunnel).
//   /       → game hub (pick a game)
//   /fps    → Container Yard  (first-person shooter, rooms: FFA / Search & Destroy / Knives Only)
//   /race   → Apex Rush       (racing, rooms, rotating tracks)
//   /arena  → Neon Rumble Arena (classic top-down 2D shooter)
//   /status → live rooms and player counts (JSON)
// Rooms run themselves: maps rotate and a match starts as soon as two players are in a room. There is no host.
// Run: npm install   (once, fetches three.js)   then   node server.js      (PORT env var to change the port)
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { accept } = require('./ws');
const sessions = require('./sessions');
const arena = require('./games/arena');
const fps = require('./games/fps');
const race = require('./games/race');

const PORT = +process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const THREE_DIR = path.join(__dirname, 'node_modules', 'three', 'build');
const PAGES = { '/': 'index.html', '/fps': 'fps.html', '/race': 'race.html', '/arena': 'arena.html' };

// Static files are read and compressed once (brotli + gzip), then served from memory with an ETag, so a repeat visit is
// a 304 and a first visit over a slow link downloads about a fifth of the bytes (three.js is over 1 MB raw).
const cache = new Map(); // file -> { mtimeMs, etag, raw, br, gz }
const BR = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } };
async function load(file) {
  const st = await fs.promises.stat(file);
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit;
  const raw = await fs.promises.readFile(file);
  const e = { mtimeMs: st.mtimeMs, etag: `"${raw.length.toString(36)}-${st.mtimeMs.toString(36)}"`, raw, br: null, gz: null };
  cache.set(file, e);
  return e;
}
async function send(req, res, file, type, cc) {
  let e;
  try { e = await load(file); } catch { res.writeHead(404); return res.end('not found'); }
  const h = { 'Content-Type': type, 'Cache-Control': cc, ETag: e.etag, Vary: 'Accept-Encoding' };
  if (req.headers['if-none-match'] === e.etag) { res.writeHead(304, h); return res.end(); }
  const ae = String(req.headers['accept-encoding'] || '');
  let body = e.raw;
  if (/\bbr\b/.test(ae)) { body = e.br || (e.br = zlib.brotliCompressSync(e.raw, BR)); h['Content-Encoding'] = 'br'; }
  else if (/\bgzip\b/.test(ae)) { body = e.gz || (e.gz = zlib.gzipSync(e.raw, { level: 6 })); h['Content-Encoding'] = 'gzip'; }
  h['Content-Length'] = body.length;
  res.writeHead(200, h);
  res.end(req.method === 'HEAD' ? undefined : body);
}
const PAGE_CC = 'no-cache';                 // always revalidate (cheap 304), so a redeploy shows up at once
const LIB_CC = 'public, max-age=86400';     // three.js is pinned by package-lock

// One game's status must never break the other's (or the endpoint).
function safeStatus(game) {
  try {
    const s = game.status();
    return s && Array.isArray(s.rooms) ? s : { rooms: [], players: 0 };
  } catch (e) {
    console.error('status() failed:', e && e.message);
    return { rooms: [], players: 0 };
  }
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0].replace(/(.)\/+$/, '$1'); // tolerate a trailing slash: /fps/ → /fps
  if (PAGES[url]) return send(req, res, path.join(PUB, PAGES[url]), 'text/html; charset=utf-8', PAGE_CC);
  if (url === '/session.js') return send(req, res, path.join(PUB, 'session.js'), 'text/javascript; charset=utf-8', PAGE_CC);
  if (url === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ fps: safeStatus(fps), race: safeStatus(race) }));
  }
  const ad = url.match(/^\/three\/addons\/([a-zA-Z0-9_\-]+\/[a-zA-Z0-9_\-]+\.js)$/); // three.js add-ons (post-processing)
  if (ad) return send(req, res, path.join(__dirname, 'node_modules', 'three', 'examples', 'jsm', ad[1]), 'text/javascript; charset=utf-8', LIB_CC);
  const m = url.match(/^\/three\/([a-z0-9.\-]+\.js)$/);
  if (m) return send(req, res, path.join(THREE_DIR, m[1]), 'text/javascript; charset=utf-8', LIB_CC);
  res.writeHead(404); res.end('not found');
});

server.on('upgrade', (req, socket) => {
  socket.on('error', () => {}); // a client vanishing mid-handshake must not crash the server
  const conn = accept(req, socket);
  if (!conn) return;
  sessions.claim(sessions.clientId(req), conn); // a second tab of the same browser takes over the first one's session
  if (req.url.startsWith('/ws/arena')) arena.onConnect(conn);
  else if (req.url.startsWith('/ws/race')) race.onConnect(conn);
  else fps.onConnect(conn); // /ws/fps (and anything else)
});

server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.error(`\n  Port ${PORT} is already in use. Close the other server or start with a different PORT.\n`);
  else console.error(e);
  process.exit(1);
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter(n => n && n.family === 'IPv4' && !n.internal).map(n => n.address);
  console.log(`\n  NEON RUMBLE game hub running on port ${PORT}\n`);
  console.log(`  Home (pick a game):  http://localhost:${PORT}`);
  for (const ip of ips) console.log(`  On your network:     http://${ip}:${PORT}`);
  console.log(`\n  Games:  /fps  Container Yard (shooter)   /race  Apex Rush (racing)   /arena  classic 2D`);
  console.log('  Rooms run themselves: maps rotate and a match starts when 2 players are in a room.');
  console.log('\n  Share a link with friends. Ctrl+C to stop.\n');
});
