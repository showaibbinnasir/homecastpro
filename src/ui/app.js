const $ = (id) => document.getElementById(id);
const api = window.homecast;

const QUALITY = {
  smooth: { height: 1080, fps: 60, bitrate: 16e6 },
  sharp: { height: 4320, fps: 60, bitrate: 35e6 },
  light: { height: 720, fps: 60, bitrate: 5e6 },
};

let me = null;
let devices = [];
let toastTimer;

function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('on');
  // A modal dialog covers the page, so the message is announced but may sit behind it.
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 5000);
}

// ---------- each PC gets its own small landscape, always the same for that PC ----------
const SCENES = [
  ['#ff8a5b', '#ffd166', '#7a2e4d', '#3c1a3d'], ['#5ec2d8', '#fff1b8', '#1f6f78', '#123f4d'],
  ['#8f7ae6', '#ffb3c7', '#4a3aa0', '#271f63'], ['#7fcf8f', '#fff6c2', '#2b7a4b', '#174a35'],
  ['#ff9fb2', '#fff0d9', '#c04a6b', '#6f2447'], ['#4f8ef0', '#ffe08a', '#2450a8', '#142c66'],
];
function monitor(id) {
  let h = 7;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [sky, sun, near, front] = SCENES[h % SCENES.length];
  const x = 30 + (h >>> 5) % 110;
  const a = 45 + (h >>> 9) % 25;
  const b = 50 + (h >>> 13) % 25;
  const el = document.createElement('div');
  el.className = 'screen';
  el.style.setProperty('--glow', `${sky}b0`);
  el.innerHTML = `<div class="glass"><svg viewBox="0 0 172 102" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="172" height="102" fill="${sky}"/><circle cx="${x}" cy="38" r="17" fill="${sun}"/>
    <path d="M0 ${a} Q45 ${a - 28} 90 ${b} T172 ${a} V102 H0Z" fill="${near}"/>
    <path d="M0 ${b + 26} Q60 ${b + 2} 110 ${a + 26} T172 ${b + 16} V102 H0Z" fill="${front}"/></svg></div>`;
  return el;
}

// ---------- home ----------
function drawDevices() {
  $('empty').hidden = devices.length > 0;
  $('shelf').replaceChildren(...devices.map((d) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.className = 'device';
    button.title = `Connect to ${d.name} (${d.address})`;
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = d.name;
    button.append(monitor(d.id), label);
    button.onclick = () => (me.remembered.includes(d.id) ? connect(d) : askPassword(d));
    li.append(button);
    if (me.remembered.includes(d.id)) {
      const forget = document.createElement('button');
      forget.className = 'forget';
      forget.textContent = 'Forget password';
      forget.onclick = async () => { me.remembered = await api.forget(d.id); drawDevices(); };
      li.append(forget);
    }
    return li;
  }));
}

function drawSettings() {
  if (document.activeElement !== $('name')) $('name').value = me.name;
  if (document.activeElement !== $('password')) $('password').value = me.password;
  $('available').checked = me.available;
  $('sound').checked = me.sound;
}

async function change(changes) {
  me = await api.settings(changes);
  drawSettings();
}

$('name').onchange = () => change({ name: $('name').value });
$('password').onchange = async () => {
  const value = $('password').value;
  if (value.length < 6) { $('password').value = me.password; return toast('Use at least 6 characters for the password'); }
  await change({ password: value });
  toast('Password changed');
};
for (const id of ['name', 'password']) $(id).onkeydown = (e) => { if (e.key === 'Enter') e.target.blur(); };
$('reveal').onclick = () => {
  const hidden = $('password').type === 'password';
  $('password').type = hidden ? 'text' : 'password';
  $('reveal').textContent = hidden ? 'Hide' : 'Show';
};
$('copy').onclick = async () => { await api.copy(me.password); toast('Password copied'); };
$('renew').onclick = async () => { await change({ password: 'new' }); $('password').value = me.password; toast('New password set. PCs that remembered the old one will need it.'); };
$('available').onchange = (e) => change({ available: e.target.checked });
$('sound').onchange = (e) => setSound(e.target.checked);

