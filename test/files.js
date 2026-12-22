const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { open, check, finish, sleep, shot } = require('./helpers');

// Files sent both ways between two connected copies. Saves into the real Downloads/Homecast folder.
const MB = 1024 * 1024;
const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homecast-files-'));
const tag = crypto.randomBytes(3).toString('hex');
const make = (name, size) => { const file = path.join(dir, name); fs.writeFileSync(file, crypto.randomBytes(size)); return file; };

(async () => {
  const A = await open('Living room PC'); const B = await open('Study laptop');
  const h = A.w; const v = B.w;
  const inbox = path.join(await A.app.evaluate(({ app }) => app.getPath('downloads')), 'Homecast');
  const mine = () => (fs.existsSync(inbox) ? fs.readdirSync(inbox).filter((f) => f.includes(tag)) : []);
  const parts = () => (fs.existsSync(inbox) ? fs.readdirSync(inbox).filter((f) => f.endsWith('.part')) : []);
  // Notes every Windows notification the app shows, and still shows it.
  for (const { app } of [A, B]) {
    await app.evaluate(({ Notification }) => {
      global.shown = [];
      const show = Notification.prototype.show;
      Notification.prototype.show = function record() { global.shown.push(this.title); this.on('failed', (_, error) => global.shown.push(`FAILED ${error}`)); return show.call(this); };
    });
  }
  const canNotify = await A.app.evaluate(({ Notification }) => Notification.isSupported()); // not on a bare Linux machine
  const shown = ({ app }) => app.evaluate(() => global.shown);
  await sleep(3500);
  const join = async () => {
    await v.click('.device');
    if (await v.locator('#ask-password').isVisible()) { await v.fill('#secret', 'sunflower'); await v.click('#ask-go'); }
    await h.waitForSelector('#screens img', { state: 'attached' });
    await h.click('#allow');
    await v.waitForFunction(() => document.getElementById('video').videoWidth > 0);
    await v.waitForSelector('#send-files:enabled', { state: 'attached' });
  };
  const send = async (w, files) => { await w.evaluate(() => { $('pick-files').value = ''; }); await w.setInputFiles('#pick-files', files); }; // as pickFiles does
  const fromViewer = async (files) => { await v.evaluate(() => { sendTo = view.files; }); await send(v, files); };
  const fromHost = async (files) => { await h.evaluate(() => { sendTo = [...guests.values()][0].files; }); await send(h, files); };
  const card = (w, words, timeout = 60000) => w.waitForSelector(`.transfer:has-text("${words}")`, { timeout });
  const clear = async () => { for (const w of [h, v]) await w.evaluate(() => $('transfers').replaceChildren()); };
  await join();

  const small = make(`notes ${tag}.txt`, 1234); const empty = make(`empty ${tag}.dat`, 0); const big = make(`film ${tag}.bin`, 150 * MB + 17);
  await fromViewer([small, empty, big]);
  await card(h, 'wants to send 3 files');
  await h.screenshot({ path: shot('files-offer.png') });
  if (canNotify) check('notified that files were shared', (await shown(A)).includes('Study laptop shared 3 files with you'), JSON.stringify(await shown(A)));
  check('nothing is saved before Accept', mine().length === 0);
  const start = Date.now();
  await h.click('.transfer button:has-text("Accept")');
  await sleep(700);
  await v.mouse.move(300, 300);
  await v.screenshot({ path: shot('files-sending.png') });
  await card(h, 'Received 3 files'); await card(v, 'Sent 3 files');
  await sleep(300);
  if (canNotify) check('notified when the download completes', (await shown(A)).includes('Download complete: 3 files') && !(await shown(A)).some((t) => t.startsWith('FAILED')), JSON.stringify(await shown(A)));
  if (canNotify) check('sender is notified too', (await shown(B)).includes('Sent 3 files'));
  const seconds = (Date.now() - start) / 1000;
  check('contents arrive unchanged', [small, empty, big].every((f) => hash(f) === hash(path.join(inbox, path.basename(f)))), `150 MB in ${seconds.toFixed(1)} s`);
  await v.mouse.move(310, 310); await sleep(1200);
  console.log('  picture afterwards:', await v.textContent('#stats'));
  await h.screenshot({ path: shot('files-received.png') });
  if (process.platform === 'win32') check('Windows knows it came from another PC', fs.readFileSync(`${path.join(inbox, path.basename(small))}:Zone.Identifier`, 'utf8').includes('ZoneId=3'));

  await clear();
  await fromViewer([small]); await card(h, 'wants to send'); await h.check('.transfer input[type=checkbox]'); await h.click('.transfer button:has-text("Accept")');
  await card(h, 'Received');
  check('a file with the same name is kept, not replaced', mine().includes(`notes ${tag} (1).txt`));
  await clear();
  await fromViewer([small]); await card(h, 'Received', 10000);
  check('"accept the rest" skips the question', true);

  await clear();
  await fromHost([small]); await card(v, 'wants to send'); await v.click('.transfer button:has-text("Decline")'); await card(h, 'declined');
  check('host to viewer, declined', true);
  await clear();
  const other = make(`other ${tag}.bin`, 40 * MB);
  await fromHost([other]); await card(v, 'wants to send'); await v.click('.transfer button:has-text("Accept")');
  await fromViewer([big]);
  await card(v, 'Received'); await card(h, 'Received');
  check('both directions at once', hash(other) === hash(path.join(inbox, `other ${tag}.bin`)) && hash(big) === hash(path.join(inbox, `film ${tag} (1).bin`)));

  await clear();
  const count = mine().length;
  const huge = make(`huge ${tag}.bin`, 400 * MB);
  await fromViewer([huge]); await card(h, 'Receiving'); await sleep(600);
  await h.click('.transfer button:has-text("Cancel")'); await card(v, 'cancelled'); await sleep(800);
  check('receiver cancels, nothing left behind', mine().length === count && parts().length === 0);
  await fromViewer([small]); await card(h, 'Received', 10000);
  check('sending works after a cancel', true);
  await clear();
  await fromViewer([huge]); await card(h, 'Receiving'); await sleep(600);
  await v.click('.transfer button:has-text("Cancel")'); await card(h, 'not received'); await sleep(800);
  check('sender cancels, nothing left behind', parts().length === 0);
  await clear();
  await fromViewer([huge]); await card(h, 'Receiving'); await sleep(600);
  await h.click('#stop-sharing'); await card(h, 'not received'); await card(v, 'not sent'); await sleep(800);
  check('disconnecting stops it, nothing left behind', parts().length === 0);

  await clear(); await join();
  const bad = await h.evaluate(async () => {
    const names = [];
    for (const name of ['..\\..\\evil.txt', '../../evil.txt', 'C:\\Windows\\x.txt', 'CON', 'a:b.txt', '...', 'photo\u202Egpj.exe', 'x'.repeat(400) + '.txt']) {
      const id = await api['file-begin'](name, 0);
      names.push(await api['file-finish'](id));
    }
    return names;
  });
  bad.forEach((n) => fs.rmSync(path.join(inbox, n), { force: true }));
  check('unsafe names are cleaned', bad.every((n) => !/[\\/:\u202e]/.test(n) && n.length <= 160 && !/^(con|\.+)$/i.test(n)), JSON.stringify(bad.map((n) => n.slice(0, 30))));
  const over = await h.evaluate(async () => { const id = await api['file-begin']('over.bin', 3); try { await api['file-write'](id, new Uint8Array(4)); return false; } catch { return true; } finally { await api['file-abandon'](id); } });
  check('more data than announced is refused', over);
  mine().forEach((f) => fs.rmSync(path.join(inbox, f)));
  fs.rmSync(dir, { recursive: true });
  await finish(A, B);
})().catch((e) => { console.log('FAIL', e.message.slice(0, 600)); process.exit(1); });
