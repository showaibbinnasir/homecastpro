// The phone's end of the password-protected control channel. It speaks the same protocol as src/net.js.
// Native code only carries the bytes; every check happens here.
class Link {
  constructor({ message, closed }) {
    Object.assign(this, { onmessage: message, onclosed: closed, id: 0, live: null });
  }

  static async key(bytes) { return crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); }

  static async hmac(key, ...parts) {
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(JSON.stringify(parts)));
    return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  static random(bytes) {
    return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  // Compared in constant time, like the PC does.
  static same(a, b) {
    if (typeof a !== 'string' || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  connect({ address, port = 47800, id, name, password }) {
    this.close();
    const live = { id: ++this.id, sent: 0, received: 0, key: null, expected: null, session: null, info: null, reading: Promise.resolve(), writing: Promise.resolve() };
    this.live = live;
    const nonce = Link.random(16);
    return new Promise((resolve) => {
      live.settle = (result) => {
        if (live.settled) return;
        live.settled = true;
        clearTimeout(timer);
        if (result.error) { native.close(live.id); if (this.live === live) this.live = null; }
        resolve(result);
      };
      const timer = setTimeout(() => live.settle({ error: 'unreachable' }), 15000);
      live.heard = (raw) => this.heard(live, raw, { nonce, id, name, password, address });
      live.opened = () => native.send(live.id, JSON.stringify({ v: 1, id, name, nonce }));
      native.open(live.id, `ws://${address.includes(':') ? `[${address}]` : address}:${port}`);
    });
  }

  // Called for each socket event from native code.
  event({ id, kind, data }) {
    const { live } = this;
    if (!live || live.id !== id) return;
    if (kind === 'open') live.opened();
    else if (kind === 'text') {
      live.reading = live.reading.then(() => live.heard(data)).catch((error) => { console.error(error); this.drop(live); });
    } else if (kind === 'closed') {
      // What arrived before the close, such as the reason for it, is handled first.
      live.reading = live.reading.then(() => { live.settle({ error: 'unreachable' }); this.drop(live); });
    }
  }

  async heard(live, raw, { nonce, id, name, password, address }) {
    if (this.live !== live) return;
    const m = JSON.parse(raw);
    if (live.key) {
      const { n, body, mac } = m;
      if (n !== live.received + 1 || typeof body !== 'string' || !Link.same(mac, await Link.hmac(live.key, 'host', n, body))) throw new Error('Bad message');
      live.received = n;
      await this.onmessage(JSON.parse(body));
      return;
    }
    if (m.error) { live.settle({ error: String(m.error).slice(0, 20) }); return; }
    if (!live.expected) {
      if (typeof m.salt !== 'string' || typeof m.nonce !== 'string') throw new Error('Bad greeting');
      const utf8 = (s) => new TextEncoder().encode(s);
      live.info = { id: String(m.id || '').slice(0, 16), name: String(m.name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) || address };
      const key = await Link.key(await scrypt.scrypt(utf8(password), utf8(m.salt.slice(0, 64)), 16384, 8, 1, 32));
      const parts = [nonce, m.nonce, id, name];
      live.expected = await Link.hmac(key, 'host', ...parts);
      live.session = (await Link.hmac(key, 'session', ...parts)).match(/../g).map((h) => parseInt(h, 16));
      native.send(live.id, JSON.stringify({
        proof: await Link.hmac(key, 'viewer', ...parts), want: 'files', wantProof: await Link.hmac(key, 'want', ...parts, 'files'),
      }));
      return;
    }
    // The PC must prove it knows the password too, so a fake PC cannot pose as it.
    if (!Link.same(m.proof, live.expected)) { live.settle({ error: 'password' }); return; }
    live.key = await Link.key(Uint8Array.from(live.session));
    live.settle({ ok: true, ...live.info });
  }

  send(message) {
    const { live } = this;
    if (!live?.key) return;
    live.writing = live.writing.then(async () => {
      const body = JSON.stringify(message);
      const n = ++live.sent;
      native.send(live.id, JSON.stringify({ n, body, mac: await Link.hmac(live.key, 'viewer', n, body) }));
    }).catch((error) => console.error(error));
  }

  drop(live) {
    if (this.live !== live) return;
    this.live = null;
    native.close(live.id);
    live.settle({ error: 'unreachable' });
    if (live.key) this.onclosed();
  }

  // Says goodbye, then closes.
  end(reason) {
    const { live } = this;
    if (!live) return;
    this.send({ t: 'end', reason });
    this.live = null;
    live.writing.then(() => native.close(live.id));
  }

  close() {
    const { live } = this;
    this.live = null;
    if (live) { native.close(live.id); live.settle({ error: 'cancelled' }); }
  }
}
