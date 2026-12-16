// One live connection per browser: every tab of the same browser shares a client id (localStorage), and the
// newest tab takes the session over. The older tab is told 'replaced' and closed; because that close runs the normal
// disconnect path first, the new tab rejoins as the same player (the room's ghost keeps name, score and team).
const byClient = new Map();
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

function clientId(req) {
  try {
    const id = new URL(req.url, 'http://localhost').searchParams.get('cid');
    return id && ID_RE.test(id) ? id : null;
  } catch { return null; }
}

function claim(cid, conn) {
  if (!cid) return;
  const old = byClient.get(cid);
  if (old && old !== conn && old.open) { old.send({ t: 'replaced' }); old.close(); }
  byClient.set(cid, conn);
  // a separate socket listener, because the games overwrite conn.onclose
  conn.socket.once('close', () => { if (byClient.get(cid) === conn) byClient.delete(cid); });
}

module.exports = { clientId, claim };