// ---------- connecting to another PC ----------
let target = null;
const ERRORS = {
  password: 'That password is not right. Check it on the other PC.',
  locked: 'Too many wrong passwords. Wait a minute, then try again.',
  unreachable: 'Could not reach that PC. Check Homecast is open there and allowed in Windows Firewall on private networks.',
  address: 'Enter an address such as 192.168.1.20.',
  version: 'That PC has a different version of Homecast. Update both PCs.',
};

function askPassword(device, error = '') {
  target = device;
  const manual = !device;
  $('ask-title').textContent = manual ? 'Connect by address' : `Connect to ${device.name}`;
  $('ask-help').textContent = manual
    ? `Use this if a PC doesn't appear by itself. This PC's address is ${me.addresses[0] || 'not available: join a network first'}.`
    : 'You\'ll find its password in Homecast on that PC.';
  $('address-field').hidden = !manual;
  $('secret').value = '';
  $('ask-error').textContent = error;
  if (!$('ask-password').open) $('ask-password').showModal();
  (manual && !$('address').value ? $('address') : $('secret')).focus();
}
$('by-address').onclick = () => askPassword(null);
$('ask-cancel').onclick = () => $('ask-password').close();
$('ask-password').querySelector('form').onsubmit = (event) => {
  event.preventDefault();
  const password = $('secret').value;
  const address = $('address').value.trim();
  if (!target && !address) { $('ask-error').textContent = ERRORS.address; return; }
  if (!password) { $('ask-error').textContent = 'Enter the password.'; return; }
  const device = target;
  $('ask-password').close();
  connect(device || { id: '', address, name: address, manual: true }, password, $('remember').checked);
};

let attempt = 0;
async function connect(device, password, remember) {
  const mine = ++attempt;
  $('waiting-screen').replaceChildren(monitor(device.id));
  $('waiting-title').textContent = `Connecting to ${device.name}`;
  $('waiting-text').textContent = 'Checking the password.';
  if (!$('waiting').open) $('waiting').showModal();
  const result = await api.connect({ id: device.id, address: device.address, password, remember });
  if (result.remembered) { me.remembered = result.remembered; drawDevices(); }
  if (mine !== attempt) { if (result.sid) api.end(result.sid, 'cancelled'); return; }
  if (result.error) {
    $('waiting').close();
    if (['password', 'needs-password', 'address'].includes(result.error)) {
      askPassword(device.manual ? null : device, ERRORS[result.error] || '');
    } else if (result.error !== 'cancelled') toast(ERRORS[result.error] || 'Could not connect to that PC.');
    return;
  }
  $('waiting-title').textContent = `Waiting for ${result.name}`;
  $('waiting-text').textContent = 'Someone there needs to press Allow.';
  startViewing(result);
  api.send(result.sid, { t: 'screen', ...result.size }); // so a second display can match this screen
}
function cancelWaiting() {
  attempt++;
  api.cancel();
  $('waiting').close();
  if (view) stopViewing('cancelled');
}
$('waiting-cancel').onclick = cancelWaiting;
$('waiting').oncancel = (event) => { event.preventDefault(); cancelWaiting(); };

// ---------- viewing ----------
let view = null;
let idleTimer;

const FINISHED = {
  denied: (n) => `${n} didn't allow the connection`,
  unanswered: (n) => `Nobody answered on ${n}`,
  stopped: (n) => `${n} stopped sharing`,
  closed: (n) => `${n} closed Homecast`,
  display: (n) => `${n} couldn't add a second display`,
  failed: (n) => `${n} couldn't start sharing its screen`,
};

function startViewing({ sid, name }) {
  const pc = new RTCPeerConnection();
  view = { sid, name, pc, ice: [], ready: false };
  const current = view;
  pc.ondatachannel = ({ channel }) => { if (channel.label === 'files' && !current.files) current.files = new FileLine(current, channel); };
  pc.onicecandidate = (e) => { if (e.candidate) api.send(sid, { t: 'ice', candidate: e.candidate.toJSON() }); };
  pc.ontrack = ({ track, receiver }) => {
    // Show each frame as soon as it arrives instead of buffering it.
    if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0;
    if ('playoutDelayHint' in receiver) receiver.playoutDelayHint = 0;
    // Separate elements, so the picture never waits for the sound.
    const element = track.kind === 'video' ? $('video') : $('audio');
    element.srcObject = new MediaStream([track]);
    element.play().catch(() => {});
    if (track.kind === 'audio') current.hasSound = true;
    drawSoundButton();
  };
  pc.onconnectionstatechange = () => {
    clearTimeout(current.lost);
    if (pc.connectionState === 'failed') finish(current, 'The connection dropped. Check the Wi-Fi, then connect again.');
    if (pc.connectionState === 'disconnected') {
      current.lost = setTimeout(() => finish(current, `Lost the connection to ${name}`), 10000);
    }
  };
}

