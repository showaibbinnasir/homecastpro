// The phone app. Sharing photos, videos and files comes first; screens are asked for separately.
// `native` is the Android side (Bridge.kt). It calls window.fromNative for everything that arrives later.
const native = window.HomecastNative;
const info = JSON.parse(native.info());

const WORDS = {
  saves: 'Photos and videos go to your gallery, other files to Downloads.', saved: 'in the Homecast folder', show: 'Open',
  drop: 'Tap to open it.', installing: 'Android will ask you to confirm the update.',
  unsupported: 'Updates work in the installed app.',
};

const listeners = {};
const answer = (json) => { const r = JSON.parse(json); if (r.error) throw new Error(r.error); return r.value; };
// The same calls the PC app offers its pages, so files.js and updates.js work on both.
const api = {
  on: (name, fn) => { listeners[name] = fn; },
  notify: (title, body, fileId) => native.notify(title, body, fileId || ''),
  pick: (line) => { sendTo = line; native.pick('any'); },
  'file-room': async (bytes) => answer(native.fileRoom(bytes)),
  'file-begin': async (name, size) => answer(native.fileBegin(name, size)),
  'file-write': async (id, data) => answer(native.fileWrite(id, toBase64(data))),
  'file-finish': async (id) => answer(native.fileFinish(id)),
  'file-abandon': async (id) => native.fileAbandon(id),
  'file-show': async (id) => native.fileShow(id),
  'update-check': () => new Promise((resolve) => { updateWaiters.push(resolve); native.updateCheck(); }),
  'update-install': async () => native.updateInstall(),
  'update-cancel': async () => native.updateCancel(),
  'update-page': async () => native.updatePage(),
};
const updateWaiters = [];

function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
  return btoa(text);
}

