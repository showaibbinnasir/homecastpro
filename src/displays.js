// Turns the virtual displays on and off. The driver keeps up to four "plugged in";
// attaching one extends the Windows desktop onto it, which needs no administrator rights.
const { execFile } = require('child_process');
const path = require('path');
const { app, desktopCapturer, screen } = require('electron');

const PATH = 72; const MODE = 64; const NONE = 0xffffffff;
const ALL_PATHS = 1; const ACTIVE_PATHS = 2;
const APPLY = 0x80 | 0x20 | 0x400 | 0x200; // apply, supplied config, allow changes, save
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let win32 = null;
function load() {
  if (win32) return win32;
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const advapi32 = koffi.load('advapi32.dll');
  win32 = {
    sizes: user32.func('int __stdcall GetDisplayConfigBufferSizes(uint32_t, void *, void *)'),
    query: user32.func('int __stdcall QueryDisplayConfig(uint32_t, void *, void *, void *, void *, void *)'),
    set: user32.func('int __stdcall SetDisplayConfig(uint32_t, void *, uint32_t, void *, uint32_t)'),
    info: user32.func('int __stdcall DisplayConfigGetDeviceInfo(void *)'),
    modes: user32.func('int __stdcall EnumDisplaySettingsW(void *, uint32_t, void *)'),
    change: user32.func('int __stdcall ChangeDisplaySettingsExW(void *, void *, void *, uint32_t, void *)'),
    reg: advapi32.func('int __stdcall RegGetValueW(int64_t, void *, void *, uint32_t, void *, void *, void *)'),
  };
  return win32;
}

const wide = (s) => Buffer.from(`${s}\0`, 'utf16le');
const text = (buffer, at, chars) => buffer.toString('utf16le', at, at + chars * 2).split('\0')[0];

// Each path is one source (a desktop area) feeding one target (a monitor).
const source = (p) => `${p.toString('hex', 0, 8)}:${p.readUInt32LE(8)}`;
const target = (p) => `${p.toString('hex', 20, 28)}:${p.readUInt32LE(28)}`;

function query(kind) {
  const w = load();
  for (let i = 0; i < 5; i++) {
    const np = Buffer.alloc(4); const nm = Buffer.alloc(4);
    if (w.sizes(kind, np, nm)) break;
    const paths = Buffer.alloc(Math.max(1, np.readUInt32LE()) * PATH);
    const modes = Buffer.alloc(Math.max(1, nm.readUInt32LE()) * MODE);
    const result = w.query(kind, np, paths, nm, modes, null);
    if (result === 122) continue; // the setup changed while we were asking
    if (result) break;
    const cut = (b, size, n) => Array.from({ length: n }, (_, k) => Buffer.from(b.subarray(k * size, (k + 1) * size)));
    return { paths: cut(paths, PATH, np.readUInt32LE()), modes: cut(modes, MODE, nm.readUInt32LE()) };
  }
  throw new Error('Windows did not return its display setup');
}

function isVirtual(p) {
  const b = Buffer.alloc(420);
  b.writeUInt32LE(2, 0); b.writeUInt32LE(420, 4);
  p.copy(b, 8, 20, 32); // adapter and target
  return load().info(b) === 0 && /#MTT1337#/i.test(text(b, 164, 128));
}

function gdiName(p) {
  const b = Buffer.alloc(84);
  b.writeUInt32LE(1, 0); b.writeUInt32LE(84, 4);
  p.copy(b, 8, 0, 12); // adapter and source
  return load().info(b) === 0 ? text(b, 20, 32) : '';
}

function virtualTargets() {
  const found = new Map();
  for (const p of query(ALL_PATHS).paths) {
    if (p.readInt32LE(60) && !found.has(target(p)) && isVirtual(p)) found.set(target(p), p);
  }
  return found;
}