function finish(which, message) {
  if (view !== which) return;
  stopViewing('ended');
  if (message) toast(message);
}

// Asks the sender for stereo sound and a fast start instead of a slow quality ramp.
function tuneAnswer(sdp) {
  const formats = {};
  for (const m of sdp.matchAll(/^a=rtpmap:(\d+) ([\w-]+)\//gm)) formats[m[1]] = m[2].toUpperCase();
  const extra = (pt) => (formats[pt] === 'OPUS' ? 'stereo=1;sprop-stereo=1;maxaveragebitrate=192000'
    : ['H264', 'VP8', 'VP9', 'AV1'].includes(formats[pt]) ? 'x-google-start-bitrate=8000' : '');
  const seen = new Set();
  let out = sdp.replace(/^a=fmtp:(\d+) (.*?)\r?$/gm, (line, pt, rest) => {
    seen.add(pt);
    return extra(pt) ? `a=fmtp:${pt} ${rest};${extra(pt)}\r` : line;
  });
  out = out.replace(/^a=rtpmap:(\d+) .*$/gm, (line, pt) => (extra(pt) && !seen.has(pt)
    ? `${line.replace(/\r$/, '')}\r\na=fmtp:${pt} ${extra(pt)}${line.endsWith('\r') ? '\r' : ''}` : line));
  return out;
}

async function viewerMessage(message) {
  const current = view;
  const { pc, sid } = current;
  if (message.t === 'offer') {
    await pc.setRemoteDescription({ type: 'offer', sdp: message.sdp });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    api.send(sid, { t: 'answer', sdp: tuneAnswer(pc.localDescription.sdp) });
    current.ready = true;
    for (const c of current.ice.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    if (view !== current) return;
    $('waiting').close();
    openViewer();
  } else if (message.t === 'ice') {
    if (current.ready) await pc.addIceCandidate(message.candidate).catch(() => {});
    else current.ice.push(message.candidate);
  } else if (message.t === 'preparing') {
    $('waiting-text').textContent = `Adding a display to ${current.name}. The first time, someone there needs to approve the setup.`;
  } else if (message.t === 'mode') {
    current.extend = message.value === 'extend';
    $('quality').value = current.extend ? 'sharp' : 'smooth';
    if (current.extend && !isFull) api.fullscreen(true); // a second display fills the screen
    if (!$('viewer').hidden) showRole();
  } else if (message.t === 'end') {
    finish(current, FINISHED[message.reason]?.(current.name) || `Disconnected from ${current.name}`);
  }
}

function openViewer() {
  $('home').inert = true;
  $('viewer').hidden = false;
  $('starting').hidden = false;
  showRole();
  $('stats').textContent = '';
  $('quality').value = view.extend ? 'sharp' : 'smooth';
  api.awake(true);
  api.dark(true);
  drawSoundButton();
  fileButtons();
  wakeBar();
  view.statsTimer = setInterval(readStats, 1000);
}
function showRole() { $('viewing').textContent = view.extend ? `Second display for ${view.name}` : view.name; }
$('video').onplaying = () => { $('starting').hidden = true; };

async function readStats() {
  const current = view;
  if (!current) return;
  let video; let rtt = 0;
  for (const s of (await current.pc.getStats()).values()) {
    if (s.type === 'inbound-rtp' && s.kind === 'video') video = s;
    if (s.type === 'candidate-pair' && s.nominated && s.currentRoundTripTime) rtt = s.currentRoundTripTime;
  }
  if (!video || !video.frameWidth || view !== current) return;
  const last = current.lastStats || video;
  const per = (key) => {
    const frames = video.jitterBufferEmittedCount - last.jitterBufferEmittedCount;
    return frames > 0 ? (video[key] - last[key]) / frames : 0;
  };
  const delay = Math.round((rtt / 2 + per('jitterBufferDelay') + per('totalDecodeTime')) * 1000);
  current.lastStats = video;
  $('stats').textContent = `${video.frameWidth}×${video.frameHeight}, ${Math.round(video.framesPerSecond || 0)} fps, ${delay} ms delay`;
  $('stats').title = 'Network and playback delay';
}

function drawSoundButton() {
  const has = !!view?.hasSound;
  $('mute').disabled = $('volume').disabled = !has;
  $('mute').textContent = !has ? 'No sound shared' : $('audio').muted ? 'Unmute' : 'Mute';
  $('mute').setAttribute('aria-pressed', String(has && $('audio').muted));
}
$('mute').onclick = () => { $('audio').muted = !$('audio').muted; drawSoundButton(); };
$('volume').oninput = (e) => { $('audio').volume = e.target.value / 100; $('audio').muted = false; drawSoundButton(); };
$('quality').onchange = (e) => { if (view) api.send(view.sid, { t: 'quality', value: e.target.value }); };

let isFull = false;
api.on('fullscreen', (yes) => { isFull = yes; $('full').textContent = yes ? 'Exit full screen' : 'Full screen'; });
const toggleFull = () => api.fullscreen(!isFull);
$('full').onclick = toggleFull;
$('video').ondblclick = toggleFull;
$('leave').onclick = () => stopViewing('ended');

function wakeBar() {
  $('viewer').classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => $('viewer').classList.add('idle'), 3000);
}
$('viewer').onmousemove = wakeBar;
document.addEventListener('keydown', (e) => {
  if (!view || $('viewer').hidden || document.querySelector('dialog[open]')) return;
  wakeBar();
  if (/INPUT|SELECT/.test(e.target.tagName)) return;
  if (e.key === 'f' || e.key === 'F11') toggleFull();
  if (e.key === 'm' && !$('mute').disabled) $('mute').click();
  if (e.key === 'Escape' && isFull) api.fullscreen(false);
});

function stopViewing(reason) {
  if (!view) return;
  const old = view;
  view = null;
  clearInterval(old.statsTimer);
  clearTimeout(old.lost);
  clearTimeout(idleTimer);
  old.files?.close();
  old.pc.close();
  api.end(old.sid, reason);
  $('video').srcObject = $('audio').srcObject = null;
  $('audio').muted = false;
  $('viewer').hidden = true;
  $('home').inert = false;
  if ($('waiting').open) $('waiting').close();
  if (isFull) api.fullscreen(false);
  api.dark(false);
  keepAwake();
  offerUpdate(); // held back while watching
}

// ---------- hosting ----------
// Each connected device is a guest. It either mirrors one of this PC's screens or is a second
// display of its own, and can be switched between the two while connected.
const guests = new Map(); // sid -> guest
const captures = new Map(); // sourceId -> { stream, users, tallest }, shared by guests showing the same screen
const screenSizes = new Map(); // sid -> size of that device's own screen
const requests = [];
let asking = null;
let countdownTimer;
let driver = { supported: false, ready: false, own: false };

const keepAwake = () => api.awake(guests.size > 0 || !!view);

function noteScreen(sid, { width, height }) {
  const fine = (n) => Number.isInteger(n) && n >= 480 && n <= 7680;
  if (fine(width) && fine(height)) screenSizes.set(sid, { width, height });
}

function drawArt(box) {
  const wide = box.dataset.art === 'extend';
  const scene = `<rect width="172" height="51" fill="#4f8ef0"/><circle cx="${wide ? 74 : 26}" cy="19" r="9" fill="#ffe08a"/>
    <path d="M0 26 Q22 10 45 28 T86 26 T130 24 T172 28 V51 H0Z" fill="#2450a8"/><path d="M0 40 Q30 26 60 40 T120 38 T172 36 V51 H0Z" fill="#142c66"/>`;
  box.innerHTML = [0, wide ? 86 : 0].map((x) => `<svg viewBox="${x} 0 86 51" preserveAspectRatio="none" aria-hidden="true">${scene}</svg>`).join('');
}

async function refreshDriver() {
  driver = await api['display-status']();
  $('driver').hidden = !driver.own;
  return driver;
}
$('driver').onclick = () => $('driver-info').showModal();
$('driver-close').onclick = () => $('driver-info').close();
$('driver-remove').onclick = async () => {
  $('driver-info').close();
  if ([...guests.values()].some((g) => g.mode === 'extend' || g.busy)) return toast('Disconnect the second displays first, then remove the driver.');
  const result = await api['display-remove']();
  await refreshDriver();
  toast(result.ok ? 'Second display driver removed' : DISPLAY_ERRORS[result.error] || DISPLAY_ERRORS.setup);
};

// ---------- the permission question ----------
api.on('request', (request) => {
  request.until = Date.now() + request.seconds * 1000;
  requests.push(request);
  nextRequest();
});

const pickedMode = () => document.querySelector('input[name=mode]:checked').value;

function showMode() {
  const extend = pickedMode() === 'extend';
  $('screens').hidden = extend;
  $('extend-note').hidden = !extend;
  $('extend-note').textContent = !driver.supported
    ? 'Second displays only work when this PC runs Windows.'
    : driver.ready
      ? 'Drag windows past the edge of your screen to move them there. They will not see your own screen.'
      : 'First time only: Homecast adds a display driver, and Windows will ask you to approve it. Your screen may flicker for a few seconds.';
  // Two PCs side by side playing the same sound echo, so a second display starts silent.
  $('permission-sound').checked = !extend && me.sound;
  $('allow').disabled = extend ? !driver.supported : !$('screens').children.length;
}
for (const input of document.querySelectorAll('input[name=mode]')) input.onchange = showMode;

async function nextRequest() {
  if (asking || !requests.length) return;
  asking = requests.shift();
  const request = asking;
  $('permission-title').textContent = `${request.name} wants to connect`;
  $('permission-text').textContent = 'They entered the right password. Choose how to use their screen.';
  document.querySelector('input[name=mode][value=mirror]').checked = true;
  $('screens').replaceChildren();
  showMode();
  $('permission').showModal();
  clearInterval(countdownTimer);
  const tick = () => { $('countdown').textContent = `${Math.max(0, Math.ceil((request.until - Date.now()) / 1000))} seconds to answer`; };
  tick();
  countdownTimer = setInterval(tick, 500);
  const [screens] = await Promise.all([api.screens().catch(() => []), refreshDriver()]);
  if (asking !== request) return;
  const chosen = screens.findIndex((s) => s.primary);
  $('screens').replaceChildren(...screens.map((s, i) => {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), {
      type: 'radio', name: 'screen', value: s.id, checked: i === Math.max(0, chosen),
    });
    const image = Object.assign(document.createElement('img'), { src: s.image, alt: '' });
    label.append(input, image, s.name);
    return label;
  }));
  const keep = $('permission-sound').checked;
  showMode();
  if (pickedMode() === 'mirror') $('permission-sound').checked = keep;
}

