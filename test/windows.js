const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { open, check, finish, sleep, shot } = require('./helpers');

// Runs the packaged app on real Windows: mirroring, then the real display driver and second displays.
// It installs a driver, so it is meant for a throwaway machine such as a GitHub runner.
const screens = (w) => w.evaluate(() => `${screen.width}x${screen.height}`);
const desktop = () => execFileSync('powershell.exe', ['-NoProfile', '-Command',
  'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens | % { "$($_.DeviceName) $($_.Bounds)" }']).toString().trim().split(/\r?\n/);
const frames = (w) => w.evaluate(async () => {
  for (const s of (await view.pc.getStats()).values()) if (s.type === 'inbound-rtp' && s.kind === 'video') return s.framesDecoded || 0;
  return 0;
});

(async () => {
  console.log('displays at start:', desktop());
  const H = await open('Main PC'); const B = await open('Study laptop'); const C = await open('Old laptop');
  const h = H.w; const b = B.w; const c = C.w;
  await sleep(5000);
  console.log('window screen', await screens(h));
  check('PCs find each other', await h.locator('.device').count() === 2 && await b.locator('.device').count() === 2);
  await h.screenshot({ path: shot('win-home.png') });

  const join = async (w) => {
    if (await w.locator('button.device[title*="Main PC"]').count()) await w.click('button.device[title*="Main PC"]');
    if (await w.locator('#ask-password').isVisible()) { await w.fill('#secret', 'sunflower'); await w.click('#ask-go'); }
    await h.waitForSelector('#permission[open]');
    await h.waitForSelector('#screens img', { state: 'attached' });
  };
  const live = async (w, timeout = 30000) => {
    await w.waitForFunction(() => document.getElementById('video').videoWidth > 0, null, { timeout });
    await sleep(3000);
  };
  const size = (w) => w.evaluate(() => `${document.getElementById('video').videoWidth}x${document.getElementById('video').videoHeight}`);

  await join(b);
  check('screen offered to mirror', await h.locator('#screens label').count() === 1);
  await h.click('#allow');
  await live(b);
  check('mirror shows a picture', await frames(b) > 0, `${await size(b)}, ${await b.textContent('#stats')}, sound: ${await b.textContent('#mute')}`);
  await b.screenshot({ path: shot('win-mirror.png') });
  await h.click('#stop-sharing');
  await sleep(1500);
  check('stop ends the cast', await b.locator('#viewer').isHidden());

  // The app's own driver setup, then two second displays at once.
  const before = desktop().length;
  await join(b);
  await h.check('input[value=extend]', { force: true });
  await h.screenshot({ path: shot('win-permission.png') });
  await h.click('#allow');
  const ended = b.waitForSelector('#viewer', { state: 'visible', timeout: 150000 }).then(() => true, () => false);
  const ok = await ended;
  check('driver set up and second display started', ok, `${await h.textContent('#toast')} | ${JSON.stringify(await h.evaluate(() => api['display-status']()))}`);
  console.log('displays now:', desktop());
  const log = path.join(process.env.ProgramFiles, 'Homecast Display Driver', 'setup.log');
  if (!ok && fs.existsSync(log)) console.log(fs.readFileSync(log, 'utf8'));
  if (ok) {
    await live(b);
    check('Windows has one more display', desktop().length === before + 1);
    check('second display shows a picture', await frames(b) > 0, await size(b));
    await join(c);
    await h.check('input[value=extend]', { force: true });
    await h.click('#allow');
    await live(c, 60000);
    console.log('displays now:', desktop());
    check('two second displays at once', desktop().length === before + 2 && await frames(c) > 0);
    await h.screenshot({ path: shot('win-two.png') });
    await h.click('#guests li:nth-child(2) button:has-text("Mirror")');
    await sleep(6000);
    check('switch to mirror frees its display', desktop().length === before + 1 && await c.textContent('#viewing') === 'Main PC');
    await h.click('#stop-sharing');
    await sleep(4000);
    console.log('displays now:', desktop());
    check('all second displays switched off', desktop().length === before);
    await h.click('#driver');
    await h.click('#driver-remove');
    await h.waitForSelector('#driver', { state: 'hidden', timeout: 90000 }).catch(() => {});
    check('driver removed', await h.locator('#driver').isHidden(), await h.textContent('#toast'));
  }
  await finish(H, B, C);
})().catch((e) => { console.log('FAIL', e.message.slice(0, 900)); process.exit(1); });
