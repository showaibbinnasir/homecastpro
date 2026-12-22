const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright');

const root = path.join(__dirname, '..');
const output = path.join(__dirname, 'output');
fs.mkdirSync(output, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failed = 0;

function check(label, ok, detail = '') {
  console.log(ok ? 'PASS' : 'FAIL', label, detail);
  if (!ok) failed++;
}

// Starts a copy of the app with its own settings. HOMECAST_EXE tests a packaged build.
async function open(name, { app: folder = root, env = {} } = {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'homecast-'));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name, password: 'p:sunflower' }));
  const exe = process.env.HOMECAST_EXE;
  const args = [...(exe ? [] : [folder]), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), `--user-data-dir=${data}`];
  const app = await _electron.launch({ executablePath: exe || require('electron'), args, env: { ...process.env, ...env } });
  const w = await app.firstWindow();
  w.setDefaultTimeout(20000);
  w.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(`  [${name}]`, m.text().slice(0, 300)); });
  w.on('pageerror', (e) => check(`no script errors in ${name}`, false, e.message));
  return { app, w };
}

// Stands in for Windows system sound, which the Linux test machine lacks.
const addTone = (w) => w.evaluate(() => {
  const original = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getDisplayMedia = async (options) => {
    const stream = await original({ video: options.video });
    const context = new AudioContext();
    const tone = context.createOscillator();
    const out = context.createMediaStreamDestination();
    tone.connect(out);
    tone.start();
    stream.addTrack(out.stream.getAudioTracks()[0]);
    return stream;
  };
});

async function finish(...copies) {
  for (const { app } of copies) await app.close();
  console.log(failed ? `${failed} failed` : 'All passed');
  process.exit(failed ? 1 : 0);
}

module.exports = { open, check, finish, sleep, addTone, root, shot: (name) => path.join(output, name) };