function apply(paths, modes) {
  // Keep only the modes these paths use, renumbered.
  const kept = [];
  const out = paths.map((original) => {
    const p = Buffer.from(original);
    for (const at of [12, 32]) {
      const i = p.readUInt32LE(at);
      if (i !== NONE && modes[i]) { kept.push(modes[i]); p.writeUInt32LE(kept.length - 1, at); } else p.writeUInt32LE(NONE, at);
    }
    return p;
  });
  return load().set(out.length, Buffer.concat(out), kept.length, kept.length ? Buffer.concat(kept) : null, APPLY);
}

const place = ({ modes }, p) => {
  const m = modes[p.readUInt32LE(12)];
  return m && { width: m.readUInt32LE(16), height: m.readUInt32LE(20), x: m.readInt32LE(28), y: m.readInt32LE(32) };
};

// Picks the sharpest offered size with the viewer's shape that its screen can show.
function bestSize(offered, want) {
  const shape = want.width / want.height;
  const score = (s) => Math.abs(Math.log(s.width / s.height / shape)) * 20
    + Math.abs(Math.log((s.width * s.height) / (want.width * want.height))) + (s.width > want.width ? 0.5 : 0);
  return [...offered].sort((a, b) => score(a) - score(b))[0];
}

function setSize(name, want) {
  const w = load();
  const device = wide(name);
  const offered = [];
  for (let i = 0; i < 2000; i++) {
    const dm = Buffer.alloc(220);
    dm.writeUInt16LE(220, 68);
    if (!w.modes(device, i, dm)) break;
    offered.push({ width: dm.readUInt32LE(172), height: dm.readUInt32LE(176), hz: dm.readUInt32LE(184) });
  }
  const size = bestSize(offered.filter((s) => s.hz >= 59 && s.hz <= 61), want);
  if (!size) return;
  const dm = Buffer.alloc(220);
  dm.writeUInt16LE(220, 68);
  dm.writeUInt32LE(0x580000, 72); // width, height, refresh rate
  dm.writeUInt32LE(size.width, 172); dm.writeUInt32LE(size.height, 176); dm.writeUInt32LE(size.hz, 184);
  w.change(device, dm, null, 1, null);
}

const ours = new Set(); // targets switched on by this run of the app

function installedByUs() {
  if (process.platform !== 'win32') return false;
  try {
    const size = Buffer.alloc(4); size.writeUInt32LE(1024);
    // HKEY_LOCAL_MACHINE, text value, 64-bit view
    return load().reg(-2147483646, wide('SOFTWARE\\Homecast'), wide('DisplayDriver'), 0x10002, null, Buffer.alloc(1024), size) === 0;
  } catch { return false; }
}

function status() {
  if (process.platform !== 'win32') return { supported: false, ready: false, own: false };
  let ready = false;
  try { ready = virtualTargets().size > 0; } catch (error) { console.error('Display control:', error.message); }
  return { supported: true, ready, own: installedByUs() };
}

// Finds the screen-capture source that shows the desktop area at this position.
async function sourceAt(area) {
  for (let i = 0; i < 25; i++) {
    const shown = screen.getAllDisplays().find((d) => {
      const r = screen.dipToScreenRect(null, d.bounds);
      return Math.abs(r.x - area.x) < 4 && Math.abs(r.y - area.y) < 4 && Math.abs(r.width - area.width) < 4;
    });
    if (shown) {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const match = sources.find((s) => s.display_id === String(shown.id));
      if (match) return match.id;
    }
    await sleep(200);
  }
  return null;
}