function closePermission() {
  clearInterval(countdownTimer);
  if ($('permission').open) $('permission').close();
  asking = null;
  api.answered();
  setTimeout(nextRequest, 200);
}

$('deny').onclick = () => { if (asking) api.deny(asking.sid); closePermission(); };
$('permission').oncancel = (event) => { event.preventDefault(); $('deny').click(); };
$('allow').onclick = async () => {
  const request = asking;
  if (!request) return;
  const mode = pickedMode();
  const sourceId = document.querySelector('input[name=screen]:checked')?.value;
  const sound = $('permission-sound').checked;
  closePermission();
  if (!(await api.approve(request.sid))) return;
  if (sound && !me.sound) await change({ sound: true });
  const guest = { sid: request.sid, name: request.name, mode, sound, quality: 'smooth', ice: [], ready: false, busy: true };
  guests.set(guest.sid, guest);
  drawLive();
  try {
    await usePicture(guest, mode, sourceId);
    if (!guests.has(guest.sid)) return;
    await openLine(guest);
  } catch (error) {
    if (!guests.has(guest.sid)) return; // it disconnected while we were getting ready
    console.error(error);
    toast(error.friendly || 'Could not share this screen. Close other capture apps and try again.');
    removeGuest(guest.sid, mode === 'extend' ? 'display' : 'failed', true);
  }
  guest.busy = false;
  drawLive();
};

