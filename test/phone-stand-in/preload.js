const crypto = require('crypto');
const dgram = require('dgram');
const fs = require('fs');
const path = require('path');
const { WebSocket } = require('ws');
const store = {}; const sockets = new Map(); const open = new Map(); let show = null;
const files = process.env.PHONE_FILES; const inbox = process.env.PHONE_INBOX;
const tell = (name, data) => setTimeout(() => window.fromNative(name, data), 0);
const ok = (fn) => { try { return JSON.stringify({ value: fn() ?? null }); } catch (e) { return JSON.stringify({ error: e.message }); } };
const describe = (names) => names.map((n) => ({ id: Buffer.from(n).toString('hex'), name: n, size: fs.statSync(path.join(files, n)).size }));
window.log = { notes: [], full: false, session: null };
const udp = dgram.createSocket('udp4');
udp.on('message', (data, from) => tell('packet', { data: String(data), address: from.address }));
udp.bind(0, () => udp.setBroadcast(true));
window.HomecastNative = {
  info: () => JSON.stringify({ name: 'Galaxy', version: '1.4.0', canShareSound: true }),
  load: (k) => store[k] || '', save: (k, v) => { store[k] = v; },
  look: (packet) => {
    for (const n of Object.values(require('os').networkInterfaces()).flat()) {
      if (n.family === 'IPv4' && !n.internal) { const m = n.netmask.split('.'); udp.send(packet, 47801, n.address.split('.').map((p, i) => Number(p) | (~m[i] & 255)).join('.')); }
    }
  },
  open: (id, url) => {
    const ws = new WebSocket(url); sockets.set(id, ws);
    ws.on('open', () => tell('socket', { id, kind: 'open' }));
    ws.on('message', (d) => tell('socket', { id, kind: 'text', data: String(d) }));
    ws.on('close', () => tell('socket', { id, kind: 'closed' })); ws.on('error', () => {});
  },
  send: (id, text) => { const ws = sockets.get(id); if (ws?.readyState === 1) ws.send(text); },
  close: (id) => { sockets.get(id)?.close(); sockets.delete(id); },
  notify: (title) => { window.log.notes.push(title); },
  session: (on, name) => { window.log.session = on ? name : null; },
  fullScreen: (on) => { window.log.full = on; },
  pick: (kind) => { window.log.pick = kind; tell('picked', describe(window.choose || [])); },
  shareInto: (names) => tell('shared', describe(names)),
  fileRoom: () => ok(() => true),
  fileBegin: (name, size) => ok(() => { const id = crypto.randomUUID(); open.set(id, { fd: fs.openSync(path.join(inbox, `${id}.part`), 'w'), name, size }); return id; }),
  fileWrite: (id, b64) => ok(() => { fs.writeSync(open.get(id).fd, Buffer.from(b64, 'base64')); }),
  fileFinish: (id) => ok(() => { const f = open.get(id); fs.closeSync(f.fd); fs.renameSync(path.join(inbox, `${id}.part`), path.join(inbox, f.name)); return f.name; }),
  fileAbandon: (id) => { fs.rmSync(path.join(inbox, `${id}.part`), { force: true }); }, fileShow() {},
  updateCheck: () => tell('update', { state: 'latest', current: '1.4.0', supported: true }), updateInstall() {}, updateCancel() {}, updatePage() {},
  leaveApp: () => { window.log.left = true; }, ready() {},
  startShow: async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 540, height: 1170 });
    const g = canvas.getContext('2d'); let i = 0;
    const timer = setInterval(() => { g.fillStyle = '#d02090'; g.fillRect(0, 0, 540, 1170); g.fillStyle = '#fff'; g.fillRect((i += 9) % 400, 300, 140, 140); }, 33);
    const pc = new RTCPeerConnection();
    show = { pc, timer };
    pc.onicecandidate = (e) => e.candidate && tell('show-ice', e.candidate.toJSON());
    canvas.captureStream(30).getTracks().forEach((t) => pc.addTrack(t));
    const audio = new AudioContext(); const out = audio.createMediaStreamDestination(); const tone = audio.createOscillator(); tone.connect(out); tone.start();
    out.stream.getTracks().forEach((t) => pc.addTrack(t));
    await pc.setLocalDescription(await pc.createOffer());
    tell('show-offer', { sdp: pc.localDescription.sdp });
  },
  showAnswer: (sdp) => { show?.pc.setRemoteDescription({ type: 'answer', sdp }); },
  showIce: (c) => { show?.pc.addIceCandidate(JSON.parse(c)).catch(() => {}); },
  stopShow: () => { if (!show) return; clearInterval(show.timer); show.pc.close(); show = null; tell('show-ended', {}); },
};