// ---------- who we are, and what is remembered ----------
const read = (key, fallback) => { try { return JSON.parse(native.load(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => native.save(key, JSON.stringify(value));
const me = { id: read('id', null), name: read('name', null) || info.name.slice(0, 40), passwords: read('passwords', {}) };
if (!/^[0-9a-f]{16}$/.test(me.id)) { me.id = Link.random(8); write('id', me.id); }

let view = null; // the PC we are connected to
const guests = new Map(); // phones never host; files.js and updates.js look at this
const asking = null;
let pending = []; // shared from another app, waiting for a PC
const link = new Link({ message: heard, closed: () => finish('The connection to the PC was lost.') });

$('name').value = me.name;
$('name').onchange = () => { me.name = $('name').value.trim().slice(0, 40) || info.name; $('name').value = me.name; write('name', me.name); };
$('name').onkeydown = (e) => { if (e.key === 'Enter') e.target.blur(); };

// ---------- finding PCs ----------
const devices = new Map();
function packet({ data, address }) {
  let m;
  try { m = JSON.parse(data); } catch { return; }
  if (!m || m.app !== 'homecast' || !/^[0-9a-f]{16}$/.test(m.id) || m.id === me.id) return;
  if (m.kind === 'bye') devices.delete(m.id);
  else if (m.kind === 'here' && Number.isInteger(m.port) && m.port > 0 && m.port < 65536 && (devices.has(m.id) || devices.size < 50)) {
    devices.set(m.id, { id: m.id, name: String(m.name || address).slice(0, 40), address, port: m.port, seen: Date.now() });
  } else return;
  drawDevices();
}
const lookAround = () => {
  if (document.hidden) return;
  native.look(JSON.stringify({ app: 'homecast', v: 1, kind: 'ask', ask: true, id: me.id, name: me.name, port: 0 }));
  for (const [id, d] of devices) if (Date.now() - d.seen > 10000) devices.delete(id);
  drawDevices();
};
setInterval(lookAround, 2500);

let drawn = '';
function drawDevices() {
  const list = [...devices.values()].sort((a, b) => a.name.localeCompare(b.name));
  const now = JSON.stringify(list.map((d) => [d.id, d.name, !!me.passwords[d.id]]));
  if (now === drawn) return;
  drawn = now;
  $('empty').hidden = list.length > 0;
  $('shelf').replaceChildren(...list.map((d) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.className = 'device';
    const label = Object.assign(document.createElement('span'), { className: 'label', textContent: d.name });
    button.append(monitor(d.id), label);
    button.onclick = () => { const known = devices.get(d.id) || d; if (me.passwords[d.id]) connect(known); else askPassword(known); };
    li.append(button);
    if (me.passwords[d.id]) {
      li.append(Object.assign(document.createElement('button'), {
        className: 'forget', textContent: 'Forget password',
        onclick: () => { delete me.passwords[d.id]; write('passwords', me.passwords); drawDevices(); },
      }));
    }
    return li;
  }));
}

// ---------- connecting ----------
const ERRORS = {
  password: 'That password is not right. Check it on the PC.',
  locked: 'Too many wrong passwords. Wait a minute, then try again.',
  unreachable: 'Could not reach that PC. Check that both are on the same Wi-Fi, and that Homecast is open there and allowed in Windows Firewall.',
  address: 'Enter an address such as 192.168.1.20.',
  version: 'That PC has a different version of Homecast. Update both.',
};
let target = null;
function askPassword(device, error = '') {
  target = device;
  $('ask-title').textContent = device ? `Connect to ${device.name}` : 'Connect by address';
  $('ask-help').textContent = device ? 'You\'ll find its password in Homecast on the PC.' : 'Use this if your PC doesn\'t appear by itself. In Homecast on the PC, press Connect by address to see its address.';
  $('address-field').hidden = !!device;
  $('secret').value = '';
  $('ask-error').textContent = error;
  if (!$('ask-password').open) $('ask-password').showModal();
  (device || $('address').value ? $('secret') : $('address')).focus();
}
$('by-address').onclick = () => askPassword(null);
$('ask-cancel').onclick = () => $('ask-password').close();
$('ask-password').querySelector('form').onsubmit = (event) => {
  event.preventDefault();
  const password = $('secret').value;
  const address = $('address').value.trim();
  if (!target && !/^[A-Za-z0-9.:-]{1,253}$/.test(address)) { $('ask-error').textContent = ERRORS.address; return; }
  if (!password) { $('ask-error').textContent = 'Enter the password.'; return; }
  $('ask-password').close();
  connect(target || { id: '', name: address, address, manual: true }, password, $('remember').checked);
};

let attempt = 0;
async function connect(device, password, remember) {
  const mine = ++attempt;
  $('waiting-screen').replaceChildren(monitor(device.id));
  $('waiting-title').textContent = `Connecting to ${device.name}`;
  $('waiting-text').textContent = 'Checking the password.';
  if (!$('waiting').open) $('waiting').showModal();
  const result = await link.connect({ address: device.address, port: device.port, id: me.id, name: me.name, password: password || me.passwords[device.id] });
  if (mine !== attempt) return;
  if (result.error) {
    $('waiting').close();
    if (result.error === 'password') {
      if (!password) { delete me.passwords[device.id]; write('passwords', me.passwords); drawDevices(); }
      askPassword(device.manual ? null : device, ERRORS.password);
    } else if (result.error !== 'cancelled') toast(ERRORS[result.error] || ERRORS.unreachable);
    return;
  }
  if (password) {
    if (remember) me.passwords[result.id] = password; else delete me.passwords[result.id];
    write('passwords', me.passwords);
    drawDevices();
  }
  $('waiting-title').textContent = `Waiting for ${result.name}`;
  $('waiting-text').textContent = 'Someone there needs to press Allow.';
  startSession(result);
}
function cancelWaiting() {
  attempt++;
  $('waiting').close();
  if (view) { closeSession('cancelled'); } else link.close();
}
$('waiting-cancel').onclick = cancelWaiting;
$('waiting').oncancel = (event) => { event.preventDefault(); cancelWaiting(); };

// ---------- the session ----------
const FINISHED = {
  denied: (n) => `${n} didn't allow the connection.`, unanswered: (n) => `Nobody answered on ${n}.`,
  stopped: (n) => `${n} disconnected.`, closed: (n) => `${n} closed Homecast.`,
};

// A size whose text stays readable on a small screen, in the shape of this one held sideways.
function comfortableSize() {
  const long = Math.max(screen.width, screen.height); const short = Math.min(screen.width, screen.height);
  const wanted = Math.min(1200, Math.max(720, short * 1.5), Math.max(720, short * devicePixelRatio));
  return { width: Math.round((wanted * long) / short), height: Math.round(wanted) };
}

function startSession({ id, name }) {
  const pc = new RTCPeerConnection();
  const session = { id, name, pc, ice: [], ready: false, mode: 'files', files: null, sound: false, showing: false };
  view = session;
  link.send({ t: 'want', value: 'files' });
  link.send({ t: 'screen', ...comfortableSize() });
  pc.ondatachannel = ({ channel }) => { if (channel.label === 'files' && !session.files) session.files = new FileLine(session, channel); };
  pc.onicecandidate = (e) => { if (e.candidate) link.send({ t: 'ice', candidate: e.candidate.toJSON() }); };
  pc.ontrack = ({ track, receiver }) => {
    if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0;
    if ('playoutDelayHint' in receiver) receiver.playoutDelayHint = 0;
    const element = track.kind === 'video' ? $('video') : $('audio');
    element.srcObject = new MediaStream([track]);
  };
  pc.onconnectionstatechange = () => {
    clearTimeout(session.lost);
    if (view !== session) return;
    if (pc.connectionState === 'failed') finish('The connection dropped. Check the Wi-Fi, then connect again.');
    if (pc.connectionState === 'disconnected') session.lost = setTimeout(() => { if (view === session) finish('The connection to the PC was lost.'); }, 10000);
  };
}

async function heard(message) {
  const session = view;
  if (!session) return;
  const { pc } = session;
  if (message.t === 'offer') {
    await pc.setRemoteDescription({ type: 'offer', sdp: message.sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    link.send({ t: 'answer', sdp: tuneAnswer(pc.localDescription.sdp) });
    session.ready = true;
    for (const c of session.ice.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    if (view === session) openSession();
  } else if (message.t === 'ice') {
    if (session.ready) await pc.addIceCandidate(message.candidate).catch(() => {});
    else session.ice.push(message.candidate);
  } else if (message.t === 'mode') setMode(message);
  else if (message.t === 'preparing') toast('Adding a display to the PC. The first time, someone there needs to approve the setup.');
  else if (message.t === 'denied') denied(message);
  else if (message.t === 'show-ok') { session.asked = null; hideToast(); native.startShow(); drawSession(); }
  else if (message.t === 'show-answer') native.showAnswer(String(message.sdp));
  else if (message.t === 'show-ice') native.showIce(JSON.stringify(message.candidate));
  else if (message.t === 'show-end') native.stopShow();
  else if (message.t === 'end') finish(FINISHED[message.reason]?.(session.name) || `Disconnected from ${session.name}.`);
}

const hideToast = () => $('toast').classList.remove('on');

function openSession() {
  $('waiting').close();
  $('home').hidden = true;
  $('session').hidden = false;
  $('session-pc').replaceChildren(monitor(view.id));
  $('session-name').textContent = view.name;
  native.session(true, view.name);
  drawSession();
  scrollTo(0, 0);
}

function drawSession() {
  if (!view) return;
  const { asked, showing, files } = view;
  for (const id of ['send-media', 'send-music', 'send-any']) $(id).disabled = !files?.ready;
  for (const [id, want] of [['do-mirror', 'mirror'], ['do-extend', 'extend'], ['do-show', 'show']]) {
    $(id).disabled = !!asked && asked !== want;
    $(id).classList.toggle('waiting', asked === want);
  }
  $('do-show').classList.toggle('on', showing);
  $('show-title').textContent = showing ? 'Stop showing this phone' : 'Show this phone on the PC';
  $('show-text').textContent = showing ? `${view.name} can see everything on this screen` : info.canShareSound ? 'With sound from apps that allow it' : 'Picture only on this version of Android';
  if (files?.ready && pending.length) { files.offer(pending); pending = []; drawPending(); }
}
const drawLive = drawSession; // files.js calls this when the file link opens or closes

function ask(want) {
  if (!view || view.asked) return;
  view.asked = want;
  toast(`Press Allow on ${view.name}.`);
  link.send({ t: 'ask', value: want });
  drawSession();
}
$('do-mirror').onclick = () => ask('mirror');
$('do-extend').onclick = () => ask('extend');
$('do-show').onclick = () => { if (view?.showing) native.stopShow(); else ask('show'); };

function denied({ value, reason }) {
  view.asked = null;
  drawSession();
  toast(reason === 'unanswered' ? `Nobody answered on ${view.name}.` : reason === 'display' ? `${view.name} couldn't add a second display.`
    : reason === 'failed' ? `${view.name} couldn't share its screen.` : value === 'show' ? `${view.name} didn't allow showing this phone.` : `${view.name} didn't allow that.`);
}

// ---------- the PC's screen on this phone ----------
let idleTimer;
function setMode({ value, sound }) {
  view.asked = null;
  hideToast();
  view.mode = value;
  view.sound = !!sound;
  const open = value === 'mirror' || value === 'extend';
  if (open) {
    $('quality').value = value === 'extend' ? 'sharp' : 'smooth';
    $('starting').hidden = false;
    $('stats').textContent = '';
    if ($('viewer').hidden) { native.fullScreen(true); wakeBar(); }
    $('viewer').hidden = false;
    for (const el of [$('video'), $('audio')]) el.play().catch(() => {});
    view.frames = null;
    clearInterval(view.statsTimer);
    view.statsTimer = setInterval(readStats, 1000);
    drawSoundButton();
  } else closeViewer();
  drawSession();
}
function closeViewer() {
  if ($('viewer').hidden) return;
  $('viewer').hidden = true;
  clearInterval(view?.statsTimer);
  clearTimeout(idleTimer);
  native.fullScreen(false);
}
$('back').onclick = () => { link.send({ t: 'ask', value: 'files' }); closeViewer(); };

async function readStats() {
  const session = view;
  if (!session) return;
  let video; let rtt = 0;
  for (const s of (await session.pc.getStats()).values()) {
    if (s.type === 'inbound-rtp' && s.kind === 'video') video = s;
    if (s.type === 'candidate-pair' && s.nominated && s.currentRoundTripTime) rtt = s.currentRoundTripTime;
  }
  if (!video || view !== session) return;
  const last = session.frames ?? video.framesDecoded;
  if (video.framesDecoded > last) $('starting').hidden = true;
  session.frames = session.frames === null ? video.framesDecoded : Math.min(last, video.framesDecoded);
  if (video.frameWidth) $('stats').textContent = `${video.frameWidth}×${video.frameHeight}, ${Math.round(video.framesPerSecond || 0)} fps, ${Math.round(rtt * 500)} ms network`;
}
function drawSoundButton() {
  $('mute').disabled = !view?.sound;
  $('mute').textContent = !view?.sound ? 'No sound shared' : $('audio').muted ? 'Unmute' : 'Mute';
  $('mute').setAttribute('aria-pressed', String(!!view?.sound && $('audio').muted));
}
$('mute').onclick = () => { $('audio').muted = !$('audio').muted; drawSoundButton(); };
$('quality').onchange = (e) => link.send({ t: 'quality', value: e.target.value });
function wakeBar() {
  $('viewer').classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => $('viewer').classList.add('idle'), 4000);
}
$('viewer').onpointerdown = wakeBar;

// ---------- ending ----------
function closeSession(reason) {
  const session = view;
  if (!session) return;
  closeViewer();
  view = null;
  clearTimeout(session.lost);
  clearInterval(session.statsTimer);
  native.stopShow();
  session.files?.close();
  session.pc.close();
  link.end(reason);
  native.session(false, '');
  $('video').srcObject = $('audio').srcObject = null;
  $('audio').muted = false;
  $('session').hidden = true;
  $('home').hidden = false;
  if ($('waiting').open) $('waiting').close();
  offerUpdate();
}
function finish(message) { closeSession('ended'); if (message) toast(message); }
$('leave').onclick = () => closeSession('ended');

// ---------- choosing and sharing ----------
// A file on this phone, read piece by piece, so long videos never have to fit in memory.
class PhoneFile {
  constructor({ id, name, size }) { Object.assign(this, { id, name, size }); }

  slice(from, to) {
    const length = Math.min(to, this.size) - from;
    return {
      arrayBuffer: async () => {
        const response = await fetch(`/shared/${this.id}/${from}/${length}`, { cache: 'no-store' });
        if (!response.ok) throw new Error('The file could not be read');
        return response.arrayBuffer();
      },
    };
  }
}
for (const [button, kind] of [['send-media', 'media'], ['send-music', 'audio'], ['send-any', 'any']]) {
  $(button).onclick = () => { sendTo = view?.files; native.pick(kind); };
}
function drawPending() {
  $('pending').hidden = !pending.length;
  if (pending.length) $('pending-text').textContent = `${pending.length === 1 ? pending[0].name : `${pending.length} files`} ready. Choose a PC.`;
}
$('pending-drop').onclick = () => { pending = []; drawPending(); };

// ---------- everything Android tells us ----------
const EVENTS = {
  socket: (e) => link.event(e),
  packet,
  picked: (files) => { if (files.length) { if (sendTo?.ready) sendTo.offer(files.map((f) => new PhoneFile(f))); else toast('The PC is no longer connected.'); } },
  shared: (files) => {
    pending = files.map((f) => new PhoneFile(f));
    drawPending();
    drawSession(); // sends straight away if a PC is already connected
  },
  'show-offer': (e) => { view.showing = true; link.send({ t: 'show-offer', sdp: e.sdp }); drawSession(); },
  'show-ice': (e) => link.send({ t: 'show-ice', candidate: e }),
  'show-ended': (e) => {
    if (!view) return;
    if (view.showing) link.send({ t: 'show-end' });
    view.showing = false;
    view.asked = null;
    drawSession();
    if (e.message) toast(e.message);
  },
  update: (state) => { updateWaiters.splice(0).forEach((resolve) => resolve(state)); listeners.update?.(state); },
  toast: (e) => toast(e.message),
  back: () => {
    const open = document.querySelector('dialog[open]');
    if (open) open.dispatchEvent(new Event('cancel', { cancelable: true })) && open.close();
    else if (!$('viewer').hidden) $('back').click();
    else native.leaveApp();
  },
};
window.fromNative = (name, data) => { try { EVENTS[name]?.(data); } catch (error) { console.error(error); } };
drawDevices();
lookAround();
native.ready();
