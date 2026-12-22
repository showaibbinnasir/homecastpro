const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright');
const { open, check, finish, sleep, shot, addTone, root } = require('./helpers');
const { standIn } = require('./second-display-app');

// The phone app's real pages, with a stand-in for Android, against the real PC app.
// android.js runs the actual APK in an emulator.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homecast-phone-'));
const [www, files, inbox] = ['www', 'files', 'inbox'].map((d) => path.join(dir, d));
[files, inbox].forEach((d) => fs.mkdirSync(d));
execFileSync('node', [path.join(root, 'phone/build.js'), www]);
const tag = crypto.randomBytes(3).toString('hex');
const make = (name, size) => { fs.writeFileSync(path.join(files, name), crypto.randomBytes(size)); return name; };
const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

(async () => {
  const H = await open('Main PC', { app: standIn() }); const h = H.w;
  const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, 'phone-stand-in'), '--no-sandbox', `--user-data-dir=${path.join(dir, 'data')}`], env: { ...process.env, PHONE_WWW: www, PHONE_FILES: files, PHONE_INBOX: inbox } });
  const p = await app.firstWindow(); p.setDefaultTimeout(20000);
  p.on('pageerror', (e) => check('no script errors on the phone', false, e.message));
  p.on('console', (m) => { if (m.type() === 'error') console.log('  [phone]', m.text().slice(0, 300)); });
  await addTone(h);
  const log = () => p.evaluate(() => window.log);
  const allow = async (words) => { await h.waitForSelector(`#permission[open]:has-text("${words}")`); await h.waitForSelector('#allow:enabled'); };
  const guest = (code) => h.evaluate(code);

  await p.waitForSelector('.device');
  check('the phone finds the PC', (await p.textContent('.device .label')) === 'Main PC');
  check('the PC does not list the phone as a PC', await h.locator('.device').count() === 0);
  await p.screenshot({ path: shot('phone-home.png') });
  await p.click('.device'); await p.fill('#secret', 'wrong-one'); await p.click('#ask-go');
  await p.waitForSelector('#ask-error:not(:empty)'); check('wrong password refused', (await p.textContent('#ask-error')).includes('not right'));
  await p.fill('#secret', 'sunflower'); await p.click('#ask-go');
  await allow('wants to connect');
  check('the PC is asked about files only', await h.locator('#modes').isHidden() && (await h.textContent('#permission-text')).includes('photos'));
  await h.screenshot({ path: shot('phone-ask.png') });
  await h.click('#allow');
  await p.waitForSelector('#send-media:enabled');
  check('connected without seeing the screen', await p.locator('#viewer').isHidden() && await guest(() => captures.size) === 0);
  await p.screenshot({ path: shot('phone-session.png') });

  // media, phone to PC
  const photo = make(`photo ${tag}.jpg`, 3e6 + 7); const video = make(`video ${tag}.mp4`, 80e6 + 1);
  await p.evaluate((n) => { window.choose = n; }, [photo, video]);
  const t0 = Date.now();
  await p.click('#send-media'); await h.waitForSelector('.transfer:has-text("wants to send 2 files")'); await h.click('.transfer button:has-text("Accept")');
  await p.waitForSelector('.transfer:has-text("Sent 2 files")', { timeout: 60000 });
  await p.screenshot({ path: shot('phone-sent.png') });
  const downloads = path.join(await H.app.evaluate(({ app: a }) => a.getPath('downloads')), 'Homecast');
  check('photos and videos reach the PC unchanged', [photo, video].every((f) => hash(path.join(files, f)) === hash(path.join(downloads, f))), `83 MB in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  // PC to phone
  await h.evaluate(() => { sendTo = [...guests.values()][0].files; $('pick-files').value = ''; });
  await h.setInputFiles('#pick-files', path.join(files, photo));
  await p.waitForSelector('.transfer:has-text("wants to send")'); await p.click('.transfer button:has-text("Accept")');
  await p.waitForSelector('.transfer:has-text("Received")');
  check('files from the PC reach the phone', hash(path.join(inbox, photo)) === hash(path.join(files, photo)));
  check('the phone notifies about them', (await log()).notes.some((n) => n.includes('shared')) && (await log()).notes.some((n) => n.includes('Download complete')));
  // from another app's share button, while connected
  const memo = make(`memo ${tag}.txt`, 500);
  await p.evaluate((n) => HomecastNative.shareInto([n]), memo);
  await h.waitForSelector(`.transfer:has-text("wants to send memo ${tag}")`); await h.click('.transfer:has-text("memo") button:has-text("Decline")');
  check('sharing from another app offers it to the PC', true);

  // screens, each its own question
  await p.click('#do-mirror'); await allow('wants to see your screen');
  check('mirror is chosen in the question', await h.isChecked('input[value=mirror]'));
  await h.click('#deny'); await p.waitForSelector('#toast.on:has-text("didn\'t allow that")');
  check('the PC can say no and stay connected', await p.locator('#session').isVisible() && await p.locator('#viewer').isHidden());
  await p.click('#do-mirror'); await allow('see your screen'); await h.click('#allow');
  await p.waitForSelector('#viewer', { state: 'visible' }); await p.waitForSelector('#starting', { state: 'hidden' });
  await sleep(2500); check('the PC\'s screen shows on the phone', await p.evaluate(() => document.getElementById('video').videoWidth > 0), await p.textContent('#stats'));
  check('with sound', await p.evaluate(async () => { for (const s of (await view.pc.getStats()).values()) if (s.type === 'inbound-rtp' && s.kind === 'audio') return s.totalAudioEnergy > 0; return false; }));
  await p.screenshot({ path: shot('phone-viewer.png') });
  await p.evaluate(() => fromNative('back')); await sleep(800);
  check('Back closes the screen, not the connection', await p.locator('#session').isVisible() && !(await log()).full && await guest(() => captures.size) === 0);
  await p.click('#do-extend'); await allow('second display');
  check('second display is chosen in the question', await h.isChecked('input[value=extend]'));
  await h.click('#allow'); await p.waitForSelector('#viewer', { state: 'visible', timeout: 30000 }); await p.waitForSelector('#starting', { state: 'hidden' });
  check('the phone is a second display', await guest(() => [...guests.values()][0].mode) === 'extend');
  await h.click('#guests button:has-text("Files only")'); await p.waitForSelector('#viewer', { state: 'hidden' });
  check('the PC can go back to files only', true);

  // the phone's screen on the PC
  await p.click('#do-show'); await allow('wants to show its screen here'); await h.screenshot({ path: shot('phone-ask-show.png') });
  const popup = H.app.waitForEvent('window'); await h.click('#allow'); const w = await popup;
  await w.waitForFunction(() => document.querySelector('video')?.videoWidth > 0, null, { timeout: 15000 }); await sleep(2500);
  check('the phone\'s screen opens in its own window', (await w.title()) === "Galaxy's screen", await w.evaluate(() => { const v = document.querySelector('video'); return `${v.videoWidth}x${v.videoHeight}`; }));
  await w.screenshot({ path: shot('phone-on-pc.png') }); await h.screenshot({ path: shot('phone-guest.png') });
  await p.screenshot({ path: shot('phone-showing.png') });
  check('with the phone\'s sound', await guest(async () => { for (const s of (await [...guests.values()][0].show.pc.getStats()).values()) if (s.type === 'inbound-rtp' && s.kind === 'audio') return s.totalAudioEnergy > 0; return false; }));
  await w.close(); await p.waitForSelector('#show-title:has-text("Show this phone")');
  check('closing the window stops it on the phone', true);
  const again = H.app.waitForEvent('window'); await p.click('#do-show'); const w2 = await again; await w2.waitForFunction(() => document.querySelector('video')?.videoWidth > 0);
  await p.click('#do-show'); await sleep(1500); check('stopping on the phone closes the window', w2.isClosed());

  // leaving and coming back
  await p.click('#leave'); await sleep(800);
  check('disconnecting clears both sides', await p.locator('#home').isVisible() && await h.locator('#live').isHidden() && (await log()).session === null);
  await p.evaluate((n) => HomecastNative.shareInto([n]), memo); await p.waitForSelector('#pending');
  await p.screenshot({ path: shot('phone-pending.png') });
  await p.click('.device'); await allow('wants to connect'); await h.click('#allow');
  await h.waitForSelector(`.transfer:has-text("wants to send memo ${tag}")`);
  check('remembers the password, and sends what was shared once connected', true);
  await h.click('#stop-sharing'); await p.waitForSelector('#home', { state: 'visible' });
  check('the PC can disconnect the phone', true);
  for (const f of [photo, video]) fs.rmSync(path.join(downloads, f), { force: true });
  await finish(H, { app });
})().catch((e) => { console.log('FAIL', e.message.slice(0, 700)); process.exit(1); });