// ---------- where a guest's picture comes from ----------
const DISPLAY_ERRORS = {
  declined: 'The second display needs that Windows permission. Nothing was installed.',
  signature: 'The display driver file did not pass its safety check, so it was not installed. Reinstall Homecast.',
  restart: 'Restart this PC to finish adding the display driver, then connect again.',
  setup: 'Windows could not set up the display driver. Restart this PC and try again.',
  driver: 'The display driver is not running. Restart this PC and try again.',
  full: 'All second displays are in use. Disconnect one first.',
  windows: 'Windows would not switch on another display. Try again, or restart this PC.',
};
function displayError(result) {
  const error = new Error(`display: ${JSON.stringify(result)}`);
  error.friendly = DISPLAY_ERRORS[result.error] || DISPLAY_ERRORS.windows;
  return error;
}

// Displays are switched on one at a time: two changes at once would undo each other.
let displayQueue = Promise.resolve();
function addDisplay(guest) {
  const work = displayQueue.then(async () => {
    if (!(await refreshDriver()).ready) {
      const result = await api['display-setup']();
      await refreshDriver();
      if (!result.ok) throw displayError(result);
    }
    if (!guests.has(guest.sid)) throw new Error('The device left');
    const display = await api['display-attach'](screenSizes.get(guest.sid) || { width: 1920, height: 1080 });
    if (display.error) throw displayError(display);
    return display;
  });
  displayQueue = work.catch(() => {});
  return work;
}

