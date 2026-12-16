// Minimal WebSocket connection (RFC 6455, text frames), no dependencies.
const crypto = require('crypto');

// Complete unmasked server→client frame (header + payload).
function frame(op, payload) {
  const len = payload.length; let h;
  if (len < 126) h = Buffer.from([0x80 | op, len]);
  else if (len < 65536) { h = Buffer.alloc(4); h[0] = 0x80 | op; h[1] = 126; h.writeUInt16BE(len, 2); }
  else { h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([h, payload]);
}

class Conn {
  constructor(socket) {
    this.socket = socket; this.buf = Buffer.alloc(0); this.open = true; this.closed = false;
    socket.setNoDelay(true);
    socket.on('data', d => this._data(d));
    socket.on('close', () => this._closed());
    socket.on('error', () => this._closed());
  }
  _data(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    while (this.buf.length >= 2) {
      const op = this.buf[0] & 0x0f, masked = this.buf[1] & 0x80;
      let len = this.buf[1] & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (len > 65536) return this.close();
      const mlen = masked ? 4 : 0;
      if (this.buf.length < off + mlen + len) return;
      const payload = Buffer.from(this.buf.subarray(off + mlen, off + mlen + len));
      if (masked) { const m = this.buf.subarray(off, off + 4); for (let i = 0; i < len; i++) payload[i] ^= m[i & 3]; }
      this.buf = this.buf.subarray(off + mlen + len);
      if (op === 0x1) { try { this.onmessage && this.onmessage(JSON.parse(payload.toString('utf8'))); } catch { } }
      else if (op === 0x8) return this.close();
      else if (op === 0x9) this._send(0xA, payload);
    }
  }
  _send(op, payload) {
    if (!this.open) return;
    this.socket.write(frame(op, payload));
  }
  // write a frame built once with frame(): a broadcast then costs one allocation instead of one per client
  _raw(fr) { if (this.open) this.socket.write(fr); }
  send(obj) { this._send(0x1, Buffer.from(JSON.stringify(obj))); }
  close() { if (this.open) { this._send(0x8, Buffer.alloc(0)); this.open = false; this.socket.end(); } this._closed(); }
  _closed() { if (this.closed) return; this.closed = true; this.open = false; this.onclose && this.onclose(); }
}

function accept(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return null; }
  const acc = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + '\r\n\r\n');
  const conn = new Conn(socket);
  conn.ip = req.socket.remoteAddress || '';
  conn.isLocal = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(conn.ip);
  return conn;
}

module.exports = { Conn, accept, frame };
