const { open, check, finish, sleep, shot } = require('./helpers');

// How the update pop-up behaves. The states come from the test here; update.js does the real thing on Windows.
(async () => {
  const A = await open('Living room PC'); const B = await open('Study laptop');
  const w = A.w; await sleep(3500);
  const say = (state) => A.app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].webContents.send('update', { current: '1.3.0', supported: true, ...s }), state);
  const fresh = { state: 'available', version: '9.9.9', notes: '- First **new** thing\n- Second thing <img src=x onerror=alert(1)>\n\nNot a list line' };
  const offer = w.locator('#update-offer');
  await say({ state: 'latest' }); check('quiet when up to date', !(await offer.isVisible()));
  await w.click('#updates-open'); await w.screenshot({ path: shot('updates-section.png') });
  check('Updates section shows the version', (await w.textContent('#updates')).includes('You have Homecast 1.3.0'));
  await w.click('#updates-close');
  await say(fresh); await offer.waitFor(); await w.screenshot({ path: shot('update-offer.png') });
  check('pop-up offers the update with its notes', (await w.locator('#update-notes li').allTextContents())[0] === 'First new thing' && await w.locator('#update-notes li').count() === 2);
  check('notes are shown as text only', await w.locator('#update-notes img').count() === 0);
  await say({ ...fresh, state: 'downloading', done: 42e6, size: 103e6 }); await w.screenshot({ path: shot('update-downloading.png') });
  check('progress shown', (await w.textContent('#update-text')) === '42 MB of 103 MB');
  await say(fresh); await w.click('#update-later');
  await say(fresh); check('Later is respected', !(await offer.isVisible()));
  check('button still says there is an update', (await w.textContent('#updates-open')) === 'Update available');
  await w.click('#updates-open'); check('and opens it again', await offer.isVisible()); await w.click('#update-later');

  await B.w.click('.device'); await B.w.fill('#secret', 'sunflower'); await B.w.click('#ask-go');
  await w.waitForSelector('#screens img'); await w.click('#allow'); await B.w.waitForSelector('#viewer', { state: 'visible' });
  await say({ ...fresh, version: '9.9.10' }); await sleep(300);
  check('never interrupts a cast', !(await offer.isVisible()));
  await w.click('#stop-sharing'); await offer.waitFor({ timeout: 5000 }).catch(() => {});
  check('offered once the cast ends', await offer.isVisible());
  await finish(A, B);
})().catch((e) => { console.log('FAIL', e.message.slice(0, 600)); process.exit(1); });