// Points a guest at a mirrored screen or its own display, then lets go of what it showed before.
async function usePicture(guest, mode, sourceId) {
  let display = null;
  if (mode === 'extend') {
    api.send(guest.sid, { t: 'preparing' });
    display = await addDisplay(guest);
    sourceId = display.sourceId;
  }
  let capture = null;
  try {
    capture = await openCapture(sourceId);
    if (!guests.has(guest.sid)) throw new Error('The device left');
    if (guest.sender) await guest.sender.replaceTrack(capture.stream.getVideoTracks()[0]);
    const [heard] = capture.stream.getAudioTracks();
    const audio = heard ? heard.clone() : null; // a copy per guest, so each can be silent on its own
    if (guest.audioSender) await guest.audioSender.replaceTrack(audio);
    if (!guests.has(guest.sid)) { audio?.stop(); throw new Error('The device left'); }
    const old = { display: guest.display, capture: guest.capture, audio: guest.audio };
    Object.assign(guest, { mode, display, capture, audio, quality: mode === 'extend' ? 'sharp' : 'smooth' });
    drawSound(guest);
    letGo(old);
    api.send(guest.sid, { t: 'mode', value: mode });
    if (guest.sender) tuneSender(guest);
  } catch (error) {
    letGo({ capture, display });
    throw error;
  }
}

function letGo({ capture, display, audio }) {
  audio?.stop();
  if (capture && --capture.users === 0) {
    captures.delete(capture.sourceId);
    capture.stream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
  }
  if (display) {
    displayQueue = displayQueue.then(() => api['display-detach'](display.key)).catch(() => {});
  }
}

let captureQueue = Promise.resolve();
function openCapture(sourceId) {
  const work = captureQueue.then(async () => {
    let capture = captures.get(sourceId);
    if (!capture) {
      capture = { sourceId, users: 0, stream: await captureScreen(sourceId) };
      capture.stream.getVideoTracks()[0].onended = () => {
        for (const g of [...guests.values()]) if (g.capture === capture) removeGuest(g.sid, 'stopped');
      };
      captures.set(sourceId, capture);
    }
    capture.users++;
    return capture;
  });
  captureQueue = work.catch(() => {});
  return work;
}

async function captureScreen(sourceId) {
  const video = { frameRate: { ideal: 60, max: 60 }, width: { max: 7680 }, height: { max: 4320 } };
  const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 };
  let captured;
  try {
    // Sound is always captured on Windows, then let through or not, so it can change mid-cast.
    await api.capture({ sourceId, sound: me.canShareSound });
    captured = await navigator.mediaDevices.getDisplayMedia({ video, audio });
  } catch (error) {
    if (!me.canShareSound) throw error;
    await api.capture({ sourceId, sound: false }); // e.g. a PC with no speakers
    captured = await navigator.mediaDevices.getDisplayMedia({ video });
    toast('This PC has no sound output to share, so only the picture is shared.');
  }
  captured.getVideoTracks()[0].contentHint = 'motion'; // favour smooth movement over still detail
  return captured;
}