async function attach(want) {
  const known = virtualTargets();
  if (!known.size) return { error: 'driver' };
  const now = query(ACTIVE_PATHS);
  const busyTargets = new Set(now.paths.map(target));
  const busySources = new Set(now.paths.map(source));
  const free = query(ALL_PATHS).paths.find((p) => known.has(target(p)) && p.readInt32LE(60)
    && !busyTargets.has(target(p)) && !busySources.has(source(p)));
  if (!free) return { error: 'full' };
  const key = target(free);
  const added = Buffer.from(free);
  added.writeUInt32LE(NONE, 12); added.writeUInt32LE(NONE, 32); added.writeUInt32LE(1, 68);
  const code = apply([...now.paths, added], now.modes);
  if (code) return { error: 'windows', code };
  ours.add(key);
  try {
    let live = null;
    for (let i = 0; i < 25 && !live; i++) {
      await sleep(200);
      live = query(ACTIVE_PATHS).paths.find((p) => target(p) === key);
    }
    if (!live) throw new Error('The display did not switch on');
    setSize(gdiName(live), want);
    await sleep(400);
    const after = query(ACTIVE_PATHS);
    const area = place(after, after.paths.find((p) => target(p) === key));
    const sourceId = area && await sourceAt(area);
    if (!sourceId) throw new Error('The display could not be captured');
    return { key, sourceId, width: area.width, height: area.height };
  } catch (error) {
    detach([key]);
    return { error: 'windows', detail: error.message };
  }
}

function detach(keys) {
  try {
    const now = query(ACTIVE_PATHS);
    const stay = now.paths.filter((p) => !keys.includes(target(p)));
    if (stay.length && stay.length < now.paths.length) {
      // One display must sit at 0,0: if the main one was virtual, hand over to the first left.
      const spots = stay.map((p) => place(now, p)).filter(Boolean);
      if (spots.length && !spots.some((s) => s.x === 0 && s.y === 0)) {
        const moved = new Set(stay.map((p) => p.readUInt32LE(12)));
        for (const i of moved) {
          const m = now.modes[i];
          if (m) { m.writeInt32LE(m.readInt32LE(28) - spots[0].x, 28); m.writeInt32LE(m.readInt32LE(32) - spots[0].y, 32); }
        }
      }
      apply(stay, now.modes);
    }
  } catch { /* nothing left to switch off */ }
  keys.forEach((k) => ours.delete(k));
}

// Displays that Homecast's own driver keeps ready are switched off unless a device is using them.
function tidy() {
  if (process.platform !== 'win32') return;
  try {
    const idle = [...virtualTargets().keys()].filter((k) => !ours.has(k));
    if (idle.length && installedByUs()) detach(idle);
  } catch { /* no driver */ }
}

const detachAll = () => { if (ours.size) detach([...ours]); };

function runSetup(action) {
  const folder = app.isPackaged ? path.join(process.resourcesPath, 'driver') : path.join(__dirname, '..', 'driver');
  const quoted = path.join(folder, 'setup.ps1').replace(/'/g, "''");
  const command = "try { $p = Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList "
    + `('-NoProfile -ExecutionPolicy Bypass -File "' + '${quoted}' + '" ${action}'); exit $p.ExitCode } catch { exit 99 }`;
  // A module path inherited from PowerShell 7 stops Windows PowerShell loading its own modules.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, env },
      (error) => resolve(error ? (Number.isInteger(error.code) ? error.code : 98) : 0));
  });
}

async function setup() {
  const code = await runSetup('install');
  if (code === 99) return { error: 'declined' };
  if (code === 11) return { error: 'signature' };
  if (code !== 0 && code !== 10 && code !== 3010) return { error: 'setup', code };
  for (let i = 0; i < 60; i++) {
    if (virtualTargets().size) {
      await sleep(2500); // Windows first extends onto the new displays by itself
      tidy();
      await sleep(500);
      return { ok: true };
    }
    await sleep(500);
  }
  return { error: code === 3010 ? 'restart' : 'setup', code };
}

async function remove() {
  detachAll();
  const code = await runSetup('remove');
  return code === 0 ? { ok: true } : { error: code === 99 ? 'declined' : 'setup', code };
}

// Areas of virtual displays, so they are not offered as "your screen" to mirror.
function virtualAreas() {
  if (process.platform !== 'win32') return [];
  try {
    const now = query(ACTIVE_PATHS);
    return now.paths.filter(isVirtual).map((p) => place(now, p)).filter(Boolean);
  } catch { return []; }
}

module.exports = { status, attach, detach, detachAll, tidy, setup, remove, virtualAreas, bestSize };
