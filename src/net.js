// Finds other PCs on the network and runs the password-protected control channel.
// Video and sound do not pass through here: they go PC to PC over encrypted WebRTC.
const crypto = require('crypto');
const dgram = require('dgram');
const os = require('os');
const { EventEmitter } = require('events');
const { promisify } = require('util');
const { WebSocket, WebSocketServer } = require('ws');

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1 };
const TCP_PORT = 47800;
const UDP_PORT = 47801;
const BEACON_MS = 2000;
const EXPIRE_MS = 10000;
const MAX_FAILS = 5;
const LOCK_MS = 60000;
const APPROVAL_MS = 45000;

const text = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max) : '');
const hmac = (key, ...parts) => crypto.createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex');
const same = (a, b) => typeof a === 'string' && a.length === b.length
  && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cleanIp = (ip) => String(ip || '').replace(/^::ffff:/, '');

function localNets() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((n) => n && n.family === 'IPv4' && !n.internal);
}

function broadcastAddresses() {
  return [...new Set(localNets().map((n) => {
    const mask = n.netmask.split('.').map(Number);
    return n.address.split('.').map((part, i) => (Number(part) | (~mask[i] & 255))).join('.');
  }))];
}

// Authenticated channel: every message is numbered and signed with the session key.
class Channel {
  constructor(id, ws, role, key) {
    Object.assign(this, { id, ws, role, key, sent: 0, received: 0 });
  }

  send(message) {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    const body = JSON.stringify(message);
    const n = ++this.sent;
    this.ws.send(JSON.stringify({ n, body, mac: hmac(this.key, this.role, n, body) }));
  }

  open(raw) {
    const { n, body, mac } = raw;
    const other = this.role === 'host' ? 'viewer' : 'host';
    if (n !== this.received + 1 || typeof body !== 'string' || !same(mac, hmac(this.key, other, n, body))) return null;
    this.received = n;
    return JSON.parse(body);
  }
}

class Net extends EventEmitter {
  constructor(profile) {
    super();
    this.profile = profile; // { id, name, password, available }
    this.devices = new Map();
    this.channels = new Map();
    this.fails = new Map();
    this.pending = 0;
    this.port = 0;
  }

  async start() {
    await this.setPassword(this.profile.password);
    this.port = await this.listen(TCP_PORT).catch(() => this.listen(0));
    this.startDiscovery();
  }