// ---------- the connection to a guest ----------
async function openLine(guest) {
  const { sid } = guest;
  const pc = new RTCPeerConnection();
  guest.pc = pc;
  pc.onicecandidate = (e) => { if (e.candidate) api.send(sid, { t: 'ice', candidate: e.candidate.toJSON() }); };
  pc.onconnectionstatechange = () => {
    clearTimeout(guest.lost);
    if (pc.connectionState === 'connected') tuneSender(guest);
    if (pc.connectionState === 'failed') removeGuest(sid, 'ended');
    if (pc.connectionState === 'disconnected') guest.lost = setTimeout(() => removeGuest(sid, 'ended'), 10000);
  };
  const video = pc.addTransceiver(guest.capture.stream.getVideoTracks()[0], { direction: 'sendonly' });
  guest.sender = video.sender;
  // H.264 first: most PCs encode and decode it on the graphics chip.
  const codecs = RTCRtpSender.getCapabilities('video').codecs;
  const isH264 = (c) => c.mimeType === 'video/H264';
  video.setCodecPreferences([...codecs.filter(isH264), ...codecs.filter((c) => !isH264(c))]);
  if (guest.audio) {
    guest.audio.contentHint = 'music';
    guest.audioSender = pc.addTransceiver(guest.audio, { direction: 'sendonly' }).sender;
  }
  guest.files = new FileLine(guest, pc.createDataChannel('files', { priority: 'low' }));
  await pc.setLocalDescription(await pc.createOffer());
  api.send(sid, { t: 'offer', sdp: pc.localDescription.sdp });
  keepAwake();
}

async function tuneSender(guest) {
  if (!guests.has(guest.sid) || !guest.sender || !guest.capture) return;
  const { capture } = guest;
  const [track] = capture.stream.getVideoTracks();
  // Capture no larger than the sharpest viewer of this screen needs: a 4K screen at 60 fps is costly.
  const sharing = [...guests.values()].filter((g) => g.capture === capture);
  const tallest = Math.max(...sharing.map((g) => QUALITY[g.quality].height));
  if (tallest !== capture.tallest) {
    capture.tallest = tallest;
    await track.applyConstraints({
      height: { max: tallest }, width: { max: Math.round(tallest * 32 / 9) }, frameRate: { ideal: 60, max: 60 },
    }).catch(() => {});
    for (const other of sharing) if (other !== guest) tuneSender(other);
  }
  const q = QUALITY[guest.quality];
  const height = track.getSettings().height || q.height;
  const params = guest.sender.getParameters();
  if (!params.encodings?.length) return;
  params.degradationPreference = 'maintain-framerate';
  Object.assign(params.encodings[0], {
    maxBitrate: q.bitrate, maxFramerate: q.fps, scaleResolutionDownBy: Math.max(1, height / q.height),
    priority: 'high', networkPriority: 'high',
  });
  await guest.sender.setParameters(params).catch((e) => console.warn(e));
}

async function hostMessage(guest, message) {
  if (message.t === 'end') removeGuest(guest.sid, 'ended');
  else if (!guest.pc) return;
  else if (message.t === 'answer') {
    await guest.pc.setRemoteDescription({ type: 'answer', sdp: message.sdp });
    guest.ready = true;
    for (const c of guest.ice.splice(0)) await guest.pc.addIceCandidate(c).catch(() => {});
  } else if (message.t === 'ice') {
    if (guest.ready) await guest.pc.addIceCandidate(message.candidate).catch(() => {});
    else guest.ice.push(message.candidate);
  } else if (message.t === 'quality' && Object.hasOwn(QUALITY, message.value)) {
    guest.quality = message.value;
    tuneSender(guest);
  }
}

function removeGuest(sid, reason, quiet = false) {
  const guest = guests.get(sid);
  if (!guest) return;
  guests.delete(sid);
  screenSizes.delete(sid);
  clearTimeout(guest.lost);
  guest.files?.close();
  guest.pc?.close();
  api.end(sid, reason);
  letGo(guest);
  drawLive();
  keepAwake();
  if (!quiet) toast(`${guest.name} disconnected`);
  offerUpdate();
}

