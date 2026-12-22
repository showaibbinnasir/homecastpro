const fs = require('fs');
const os = require('os');
const path = require('path');
const { open, check, finish, sleep, shot, addTone, root } = require('./helpers');

// One main PC with two devices as second displays. Linux has no Windows display driver, so spare
// X monitors play the virtual displays (npm run test:linux creates them). windows.js uses the real driver.
function standIn() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homecast-app-'));
  for (const f of ['src', 'package.json']) fs.cpSync(path.join(root, f), path.join(dir, f), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'));
  fs.copyFileSync(path.join(__dirname, 'displays-stand-in.js'), path.join(dir, 'src', 'displays.js'));
  const main = path.join(dir, 'src', 'main.js');
  const code = fs.readFileSync(main, 'utf8');
  const patched = code.replace(/const real = sources\.filter\(\(s\) => \{.*?\n    \}\);/s, 'const real = sources.slice(0, 1);');
  if (patched === code) throw new Error('The stand-in no longer matches main.js');
  fs.writeFileSync(main, patched);
  return dir;
}
const color=w=>w.evaluate(()=>{const v=document.getElementById('video'),c=document.createElement('canvas');c.width=c.height=1;const g=c.getContext('2d');g.drawImage(v,0,0,60,60,0,0,1,1);return [...g.getImageData(0,0,1,1).data].slice(0,3).map(x=>Math.round(x/85)).join('')});
(async () => {
 const H = await open('Main PC', { app: standIn(), env: { DECLINE: '1' } }), B = await open('Study laptop'), C = await open('Old laptop');const h=H.w,b=B.w,c=C.w;await sleep(4000);
 await addTone(h);
 const join=async(w)=>{await w.click('button.device[title*="Main PC"]');if(await w.locator('#ask-password').isVisible()){await w.fill('#secret','sunflower');await w.click('#ask-go')}await h.waitForSelector('#permission[open]');await h.waitForSelector('#screens img')};
 const energy=w=>w.evaluate(async()=>{for(const s of (await view.pc.getStats()).values())if(s.type==='inbound-rtp'&&s.kind==='audio')return s.totalAudioEnergy});
 const live=async w=>{await w.waitForSelector('#viewer',{state:'visible'});await w.waitForFunction(()=>document.getElementById('video').videoWidth>0);await sleep(4000)};
 await join(b);
 await h.screenshot({path:shot('m1.png')});await h.check('input[value=extend]',{force:true});check('second display starts silent',!(await h.isChecked('#permission-sound')));await h.screenshot({path:shot('m2.png')});
 await h.click('#allow');await b.waitForSelector('#waiting',{state:'hidden'});check('declined setup ends cleanly, no mirror',await b.locator('#viewer').isHidden(),(await h.textContent('#toast'))+' | '+(await b.textContent('#toast')));
 await sleep(500);await join(b);await h.check('input[value=extend]',{force:true});await h.click('#allow');await sleep(1200);console.log('  waiting text:',await b.textContent('#waiting-text'));
 await live(b);console.log('  b',await color(b),await b.textContent('#viewing'),await b.textContent('#stats'));
 await join(c);await h.check('input[value=extend]',{force:true});await h.click('#allow');await live(c);
 const cb=await color(b),cc=await color(c);check('each device has its own display',cb!==cc,cb+' vs '+cc);
 await h.screenshot({path:shot('m3.png')});
 check('second display silent',(await energy(b))<1e-3,await energy(b));
 await h.click('#guests li:nth-child(1) .small:has-text("Sound off")');await sleep(1500);const eb=await energy(b),ec=await energy(c);check('sound per device',eb>0.05&&ec<1e-3,eb+' '+ec);
 await h.click('#guests li:nth-child(2) button:has-text("Mirror")');await sleep(4000);const cm=await color(c);check('switch to mirror mid-cast',cm!==cc&&(await c.textContent('#viewing'))==='Main PC',cc+' -> '+cm);
 await h.click('#guests li:nth-child(2) button:has-text("Second display")');await sleep(10000);const cx=await color(c);check('switch back to second display',cx===cc&&(await c.textContent('#viewing')).startsWith('Second'),cx);
 console.log('  stats b:',await b.textContent('#stats'),' c:',await c.textContent('#stats'));
 await b.screenshot({path:shot('m4.png')});
 await h.click('#guests li:nth-child(1) button:has-text("Disconnect")');await sleep(1000);check('one leaves, other stays',await b.locator('#viewer').isHidden()&&await c.locator('#viewer').isVisible());
 // leaves while its display is being prepared
 await join(b);await h.check('input[value=extend]',{force:true});await h.click('#allow');await sleep(1500);await b.click('#waiting-cancel');await sleep(7500);check('leaving during setup is cleaned up',await h.locator('#guests li').count()===1);
 await h.click('#stop-sharing');await sleep(1500);check('stop all',await c.locator('#viewer').isHidden()&&await h.locator('#live').isHidden()&&await h.evaluate(()=>captures.size)===0);
 await h.click('#driver');await h.screenshot({path:shot('m5.png')});await h.click('#driver-remove');await sleep(500);check('driver removal',await h.locator('#driver').isHidden(),await h.textContent('#toast'));
 await finish(H, B, C);
})().catch((e) => { console.log('FAIL', e.message.slice(0, 600)); process.exit(1); });
