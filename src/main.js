const { app, BrowserWindow, Notification, ipcMain, session, desktopCapturer, powerSaveBlocker, safeStorage, screen, shell, clipboard } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Net } = require('./net');
const displays = require('./displays');
const received = require('./received-files');
const updater = require('./updater');

// Low-delay streaming: real local addresses, no throttling when minimised.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns,CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

app.setAppUserModelId('app.homecast.desktop'); // so Windows shows notifications as Homecast
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(start);

let win;
let net;
let settings;
let capture = null; // what the next screen capture may take: { sourceId, sound }
let awake = null;
const notes = new Set();

const file = () => path.join(app.getPath('userData'), 'settings.json');
const PASSWORD_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

function newPassword() {
  return Array.from({ length: 8 }, () => PASSWORD_LETTERS[crypto.randomInt(PASSWORD_LETTERS.length)]).join('');
}

const seal = (value) => (safeStorage.isEncryptionAvailable()
  ? `e:${safeStorage.encryptString(value).toString('base64')}` : `p:${value}`);
function unseal(value) {
  try {
    if (value.startsWith('p:')) return value.slice(2);
    return safeStorage.decryptString(Buffer.from(value.slice(2), 'base64'));
  } catch { return null; }
}

function load() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { /* first run */ }
  settings = {
    id: /^[0-9a-f]{16}$/.test(saved.id) ? saved.id : crypto.randomBytes(8).toString('hex'),
    name: saved.name || os.hostname().slice(0, 40),
    password: (saved.password && unseal(saved.password)) || newPassword(),
    available: saved.available !== false,
    sound: saved.sound !== false,
    remembered: saved.remembered || {},
  };
  save();
}

function save() {
  const data = JSON.stringify({ ...settings, password: seal(settings.password) }, null, 2);
  fs.writeFileSync(`${file()}.tmp`, data);
  fs.renameSync(`${file()}.tmp`, file());
}

const publicSettings = () => ({
  id: settings.id, name: settings.name, password: settings.password, available: settings.available,
  sound: settings.sound, remembered: Object.keys(settings.remembered), addresses: net.addresses(),
  port: net.port, canShareSound: process.platform === 'win32',
});

const tell = (channel, ...args) => { if (win && !win.isDestroyed()) win.webContents.send(channel, ...args); };

// Brings the window up when someone nearby is waiting for an answer.
function attention() {
  if (win.isMinimized()) win.restore();
  win.show();
  win.setAlwaysOnTop(true);
  win.moveTop();
  win.focus();
  win.flashFrame(true);
}

async function start() {
  load();
  net = new Net({ id: settings.id, name: settings.name, password: settings.password, available: settings.available });
  net.on('devices', (list) => tell('devices', list));
  net.on('message', (sid, message) => tell('message', sid, message));
  net.on('closed', (sid) => tell('closed', sid));
  net.on('problem', (message) => tell('problem', message));
  net.on('request', (request) => {
    tell('request', request);
    attention();
  });

  const ses = session.defaultSession;
  const allowed = new Set(['fullscreen', 'display-capture', 'media']);
  ses.setPermissionRequestHandler((_, permission, done) => done(allowed.has(permission)));
  ses.setPermissionCheckHandler((_, permission) => allowed.has(permission));
  ses.setDisplayMediaRequestHandler(async (_, done) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const wanted = capture;
      capture = null;
      // Never swap in another screen: the person chose this one.
      const video = wanted && sources.find((s) => s.id === wanted.sourceId);
      if (!video) return done({});
      done(wanted.sound && process.platform === 'win32' ? { video, audio: 'loopback' } : { video });
    } catch { done({}); }
  });

  updater.init((state) => tell('update', state));
  handlers();
  let trouble = null;
  await net.start().catch((error) => { trouble = error; });
  displays.tidy();
  createWindow();
  if (trouble) win.webContents.once('did-finish-load', () => tell('problem', `Networking could not start: ${trouble.message}`));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1120, height: 740, minWidth: 760, minHeight: 560, show: false,
    backgroundColor: '#cfdde4', title: 'Homecast',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#14242f', height: 40 },
    icon: path.join(__dirname, 'ui', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false,
    },
  });
  win.removeMenu();
  // The only window the page may open is the empty one that shows a phone's screen.
  win.webContents.setWindowOpenHandler(({ url, frameName }) => (url === 'about:blank' && frameName.startsWith('phone-') ? {
    action: 'allow',
    overrideBrowserWindowOptions: {
      width: 420, height: 860, minWidth: 200, minHeight: 200, backgroundColor: '#000000', autoHideMenuBar: true,
      icon: path.join(__dirname, 'ui', 'icon.png'),
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
    },
  } : { action: 'deny' }));
  win.webContents.on('did-create-window', (child) => {
    child.removeMenu();
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    child.webContents.on('will-navigate', (event) => event.preventDefault());
  });
  win.on('closed', () => app.quit());
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.on('enter-full-screen', () => tell('fullscreen', true));
  win.on('leave-full-screen', () => tell('fullscreen', false));
  win.once('ready-to-show', () => win.show());
  setTimeout(() => { if (!win.isDestroyed() && !win.isVisible()) win.show(); }, 5000);
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
}