$('stop-sharing').onclick = () => {
  for (const sid of [...guests.keys()]) removeGuest(sid, 'stopped', true);
  toast('Stopped sharing with every device');
};
$('arrange').onclick = () => api['display-arrange']();

async function switchMode(guest, mode) {
  if (guest.busy || guest.mode === mode) return;
  guest.busy = true;
  drawLive();
  try {
    let sourceId;
    if (mode === 'mirror') {
      const screens = await api.screens();
      sourceId = (screens.find((s) => s.primary) || screens[0])?.id;
    }
    await usePicture(guest, mode, sourceId);
    if (mode === 'extend') { guest.sound = false; drawSound(guest); }
  } catch (error) {
    console.error(error);
    if (guests.has(guest.sid)) toast(error.friendly || 'Could not switch. The device is still showing what it did before.');
  }
  guest.busy = false;
  drawLive();
}

// ---------- sound ----------
function drawSound(guest) { if (guest.audio) guest.audio.enabled = me.sound && guest.sound; }
async function setSound(on) {
  me.sound = on;
  guests.forEach(drawSound);
  await change({ sound: on });
  drawLive();
}

// ---------- the list of connected devices ----------
function drawLive() {
  $('live').hidden = !guests.size;
  $('arrange').hidden = ![...guests.values()].some((g) => g.mode === 'extend' && g.display);
  const button = (label, onclick, pressed) => {
    const b = Object.assign(document.createElement('button'), { textContent: label, onclick });
    if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed));
    return b;
  };
  $('guests').replaceChildren(...[...guests.values()].map((guest) => {
    const li = document.createElement('li');
    li.dataset.sid = guest.sid;
    const name = document.createElement('b');
    name.textContent = guest.name;
    li.append(name);
    if (guest.busy) {
      li.append(Object.assign(document.createElement('span'), { className: 'busy', textContent: 'Setting up…' }));
    } else {
      const segments = document.createElement('div');
      segments.className = 'segments';
      const extend = button('Second display', () => switchMode(guest, 'extend'), guest.mode === 'extend');
      extend.disabled = !driver.supported;
      segments.append(button('Mirror', () => switchMode(guest, 'mirror'), guest.mode === 'mirror'), extend);
      li.append(segments);
      if (guest.audio) {
        const on = me.sound && guest.sound;
        const sound = button(on ? 'Sound on' : 'Sound off', async () => {
          guest.sound = !on;
          if (guest.sound && !me.sound) await setSound(true);
          drawSound(guest);
          drawLive();
        });
        sound.className = 'small';
        li.append(sound);
      }
    }
    if (guest.files?.ready) {
      const send = button('Send files', () => pickFiles(guest.files));
      send.className = 'small';
      li.append(send);
    }
    const leave = button('Disconnect', () => removeGuest(guest.sid, 'stopped'));
    leave.className = 'small';
    li.append(leave);
    return li;
  }));
}

// ---------- messages from the network ----------
// Handled one at a time, so an answer is always applied before what follows it.
let queue = Promise.resolve();
api.on('message', (sid, message) => {
  queue = queue.then(async () => {
    if (message.t === 'screen') noteScreen(sid, message);
    else if (view?.sid === sid) await viewerMessage(message);
    else if (guests.has(sid)) await hostMessage(guests.get(sid), message);
  }).catch((error) => {
    console.error(error);
    if (view?.sid === sid) finish(view, 'Could not start the picture. Try connecting again.');
    else removeGuest(sid, 'failed');
  });
});
api.on('closed', (sid) => {
  queue = queue.then(() => {
    if (view?.sid === sid) finish(view, `Lost the connection to ${view.name}`);
    removeGuest(sid, 'ended');
    screenSizes.delete(sid);
    const i = requests.findIndex((r) => r.sid === sid);
    if (i >= 0) requests.splice(i, 1);
    if (asking?.sid === sid) { toast(`${asking.name} is no longer waiting`); closePermission(); }
  });
});
api.on('devices', (list) => { devices = list; if (me) drawDevices(); });
api.on('problem', toast);

api.start().then((state) => {
  me = state.settings;
  devices = state.devices;
  $('mine').replaceChildren(monitor(me.id));
  drawSettings();
  drawDevices();
  for (const art of document.querySelectorAll('.art')) drawArt(art);
  refreshDriver();
});
