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
const { accept } = require('./ws');
const arena = require('./games/arena');
const fps = require('./games/fps');
const race = require('./games/race');

const PORT = +process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const THREE_DIR = path.join(__dirname, 'node_modules', 'three', 'build');
const PAGES = { '/': 'index.html', '/fps': 'fps.html', '/race': 'race.html', '/arena': 'arena.html' };

function send(res, file, type) {
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(data);
  });
}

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
  if (PAGES[url]) return send(res, path.join(PUB, PAGES[url]), 'text/html; charset=utf-8');
  if (url === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ fps: safeStatus(fps), race: safeStatus(race) }));
  }
  const ad = url.match(/^\/three\/addons\/([a-zA-Z0-9_\-]+\/[a-zA-Z0-9_\-]+\.js)$/); // three.js add-ons (post-processing)
  if (ad) return send(res, path.join(__dirname, 'node_modules', 'three', 'examples', 'jsm', ad[1]), 'text/javascript; charset=utf-8');
  const m = url.match(/^\/three\/([a-z0-9.\-]+\.js)$/);
  if (m) return send(res, path.join(THREE_DIR, m[1]), 'text/javascript; charset=utf-8');
  res.writeHead(404); res.end('not found');
});

server.on('upgrade', (req, socket) => {
  socket.on('error', () => {}); // a client vanishing mid-handshake must not crash the server
  const conn = accept(req, socket);
  if (!conn) return;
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
