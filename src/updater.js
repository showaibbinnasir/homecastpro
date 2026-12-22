// Finds, downloads and installs new versions from this project's GitHub releases.
// Nothing is downloaded until the person agrees. The download is checked against the
// checksum published with the release before it is installed.
const { app, shell } = require('electron');

const PAGE = 'https://github.com/showaibbinnasir/homecastpro/releases/latest';
let state = { state: 'idle' };
let tell = () => {};
let updater = null;
let token = null;

const supported = () => app.isPackaged && process.platform === 'win32';
const publicState = () => ({ ...state, current: app.getVersion(), supported: supported() });
function set(next) {
  state = next;
  tell(publicState());
}

function load() {
  if (updater) return updater;
  updater = require('electron-updater').autoUpdater;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.logger = null;
  updater.on('error', () => {}); // reported by the calls below
  updater.on('download-progress', (p) => {
    if (state.state === 'downloading') set({ ...state, done: p.transferred, size: p.total });
  });
  return updater;
}

const notes = (value) => (Array.isArray(value) ? value.map((n) => n.note).join('\n') : String(value || '')).slice(0, 5000);

async function check() {
  if (!supported() || ['checking', 'downloading', 'installing'].includes(state.state)) return publicState();
  set({ state: 'checking' });
  try {
    const result = await load().checkForUpdates();
    if (result?.isUpdateAvailable) set({ state: 'available', version: result.updateInfo.version, notes: notes(result.updateInfo.releaseNotes) });
    else set({ state: 'latest' });
  } catch (error) {
    console.error('Update check:', error.message);
    set({ state: 'error', step: 'check' });
  }
  return publicState();
}

async function install() {
  if (state.state !== 'available') return;
  const { version, notes: text } = state;
  const { CancellationToken } = require('electron-updater');
  token = new CancellationToken();
  set({ state: 'downloading', version, notes: text, done: 0, size: 0 });
  try {
    await load().downloadUpdate(token);
    set({ state: 'installing', version, notes: text });
    setTimeout(() => updater.quitAndInstall(true, true), 800); // quietly, then open Homecast again
  } catch (error) {
    if (token.cancelled) { set({ state: 'available', version, notes: text, later: true }); return; }
    console.error('Update download:', error.message);
    set({ state: 'error', step: 'download', version });
  }
}

module.exports = {
  init: (send) => { tell = send; },
  state: publicState,
  check,
  install,
  cancel: () => token?.cancel(),
  page: () => shell.openExternal(PAGE),
};
