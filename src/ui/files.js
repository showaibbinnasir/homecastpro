// Sending files between connected PCs, over the same encrypted link as the picture.
// Each connection has one "files" channel. Either side offers files, the other accepts or declines,
// then the contents follow in order. The receiver confirms what it has saved to disk, so a slow disk
// slows the sender down instead of filling memory.
const CHUNK = 64 * 1024;
const BATCH = 1024 * 1024; // written to disk, and confirmed, in pieces of this size
const AHEAD = 16 * 1024 * 1024; // how far the sender may run ahead of the receiver's disk
const MAX_FILES = 1000;

function sizeText(bytes) {
  if (bytes < 1000) return `${bytes} bytes`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let n = bytes; let u = -1;
  do { n /= 1000; u++; } while (n >= 999.5 && u < units.length - 1);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[u]}`;
}
const describe = (files) => (files.length === 1 ? files[0].name : `${files.length} files`);
const total = (files) => files.reduce((sum, f) => sum + f.size, 0);

// ---------- the card shown for each transfer ----------
class Card {
  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'transfer';
    this.title = document.createElement('b');
    this.note = document.createElement('p');
    this.bar = document.createElement('progress');
    this.bar.max = 1;
    this.actions = document.createElement('div');
    this.actions.className = 'actions';
    this.el.append(this.title, this.note, this.bar, this.actions);
    $('transfers').prepend(this.el);
  }

  set(title, note, buttons = [], progress = null) {
    this.title.textContent = title;
    this.note.textContent = note;
    this.bar.hidden = progress === null;
    this.bar.setAttribute('aria-label', title);
    this.actions.replaceChildren(...buttons.map(([label, onclick, className = 'quiet']) => (
      onclick instanceof Node ? onclick : Object.assign(document.createElement('button'), { textContent: label, onclick, className }))));
    if (progress !== null) this.progress(progress);
  }

  progress(part, note) {
    this.bar.value = part;
    if (note) this.note.textContent = note;
  }

  close(after = 0) { setTimeout(() => this.el.remove(), after); }
}

// Shows speed and time left, refreshed a few times a second.
function pace(card, size) {
  const started = performance.now();
  let last = 0;
  return (done) => {
    const now = performance.now();
    if (now - last < 250 && done < size) return;
    last = now;
    const speed = done / Math.max(0.001, (now - started) / 1000);
    const left = Math.ceil((size - done) / speed);
    const time = !Number.isFinite(left) || now - started < 1000 ? '' : left > 90 ? `, about ${Math.round(left / 60)} minutes left` : `, about ${left} seconds left`;
    card.progress(size ? done / size : 1, `${sizeText(done)} of ${sizeText(size)}${time}`);
  };
}

const STOPPED = {
  declined: (n) => `${n} declined the files.`,
  cancelled: (n) => `${n} cancelled.`,
  space: (n) => `Not enough free disk space on ${n}.`,
  disk: (n) => `${n} could not save the files.`,
  read: () => 'A file could not be read. It may have been moved or changed.',
  left: (n) => `The connection to ${n} ended before this finished.`,
};

class FileLine {
  constructor(owner, channel) {
    Object.assign(this, { owner, channel, outgoing: new Map(), incoming: new Map(), receiving: null, trusted: false });
    this.sendQueue = Promise.resolve();
    this.readQueue = Promise.resolve();
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = 1024 * 1024;
    channel.onopen = () => fileButtons();
    channel.onclose = () => this.close();
    // One at a time and in order: a file's end must wait until its contents are on disk.
    channel.onmessage = ({ data }) => {
      this.readQueue = this.readQueue.then(() => this.heard(data)).catch((error) => console.error(error));
    };
    if (channel.readyState === 'open') fileButtons();
  }

  get ready() { return this.channel.readyState === 'open'; }

  tell(message) { if (this.ready) this.channel.send(JSON.stringify(message)); }

  // ---------- sending ----------
  offer(files) {
    if (!files.length) return;
    if (files.length > MAX_FILES) { toast(`Send up to ${MAX_FILES} files at a time.`); return; }
    const id = crypto.randomUUID();
    const job = { id, files, size: total(files), confirmed: 0, card: new Card(), stopped: null, wake: () => {} };
    this.outgoing.set(id, job);
    job.card.set(`Sending ${describe(files)}`, `Waiting for ${this.owner.name} to accept.`, [['Cancel', () => this.stopSending(job, null)]]);
    this.tell({ t: 'offer', id, files: files.map((f) => ({ name: f.name, size: f.size })) });
  }

  stopSending(job, reason, tellThem = true) {
    if (job.stopped) return;
    job.stopped = reason || 'self';
    this.outgoing.delete(job.id);
    if (tellThem) this.tell({ t: 'cancel', id: job.id, reason: reason || 'cancelled' });
    job.wake();
    if (!reason) job.card.close();
    else job.card.set(`${describe(job.files)} not sent`, STOPPED[reason]?.(this.owner.name) || STOPPED.disk(this.owner.name), [['Close', () => job.card.close()]]);
  }

  async sendContents(job) {
    if (job.stopped) return;
    job.pace = pace(job.card, job.size);
    job.card.set(`Sending ${describe(job.files)} to ${this.owner.name}`, `0 of ${sizeText(job.size)}`, [['Cancel', () => this.stopSending(job, null)]], 0);
    let sent = 0;
    for (const [i, file] of job.files.entries()) {
      this.tell({ t: 'file', id: job.id, i });
      for (let at = 0; at < file.size; at += BATCH) {
        let data;
        try {
          data = await file.slice(at, at + BATCH).arrayBuffer();
          if (data.byteLength !== Math.min(BATCH, file.size - at)) throw new Error('The file changed');
        } catch { this.stopSending(job, 'read'); return; }
        for (let k = 0; k < data.byteLength; k += CHUNK) {
          while (!job.stopped && this.ready && (sent - job.confirmed > AHEAD || this.channel.bufferedAmount > 4 * 1024 * 1024)) {
            await new Promise((resolve) => {
              job.wake = resolve;
              this.channel.onbufferedamountlow = resolve;
              setTimeout(resolve, 200);
            });
          }
          if (job.stopped || !this.ready) return;
          const piece = data.slice(k, k + CHUNK);
          this.channel.send(piece);
          sent += piece.byteLength;
        }
      }
      if (job.stopped) return;
      this.tell({ t: 'file-end', id: job.id, i });
    }
  }

  // ---------- receiving ----------
  offered({ id, files }) {
    const fine = typeof id === 'string' && id.length <= 40 && !this.incoming.has(id) && this.incoming.size < 20
      && Array.isArray(files) && files.length > 0 && files.length <= MAX_FILES
      && files.every((f) => f && typeof f.name === 'string' && f.name.length <= 1000 && Number.isSafeInteger(f.size) && f.size >= 0)
      && Number.isSafeInteger(total(files));
    if (!fine) return;
    const job = { id, files: files.map(({ name, size }) => ({ name, size })), size: total(files), done: 0, card: new Card(), accepted: false, last: null };
    this.incoming.set(id, job);
    if (this.trusted) {
      api.notify(`${this.owner.name} is sending ${describe(files)}`, `${sizeText(job.size)}, to the Homecast folder in Downloads.`);
      this.accept(job);
      return;
    }
    const rest = document.createElement('label');
    rest.className = 'check';
    const box = Object.assign(document.createElement('input'), { type: 'checkbox' });
    rest.append(box, ' Accept the rest until we disconnect');
    job.card.set(`${this.owner.name} wants to send ${describe(files)}`, `${sizeText(job.size)}. Saves to the Homecast folder in Downloads.`, [
      ['', rest],
      ['Decline', () => this.stopReceiving(job, 'declined')],
      ['Accept', () => { this.trusted = this.trusted || box.checked; this.accept(job); }, 'primary'],
    ]);
    api.notify(`${this.owner.name} shared ${describe(files)} with you`, `${sizeText(job.size)}. Open Homecast to accept or decline.`);
  }

  async accept(job) {
    if (job.accepted) return;
    job.accepted = true;
    const room = await api['file-room'](job.size).catch(() => null);
    if (!this.incoming.has(job.id)) return;
    if (!room) { this.stopReceiving(job, room === false ? 'space' : 'disk'); return; }
    job.pace = pace(job.card, job.size);
    job.card.set(`Receiving ${describe(job.files)} from ${this.owner.name}`, `0 of ${sizeText(job.size)}`, [['Cancel', () => this.stopReceiving(job, 'cancelled')]], 0);
    this.tell({ t: 'accept', id: job.id });
  }

  stopReceiving(job, reason, theirs = false) {
    if (!this.incoming.delete(job.id)) return;
    if (this.receiving?.job === job) {
      if (this.receiving.file) api['file-abandon'](this.receiving.file);
      this.receiving = null;
    }
    if (!theirs) this.tell({ t: 'cancel', id: job.id, reason });
    if (!theirs && ['declined', 'cancelled'].includes(reason)) { job.card.close(); return; }
    const why = reason === 'space' ? 'Not enough free disk space on this PC.' : reason === 'disk' ? 'This PC could not save the files.'
      : STOPPED[reason]?.(this.owner.name) || STOPPED.cancelled(this.owner.name);
    job.card.set(`${describe(job.files)} not received`, why, [['Close', () => job.card.close()]]);
  }

  async flush() {
    const now = this.receiving;
    if (!now?.waiting.length) return;
    const data = new Uint8Array(now.held);
    let at = 0;
    for (const piece of now.waiting) { data.set(new Uint8Array(piece), at); at += piece.byteLength; }
    now.waiting = [];
    now.held = 0;
    await api['file-write'](now.file, data);
    if (this.receiving !== now) return;
    now.job.done += data.length;
    now.job.pace(now.job.done);
    this.tell({ t: 'saved', id: now.job.id, bytes: now.job.done });
  }

  async heard(data) {
    if (typeof data !== 'string') {
      const now = this.receiving;
      if (!now?.file) return; // left over from a transfer that was cancelled
      now.waiting.push(data);
      now.held += data.byteLength;
      if (now.held >= BATCH) await this.flush().catch((error) => { console.error(error); this.stopReceiving(now.job, 'disk'); });
      return;
    }
    const m = JSON.parse(data);
    const out = this.outgoing.get(m.id);
    const job = this.incoming.get(m.id);
    if (m.t === 'offer') this.offered(m);
    else if (m.t === 'accept' && out && !out.started) {
      out.started = true;
      this.sendQueue = this.sendQueue.then(() => this.sendContents(out)).catch((error) => { console.error(error); this.stopSending(out, 'read'); });
    } else if (m.t === 'saved' && out && Number.isSafeInteger(m.bytes)) {
      out.confirmed = Math.min(out.size, m.bytes);
      out.pace?.(out.confirmed);
      out.wake();
    } else if (m.t === 'complete' && out?.started) {
      this.outgoing.delete(out.id);
      out.card.set(`Sent ${describe(out.files)}`, `${sizeText(out.size)}, saved on ${this.owner.name}.`, [['Close', () => out.card.close()]]);
      out.card.close(8000);
      api.notify(`Sent ${describe(out.files)}`, `Saved on ${this.owner.name}.`);
    } else if (m.t === 'cancel') {
      if (out) this.stopSending(out, typeof m.reason === 'string' && Object.hasOwn(STOPPED, m.reason) ? m.reason : 'cancelled', false);
      if (job) this.stopReceiving(job, m.reason === 'read' ? 'read' : 'cancelled', true);
    } else if (m.t === 'file' && job?.accepted && !this.receiving && job.files[m.i] && m.i === (job.next || 0)) {
      const now = { job, file: null, waiting: [], held: 0 };
      this.receiving = now;
      try {
        now.file = await api['file-begin'](job.files[m.i].name, job.files[m.i].size);
        if (this.receiving !== now) api['file-abandon'](now.file); // cancelled in the meantime
      } catch (error) { console.error(error); this.stopReceiving(job, 'disk'); }
    } else if (m.t === 'file-end' && job && this.receiving?.job === job && m.i === (job.next || 0)) {
      const now = this.receiving;
      try {
        await this.flush();
        if (this.receiving !== now) return;
        await api['file-finish'](now.file);
        job.last = now.file;
        job.next = m.i + 1;
        this.receiving = null;
      } catch (error) { console.error(error); this.stopReceiving(job, 'disk'); return; }
      if (job.next === job.files.length) {
        this.incoming.delete(job.id);
        this.tell({ t: 'complete', id: job.id });
        api.notify(`Download complete: ${describe(job.files)}`, `From ${this.owner.name}. Click to show it in the folder.`, job.last);
        job.card.set(`Received ${describe(job.files)}`, `${sizeText(job.size)} from ${this.owner.name}, in the Homecast folder in Downloads.`, [
          ['Close', () => job.card.close()], ['Show in folder', () => { api['file-show'](job.last); job.card.close(); }, 'primary']]);
      }
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const job of [...this.outgoing.values()]) this.stopSending(job, 'left', false);
    for (const job of [...this.incoming.values()]) this.stopReceiving(job, 'left', true);
    fileButtons();
  }
}

// ---------- choosing files ----------
let sendTo = null;
function pickFiles(line) {
  if (!line?.ready) { toast('That PC needs the newest Homecast to receive files.'); return; }
  sendTo = line;
  $('pick-files').value = '';
  $('pick-files').click();
}
$('pick-files').onchange = () => { if (sendTo?.ready) sendTo.offer([...$('pick-files').files]); };
$('send-files').onclick = () => pickFiles(view?.files);

function fileButtons() {
  $('send-files').disabled = !view?.files?.ready;
  $('send-files').title = view && !view.files?.ready ? 'That PC needs the newest Homecast to receive files' : '';
  drawLive();
}

// Dropping files: on the picture sends to the PC being watched, on a device in the list sends to it.
function dropTarget(event) {
  if (document.querySelector('dialog[open]')) return null;
  if (view && !$('viewer').hidden) return { line: view.files, el: $('viewer') };
  const row = event.target.closest?.('#guests li');
  if (row) return { line: guests.get(row.dataset.sid)?.files, el: row };
  return guests.size === 1 ? { line: [...guests.values()][0].files, el: $('live') } : null;
}
const hasFiles = (event) => [...(event.dataTransfer?.types || [])].includes('Files');
const clearDrop = () => document.querySelectorAll('.dropping').forEach((el) => el.classList.remove('dropping'));
document.addEventListener('dragover', (event) => {
  event.preventDefault();
  clearDrop();
  const to = hasFiles(event) ? dropTarget(event) : null;
  event.dataTransfer.dropEffect = to?.line?.ready ? 'copy' : 'none';
  if (to?.line?.ready) to.el.classList.add('dropping');
});
document.addEventListener('dragleave', (event) => { if (!event.relatedTarget) clearDrop(); });
document.addEventListener('drop', (event) => {
  event.preventDefault();
  clearDrop();
  if (!hasFiles(event)) return;
  const to = dropTarget(event);
  if (!to) { toast(guests.size ? 'Drop the files on a device in the list.' : 'Connect to a PC first, then drop files to send them.'); return; }
  if (!to.line?.ready) { toast('That PC needs the newest Homecast to receive files.'); return; }
  const items = [...event.dataTransfer.items].filter((i) => i.kind === 'file');
  if (items.some((i) => i.webkitGetAsEntry()?.isDirectory)) { toast('Folders can\'t be sent. Zip the folder first, or drop the files inside it.'); return; }
  to.line.offer([...event.dataTransfer.files]);
});