  async setPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const key = await scrypt(password, salt, 32, SCRYPT);
    Object.assign(this, { salt, key });
    this.profile.password = password;
  }

  update(changes) {
    Object.assign(this.profile, changes);
    this.beacon(this.profile.available ? 'here' : 'bye');
  }

  addresses() {
    return localNets().map((n) => n.address);
  }

  // ---------- discovery ----------
  startDiscovery() {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.udp = socket;
    socket.on('error', (error) => this.emit('problem', `Finding other PCs failed: ${error.message}`));
    socket.on('message', (data, from) => this.heard(data, from));
    socket.bind(UDP_PORT, () => {
      socket.setBroadcast(true);
      this.beacon('here', true);
    });
    this.timer = setInterval(() => {
      this.beacon('here');
      const now = Date.now();
      for (const [id, d] of this.devices) if (now - d.seen > EXPIRE_MS) this.devices.delete(id);
      this.publish();
    }, BEACON_MS);
  }

  beacon(kind, ask = false) {
    if (!this.udp || (!this.profile.available && kind !== 'bye' && !ask)) return;
    const packet = this.packet(this.profile.available || kind === 'bye' ? kind : 'ask', ask);
    for (const address of broadcastAddresses()) this.udp.send(packet, UDP_PORT, address, () => {});
  }

  packet(kind, ask = false) {
    return Buffer.from(JSON.stringify({
      app: 'homecast', v: 1, kind, ask, id: this.profile.id, name: this.profile.name, port: this.port,
    }));
  }

  heard(data, from) {
    if (data.length > 1000) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || m.app !== 'homecast' || !/^[0-9a-f]{16}$/.test(m.id) || m.id === this.profile.id) return;
    if (m.ask && this.profile.available) this.udp.send(this.packet('here'), from.port, from.address, () => {});
    if (m.kind === 'bye') {
      this.devices.delete(m.id);
    } else if (m.kind === 'here' && Number.isInteger(m.port) && m.port > 0 && m.port < 65536
        && (this.devices.has(m.id) || this.devices.size < 100)) {
      this.devices.set(m.id, {
        id: m.id, name: text(m.name, 40) || from.address, address: from.address, port: m.port, seen: Date.now(),
      });
    }
    this.publish();
  }

  publish() {
    const list = [...this.devices.values()].map(({ id, name, address }) => ({ id, name, address }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const key = JSON.stringify(list);
    if (key !== this.published) {
      this.published = key;
      this.emit('devices', list);
    }
  }

  deviceList() { return JSON.parse(this.published || '[]'); }

  // ---------- host side ----------
  listen(port) {
    return new Promise((resolve, reject) => {
      const server = new WebSocketServer({
        port,
        maxPayload: 256 * 1024,
        // Web pages always send an Origin header; the app never does.
        verifyClient: ({ req }) => !req.headers.origin && this.profile.available && this.pending < 20,
      });
      server.once('error', reject);
      server.once('listening', () => {
        server.off('error', reject);
        server.on('error', () => {});
        this.server = server;
        resolve(server.address().port);
      });
      server.on('connection', (ws, req) => this.accept(ws, cleanIp(req.socket.remoteAddress)));
    });
  }

  lockedOut(ip) {
    const f = this.fails.get(ip);
    if (f && f.count >= MAX_FAILS && Date.now() > f.until) { this.fails.delete(ip); return false; }
    return !!f && f.count >= MAX_FAILS;
  }

  accept(ws, ip) {
    const refuse = (error) => { ws.send(JSON.stringify({ error })); ws.close(); };
    let hello = null;
    let nonce = null;
    let channel = null;
    let approval = null;
    this.pending++;
    let counted = true;
    const uncount = () => { if (counted) { counted = false; this.pending--; } };
    const authTimer = setTimeout(() => ws.terminate(), 10000);
    this.keepAlive(ws);

    ws.on('error', () => {});
    ws.on('close', () => {
      uncount();
      clearTimeout(authTimer);
      clearTimeout(approval);
      if (channel) this.drop(channel);
    });
    ws.on('message', (data) => {
      try {
        const m = JSON.parse(data);
        if (channel) {
          const message = channel.open(m);
          if (!message) return ws.terminate();
          if (channel.approved || ['end', 'screen'].includes(message.t)) this.emit('message', channel.id, message);
          return;
        }
        if (this.lockedOut(ip)) return refuse('locked');
        if (!hello) {
          if (m.v !== 1 || typeof m.nonce !== 'string' || m.nonce.length !== 32) return refuse('version');
          hello = { id: text(m.id, 16), name: text(m.name, 40) || ip, nonce: m.nonce };
          nonce = crypto.randomBytes(16).toString('hex');
          hello.key = this.key;
          ws.send(JSON.stringify({ salt: this.salt, nonce, name: this.profile.name, id: this.profile.id }));
          return;
        }
        const parts = [hello.nonce, nonce, hello.id, hello.name];
        if (!same(m.proof, hmac(hello.key, 'viewer', ...parts))) {
          const count = (this.fails.get(ip)?.count || 0) + 1;
          this.fails.set(ip, { count, until: Date.now() + LOCK_MS });
          return refuse('password');
        }
        this.fails.delete(ip);
        clearTimeout(authTimer);
        uncount();
        ws.send(JSON.stringify({ proof: hmac(hello.key, 'host', ...parts) }));
        channel = new Channel(crypto.randomUUID(), ws, 'host', Buffer.from(hmac(hello.key, 'session', ...parts), 'hex'));
        this.channels.set(channel.id, channel);
        approval = setTimeout(() => { if (!channel.approved) this.deny(channel.id, 'unanswered'); }, APPROVAL_MS);
        // What the device wants to do comes with its proof, so the right question is asked from the start.
        const want = typeof m.want === 'string' && same(m.wantProof, hmac(hello.key, 'want', ...parts, m.want)) ? m.want : 'screen';
        this.emit('request', { sid: channel.id, want, name: hello.name, address: ip, seconds: APPROVAL_MS / 1000 });
      } catch {
        ws.terminate();
      }
    });
  }

  approve(sid) {
    const channel = this.channels.get(sid);
    if (channel) channel.approved = true;
    return !!channel;
  }

  deny(sid, reason = 'denied') { this.end(sid, reason); }

  // ---------- viewer side ----------
  connect(target, password) {
    const device = this.devices.get(target.id) || target;
    const { id, name } = this.profile;
    const nonce = crypto.randomBytes(16).toString('hex');
    this.cancelConnect();
    return new Promise((resolve) => {
      const host = device.address.includes(':') ? `[${device.address}]` : device.address;
      const ws = new WebSocket(`ws://${host}:${device.port || TCP_PORT}`, { handshakeTimeout: 6000, maxPayload: 256 * 1024 });
      this.connecting = ws;
      let channel = null;
      let expected = null;
      let sessionKey = null;
      let info = null;
      let settled = false;
      const settle = (result) => { if (!settled) { settled = true; clearTimeout(timer); resolve(result); } };
      const timer = setTimeout(() => { settle({ error: 'unreachable' }); ws.terminate(); }, 12000);
      this.keepAlive(ws);
      ws.on('open', () => ws.send(JSON.stringify({ v: 1, id, name, nonce })));
      ws.on('error', () => settle({ error: ws.cancelled ? 'cancelled' : 'unreachable' }));
      ws.on('close', () => {
        settle({ error: ws.cancelled ? 'cancelled' : 'unreachable' });
        if (channel) this.drop(channel);
      });
      ws.on('message', async (data) => {
        try {
          const m = JSON.parse(data);
          if (channel) {
            const message = channel.open(m);
            if (!message) return ws.terminate();
            this.emit('message', channel.id, message);
            return;
          }
          if (m.error) { settle({ error: text(m.error, 20) }); ws.close(); return; }
          if (!expected) {
            if (typeof m.salt !== 'string' || typeof m.nonce !== 'string') return ws.terminate();
            info = { id: text(m.id, 16), name: text(m.name, 40) || device.address };
            const key = await scrypt(password, m.salt.slice(0, 64), 32, SCRYPT);
            const parts = [nonce, m.nonce, id, name];
            expected = hmac(key, 'host', ...parts);
            sessionKey = Buffer.from(hmac(key, 'session', ...parts), 'hex');
            ws.send(JSON.stringify({ proof: hmac(key, 'viewer', ...parts) }));
            return;
          }
          // The host must prove it knows the password too, so a fake PC cannot pose as it.
          if (!same(m.proof, expected)) { settle({ error: 'password' }); ws.terminate(); return; }
          channel = new Channel(crypto.randomUUID(), ws, 'viewer', sessionKey);
          this.channels.set(channel.id, channel);
          settle({ sid: channel.id, id: info.id, name: info.name });
        } catch {
          ws.terminate();
        }
      });
    });
  }

  cancelConnect() {
    const ws = this.connecting;
    this.connecting = null;
    if (ws && ![...this.channels.values()].some((c) => c.ws === ws)) { ws.cancelled = true; ws.terminate(); }
  }

  // ---------- both ----------
  keepAlive(ws) {
    let alive = true;
    ws.on('pong', () => { alive = true; });
    const timer = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, 5000);
    ws.on('close', () => clearInterval(timer));
  }

  send(sid, message) { this.channels.get(sid)?.send(message); }

  end(sid, reason) {
    const channel = this.channels.get(sid);
    if (!channel) return;
    channel.send({ t: 'end', reason });
    channel.ws.close();
    this.drop(channel);
  }

  drop(channel) {
    if (this.channels.delete(channel.id)) this.emit('closed', channel.id);
  }

  stop() {
    clearInterval(this.timer);
    this.beacon('bye');
    for (const sid of [...this.channels.keys()]) this.end(sid, 'closed');
  }
}

module.exports = { Net };
