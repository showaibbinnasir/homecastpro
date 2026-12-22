const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { _android } = require('playwright');
const { open, check, finish, sleep, shot, addTone, root } = require('./helpers');
const { standIn } = require('./second-display-app');

// The real APK in an Android emulator, connected to the real PC app on this machine (10.0.2.2 from the emulator).
const APK = path.join(root, 'android/app/build/outputs/apk/debug/app-debug.apk');
const PKG = 'app.homecast.phone';
const adb = (...args) => execFileSync('adb', args, { maxBuffer: 1e9 }).toString().trim();
const sh = (command) => adb('shell', command);
const tag = crypto.randomBytes(3).toString('hex');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homecast-android-'));
const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
const make = (name, bytes) => { const f = path.join(dir, name); fs.writeFileSync(f, bytes); return f; };

const seen = {};
(async () => {
  adb('install', '-r', '-g', APK);
  sh('settings put system screen_off_timeout 1800000');
  sh('settings put secure immersive_mode_confirmations confirmed'); // Android's one-time full-screen tip
  const H = await open('Main PC', { app: standIn() }); const h = H.w;
  await addTone(h);
  const [device] = await _android.devices(); device.setDefaultTimeout(30000);
  console.log('  Android', device.model(), sh('getprop ro.build.version.sdk'), 'WebView', sh('dumpsys webviewupdate | grep "Current WebView"'));
  sh(`am start -W -n ${PKG}/.MainActivity`);
  const p = await (await device.webView({ pkg: PKG })).page(); p.setDefaultTimeout(30000);
  p.on('pageerror', (e) => check('no script errors on the phone', false, e.message));
  p.on('console', (m) => { if (m.type() === 'error') console.log('  [phone]', m.text().slice(0, 300)); });
  seen.phone = p; seen.pc = h;
  const picture = async (name) => { fs.writeFileSync(shot(name), await device.screenshot()); };
  const allow = async (words) => { await h.waitForSelector(`#permission[open]:has-text("${words}")`); await h.waitForSelector('#allow:enabled'); await h.click('#allow'); };
  await p.waitForSelector('#empty'); await sleep(1500); await picture('android-home.png');

  await p.click('#by-address'); await p.fill('#address', '10.0.2.2'); await p.fill('#secret', 'wrong-one'); await p.click('#ask-go');
  await p.waitForSelector('#ask-error:not(:empty)'); check('wrong password refused', (await p.textContent('#ask-error')).includes('not right'));
  await p.fill('#secret', 'sunflower'); await p.click('#ask-go');
  await allow('wants to connect'); await p.waitForSelector('#send-media:enabled');
  check('the APK connects to the PC', true); await sleep(800); await picture('android-session.png');
  check('it keeps running in the background with a notification', sh(`dumpsys activity services ${PKG}`).includes('isForeground=true'));

  // the Share button of another app, with a real photo from the gallery
  const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
  const photo = make(`photo${tag}.jpg`, Buffer.concat([jpeg, crypto.randomBytes(6e6)]));
  adb('push', photo, `/sdcard/Pictures/photo${tag}.jpg`);
  sh(`content call --uri content://media --method scan_volume --arg external_primary`); await sleep(2500);
  const id = /_id=(\d+)/.exec(sh(`content query --uri content://media/external/images/media --projection _id:_display_name | grep photo${tag}`))[1];
  // A real Share button passes on the right to read the file. From the command line, only the address given with -d does.
  sh(`am start -a android.intent.action.SEND -t image/jpeg -d content://media/external/images/media/${id} --eu android.intent.extra.STREAM content://media/external/images/media/${id} --grant-read-uri-permission -n ${PKG}/.MainActivity`);
  await h.waitForSelector(`.transfer:has-text("wants to send photo${tag}.jpg")`); await h.click('.transfer button:has-text("Accept")');
  await p.waitForSelector('.transfer:has-text("Sent")');
  const downloads = path.join(await H.app.evaluate(({ app }) => app.getPath('downloads')), 'Homecast');
  check('Share from the gallery reaches the PC unchanged', hash(fs.readFileSync(path.join(downloads, `photo${tag}.jpg`))) === hash(fs.readFileSync(photo)));

  // the app's own photo picker
  await p.click('#send-media'); await sleep(4000); await picture('android-picker.png');
  const nodes = () => [...sh('uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml').matchAll(/<node [^>]*>/g)].map(([n]) => {
    const get = (k) => new RegExp(` ${k}="([^"]*)"`).exec(n)?.[1] || '';
    const [x1, y1, x2, y2] = get('bounds').match(/\d+/g).map(Number);
    return { label: `${get('text')} ${get('content-desc')}`.trim(), id: get('resource-id'), x: (x1 + x2) >> 1, y: (y1 + y2) >> 1 };
  });
  const tap = async (what) => {
    for (let i = 0; i < 8; i++) {
      const hit = nodes().find((n) => what.test(n.label));
      if (hit) { sh(`input tap ${hit.x} ${hit.y}`); return true; }
      await sleep(1000);
    }
    console.log('  not found:', String(what), JSON.stringify(nodes().filter((n) => n.label || /thumb|icon/.test(n.id)).slice(0, 30)));
    return false;
  };
  const picked = await tap(/^(Photo|Image|Media|Video).*(taken|\d{4})/i) && (await sleep(1000), await tap(/^(Add|Done)\b/i));
  if (picked) { await h.waitForSelector('.transfer:has-text("wants to send"):has(button:has-text("Accept"))'); await h.click('.transfer button:has-text("Decline")'); }
  check('the photo picker opens and sends', picked);
  if (!picked) sh('input keyevent BACK');

  // PC to phone: a photo to the gallery, a big file to Downloads
  const big = make(`big${tag}.bin`, crypto.randomBytes(60e6 + 3)); const pic = make(`from-pc${tag}.jpg`, fs.readFileSync(photo));
  await h.evaluate(() => { sendTo = [...guests.values()][0].files; $('pick-files').value = ''; });
  const t0 = Date.now(); await h.setInputFiles('#pick-files', [pic, big]);
  await p.click('.transfer button:has-text("Accept")'); await p.waitForSelector('.transfer:has-text("Received 2 files")', { timeout: 120000 });
  const pull = (from) => { const to = path.join(dir, 'pulled'); adb('pull', from, to); const x = hash(fs.readFileSync(to)); fs.rmSync(to); return x; };
  check('files from the PC arrive unchanged, photos in the gallery', pull(`/sdcard/Pictures/Homecast/from-pc${tag}.jpg`) === hash(fs.readFileSync(pic)) && pull(`/sdcard/Download/Homecast/big${tag}.bin`) === hash(fs.readFileSync(big)), `66 MB in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check('Android shows notifications for them', /shared 2 files/.test(sh('dumpsys notification --noredact')) && /Download complete/.test(sh('dumpsys notification --noredact')));

  // the PC's screen on the phone
  for (const [button, words, label] of [['#do-mirror', 'wants to see your screen', 'mirror'], ['#do-extend', 'second display', 'second display']]) {
    await p.click(button); await allow(words);
    await p.waitForSelector('#viewer', { state: 'visible' }); await p.waitForSelector('#starting', { state: 'hidden', timeout: 45000 });
    await sleep(3000); await picture(`android-${button.slice(4)}.png`);
    check(`${label} plays on the phone`, await p.evaluate(() => document.getElementById('video').videoWidth > 0), await p.textContent('#stats'));
    check('  sideways and full screen', await p.evaluate(() => innerWidth > innerHeight));
    sh('input keyevent BACK'); await p.waitForSelector('#viewer', { state: 'hidden' }); await sleep(1500);
  }
  check('Android\'s Back button closes the screen only', await p.isVisible('#session'));

  // the phone's screen, with sound, on the PC
  await p.evaluate(() => { window.tone = new AudioContext(); const o = tone.createOscillator(); o.connect(tone.destination); o.start(); });
  const popup = H.app.waitForEvent('window', { timeout: 60000 }).catch(() => null);
  await p.click('#do-show'); await allow('wants to show its screen here');
  await sleep(2500); await picture('android-consent.png');
  await device.tap({ text: /^(Start now|Start|Share screen|Start recording)$/ }).catch((e) => console.log('  consent:', e.message.slice(0, 200)));
  const w = await popup; check('the phone\'s screen opens on the PC', !!w);
  if (w) {
    await w.waitForFunction(() => document.querySelector('video')?.videoWidth > 0, null, { timeout: 30000 });
    await sleep(4000); await w.screenshot({ path: shot('android-on-pc.png') });
    const stats = () => h.evaluate(async () => { const o = {}; for (const s of (await [...guests.values()][0].show.pc.getStats()).values()) if (s.type === 'inbound-rtp') o[s.kind] = { frames: s.framesDecoded, w: s.frameWidth, h: s.frameHeight, fps: s.framesPerSecond, energy: s.totalAudioEnergy }; return o; });
    const a = await stats(); check('with a moving picture', a.video.frames > 5 && a.video.h > a.video.w, JSON.stringify(a.video));
    check('and the sound the phone is playing', (a.audio?.energy || 0) > 0.001, JSON.stringify(a.audio));
    sh('settings put system accelerometer_rotation 0'); sh('settings put system user_rotation 1'); await sleep(4000);
    const b = await stats(); check('it follows when the phone is turned', b.video.w > b.video.h, JSON.stringify(b.video));
    sh('settings put system user_rotation 0'); await sleep(1500);
    sh('input keyevent HOME'); await sleep(3000);
    const c = await stats(); check('it carries on when another app is opened', c.video.frames > b.video.frames);
    check('and Android shows that it is happening', /Showing this phone on Main PC/.test(sh('dumpsys notification --noredact')));
    sh(`am start -n ${PKG}/.MainActivity`); await sleep(1500);
    await p.click('#do-show'); await sleep(2000); check('stopping on the phone closes the window', w.isClosed());
  }

  await p.click('#leave'); await p.waitForSelector('#home'); await sleep(1500);
  check('disconnecting ends the background service', !sh(`dumpsys activity services ${PKG}`).includes('isForeground=true'));

  // updating: a newer version is offered, downloaded, checked and handed to Android
  const apk = fs.readFileSync(APK);
  http.createServer((req, res) => {
    if (req.url.endsWith('android.json')) res.end(JSON.stringify({ version: '9.9.9', file: 'Homecast-9.9.9.apk', size: apk.length, sha256: hash(apk), notes: '- A newer version' }));
    else if (req.url === '/Homecast-9.9.9.apk' || req.url.endsWith('/v9.9.9/Homecast-9.9.9.apk')) res.end(apk);
    else res.writeHead(404).end();
  }).listen(48124);
  await p.click('#updates-open'); await p.click('#updates-check'); await p.waitForSelector('#updates-status:has-text("9.9.9")').catch(() => {});
  if (!(await p.isVisible('#update-offer'))) await p.click('#updates-check');
  await p.waitForSelector('#update-offer', { state: 'visible' }); await picture('android-update.png'); check('an update is offered', (await p.textContent('#update-title')).includes('9.9.9'));
  sh(`appops set ${PKG} REQUEST_INSTALL_PACKAGES allow`);
  await p.click('#update-now'); let asked = false;
  for (let i = 0; i < 30 && !asked; i++) { await sleep(1000); asked = /packageinstaller/i.test(sh('dumpsys activity activities | grep -E "ResumedActivity"')); }
  await picture('android-install.png'); check('and Android asks to install it', asked);
  await device.close(); await finish(H);
})().catch(async (e) => {
  console.log('FAIL', e.message.slice(0, 900));
  for (const [name, w] of Object.entries(seen)) console.log(`  ${name} shows:`, await w.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 700)).catch((x) => x.message.slice(0, 200)));
  try { console.log('  on screen:', sh('dumpsys activity activities | grep -E "ResumedActivity"')); } catch { /* no emulator */ }
  try { fs.writeFileSync(shot('android-failed.png'), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1e9 })); console.log(adb('logcat', '-d', '-t', '4000').split('\n').filter((l) => /AndroidRuntime|Homecast|FATAL|chromium.*ERROR|org\.webrtc.*(E |rror)/.test(l)).slice(-60).join('\n')); } catch { /* no emulator */ }
  process.exit(1);
});
