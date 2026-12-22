const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { open, check, finish, sleep, shot, root } = require('./helpers');

// An older installed copy (HOMECAST_EXE) must find the new version, ask, and replace itself.
// By default the new version is the one in dist/, served from this machine. With --github it is the real release.
const exe = process.env.HOMECAST_EXE;
const wanted = require('../package.json').version;
const github = process.argv.includes('--github');
const ps = (command) => execFileSync('powershell.exe', ['-NoProfile', '-Command', command]).toString().trim();
const installed = () => { try { return ps(`(Get-Item '${exe}').VersionInfo.ProductVersion`); } catch { return 'missing'; } };
const running = () => { try { return ps('(Get-Process Homecast -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0).Count'); } catch { return '0'; } };

(async () => {
  const before = installed();
  check('starts from an older version', before.startsWith('0.0.1'), before);
  let server;
  if (!github) {
    server = http.createServer((req, res) => {
      const file = path.join(root, 'dist', path.basename(decodeURIComponent(req.url.split('?')[0])));
      if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
      const size = fs.statSync(file).size;
      const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
      const [start, end] = range ? [Number(range[1]), Number(range[2])] : [0, size - 1];
      res.writeHead(range ? 206 : 200, { 'Content-Length': end - start + 1, ...(range && { 'Content-Range': `bytes ${start}-${end}/${size}` }) });
      fs.createReadStream(file, { start, end }).pipe(res);
    }).listen(48123, '127.0.0.1');
    fs.writeFileSync(path.join(path.dirname(exe), 'resources', 'app-update.yml'), 'provider: generic\nurl: http://127.0.0.1:48123\nupdaterCacheDirName: homecast-updater\n');
  }
  const { app, w } = await open('Main PC');
  const offer = w.locator('#update-offer');
  for (let i = 0; i < 20 && !(await offer.isVisible()); i++) { // GitHub can take a few minutes to show a new release
    await sleep(15000);
    if (!(await offer.isVisible())) await w.evaluate(() => { api['update-check'](); });
  }
  check('pop-up appears by itself after opening', await offer.isVisible(), await w.textContent('#update-title'));
  check('it offers the new version', (await w.textContent('#update-title')).includes(wanted));
  console.log('  notes:', await w.locator('#update-notes li').allTextContents());
  await w.screenshot({ path: shot(`win-update-${github ? 'github' : 'local'}.png`) });
  const closed = new Promise((resolve) => { app.process().once('exit', () => resolve(true)); setTimeout(() => resolve(false), 180000); });
  await w.click('#update-now');
  check('Homecast closes to update', await closed);
  for (let i = 0; i < 60 && !(installed().startsWith(wanted) && Number(running()) > 0); i++) await sleep(2000);
  check('the new version is installed', installed().startsWith(wanted), installed());
  check('and Homecast opened again by itself', Number(running()) > 0);
  try { ps('Stop-Process -Name Homecast -Force'); } catch { /* already closed */ }
  server?.close();
  await finish();
})().catch((e) => { console.log('FAIL', e.message.slice(0, 900)); process.exit(1); });