function handlers() {
  const on = (name, fn) => ipcMain.handle(name, (event, ...args) => {
    if (event.sender !== win?.webContents) throw new Error('Not allowed');
    return fn(...args);
  });

  on('start', () => ({ settings: publicSettings(), devices: net.deviceList() }));

  on('settings', async (changes) => {
    if (typeof changes.name === 'string' && changes.name.trim()) settings.name = changes.name.trim().slice(0, 40);
    if (typeof changes.available === 'boolean') settings.available = changes.available;
    if (typeof changes.sound === 'boolean') settings.sound = changes.sound;
    if (changes.password === 'new') changes.password = newPassword();
    if (typeof changes.password === 'string' && changes.password.length >= 6 && changes.password.length <= 64) {
      settings.password = changes.password;
      await net.setPassword(settings.password);
    }
    net.update({ name: settings.name, available: settings.available });
    save();
    return publicSettings();
  });

  on('connect', async ({ id, address, password, remember }) => {
    const stored = settings.remembered[id];
    const secret = password || (stored && unseal(stored));
    if (!secret) return { error: 'needs-password' };
    const target = { id: String(id || ''), address: String(address || '').trim() };
    if (!/^[A-Za-z0-9.:-]{1,253}$/.test(target.address)) return { error: 'address' };
    const result = await net.connect(target, secret);
    if (result.sid && password) {
      if (remember) settings.remembered[result.id] = seal(password);
      else delete settings.remembered[result.id];
      save();
    } else if (result.error === 'password' && stored && !password) {
      delete settings.remembered[id];
      save();
    }
    const shown = screen.getDisplayMatching(win.getBounds());
    const size = { width: Math.round(shown.size.width * shown.scaleFactor), height: Math.round(shown.size.height * shown.scaleFactor) };
    return { ...result, size, remembered: Object.keys(settings.remembered) };
  });
  on('cancel', () => net.cancelConnect());
  on('forget', (id) => { delete settings.remembered[id]; save(); return Object.keys(settings.remembered); });

  on('screens', async () => {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 480, height: 300 } });
    const primary = String(screen.getPrimaryDisplay().id);
    const hidden = displays.virtualAreas();
    const real = sources.filter((s) => {
      const d = screen.getAllDisplays().find((x) => String(x.id) === s.display_id);
      if (!d || !hidden.length) return true;
      const area = screen.dipToScreenRect(null, d.bounds);
      return !hidden.some((h) => Math.abs(h.x - area.x) < 4 && Math.abs(h.y - area.y) < 4);
    });
    return real.map((s, i) => ({
      id: s.id, name: real.length > 1 ? `Screen ${i + 1}` : 'Your screen',
      primary: s.display_id === primary, image: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(),
    }));
  });
  on('approve', (sid) => net.approve(sid));
  on('capture', async (choice) => {
    capture = { sourceId: String(choice.sourceId), sound: !!choice.sound };
    // Chromium only starts a capture shortly after a click; adding a display can take longer than that.
    await win.webContents.executeJavaScript('0', true);
  });
  on('notify', (title, body, fileId) => {
    if (!win.isFocused()) win.flashFrame(true);
    if (!Notification.isSupported()) return;
    const note = new Notification({ title: String(title).slice(0, 200), body: String(body).slice(0, 200) });
    notes.add(note); // kept, or clicking it later would do nothing
    note.on('close', () => notes.delete(note));
    note.on('click', () => { notes.delete(note); if (fileId) { received.show(String(fileId)); return; } if (win.isMinimized()) win.restore(); win.show(); win.focus(); });
    note.show();
  });
  on('update-check', () => updater.check());
  on('update-install', () => { updater.install(); });
  on('update-cancel', () => updater.cancel());
  on('update-page', () => updater.page());
  on('file-room', (bytes) => received.room(Number(bytes)));
  on('file-begin', (name, size) => received.begin(name, size));
  on('file-write', (id, data) => received.write(id, data));
  on('file-finish', (id) => received.finish(id));
  on('file-abandon', (id) => received.abandon(id));
  on('file-show', (id) => received.show(id));
  on('display-status', () => displays.status());
  on('display-setup', () => displays.setup());
  on('display-remove', () => displays.remove());
  on('display-attach', ({ width, height }) => displays.attach({ width: Number(width) || 1920, height: Number(height) || 1080 }));
  on('display-detach', (key) => displays.detach([String(key)]));
  on('display-arrange', () => { if (process.platform === 'win32') shell.openExternal('ms-settings:display'); });
  on('deny', (sid) => net.deny(sid));
  on('attention', attention);
  on('answered', () => { win.setAlwaysOnTop(false); win.flashFrame(false); });
  on('send', (sid, message) => net.send(sid, message));
  on('end', (sid, reason) => net.end(sid, String(reason || 'ended')));

  on('awake', (yes) => {
    if (yes && awake === null) awake = powerSaveBlocker.start('prevent-display-sleep');
    if (!yes && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
  });
  on('fullscreen', (yes) => win.setFullScreen(!!yes));
  on('dark', (yes) => {
    if (process.platform === 'win32') win.setTitleBarOverlay({ color: '#00000000', symbolColor: yes ? '#ffffff' : '#14242f', height: 40 });
  });
  on('copy', (value) => clipboard.writeText(String(value)));
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
let leaving = false;
app.on('before-quit', (event) => {
  if (leaving || !net) return;
  leaving = true;
  event.preventDefault();
  net.stop();
  displays.detachAll();
  received.abandonAll();
  setTimeout(() => app.quit(), 250); // lets the goodbye messages leave
});
