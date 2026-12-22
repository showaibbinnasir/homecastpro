const { open, check, finish, sleep, shot, addTone } = require('./helpers');

// Two copies of the app: "Living room PC" hosts, "Study laptop" watches.
(async () => {
 const A = await open('Living room PC'), B = await open('Study laptop');await sleep(3500);
 const h=A.w,v=B.w;
 check('host sees viewer',await h.locator('.device .label').allTextContents().then(x=>x.join()==='Study laptop'));
 check('viewer sees host',await v.locator('.device .label').allTextContents().then(x=>x.join()==='Living room PC'));
 await v.screenshot({path:shot('1home.png')});
 const conn=async p=>{await v.click('.device');await v.fill('#secret',p);if(p==='x1')await v.screenshot({path:shot('2pass.png')});await v.click('#ask-go')};
 await conn('x1');await v.waitForSelector('#ask-error:not(:empty)');check('wrong password refused',true,await v.textContent('#ask-error'));
 check('no prompt on host',!(await h.locator('#permission').isVisible()));
 await v.fill('#secret','sunflower');await v.uncheck('#remember');await v.click('#ask-go');
 await h.waitForSelector('#allow:enabled');await v.screenshot({path:shot('3wait.png')});await h.screenshot({path:shot('4perm.png')});
 check('viewer sees nothing before Allow',await v.locator('#viewer').isHidden());
 await h.click('#deny');await sleep(700);check('deny',await v.locator('#waiting').isHidden(),await v.textContent('#toast'));
 await addTone(h);
 await conn('sunflower');await h.waitForSelector('#allow:enabled');await h.click('#allow');
 await v.waitForFunction(()=>document.getElementById('video').videoWidth>0,null,{timeout:15000}).catch(()=>{});
 await v.waitForSelector('#starting',{state:'hidden',timeout:15000}).catch(()=>check('picture starts',false));
 for(let i=0;i<5;i++){await sleep(2500);await v.mouse.move(300+i,300);console.log('  stats',await v.textContent('#stats'))}
 await v.screenshot({path:shot('5view.png')});await h.screenshot({path:shot('6host.png')});
 const info=()=>v.evaluate(async()=>{const o={};const all=[...(await view.pc.getStats()).values()];for(const s of all)if(s.type==='inbound-rtp'){const c=all.find(y=>y.id===s.codecId);o[s.kind]={codec:c.mimeType,fmtp:c.sdpFmtpLine,energy:s.totalAudioEnergy,dropped:s.framesDropped,dec:s.decoderImplementation}};return o});
 let i=await info();console.log('  ',JSON.stringify(i));
 check('sound arrives',i.audio.energy>0);
 await v.click('#mute');check('viewer mute',await v.evaluate(()=>document.getElementById('audio').muted));
 await h.evaluate(()=>document.getElementById('sound').click());await sleep(700);const e1=(await info()).audio.energy;await sleep(1000);const e2=(await info()).audio.energy;check('host sound switch silences',e2-e1<1e-4,e2-e1);
 console.log('  enc',await h.evaluate(async()=>{for(const g of guests.values())for(const s of (await g.pc.getStats()).values())if(s.type==='outbound-rtp'&&s.kind==='video')return JSON.stringify({enc:s.encoderImplementation,fps:s.framesPerSecond,lim:s.qualityLimitationReason,encMs:s.totalEncodeTime/s.framesEncoded*1000,h:s.frameHeight})}));
 await v.selectOption('#quality','light');await sleep(4000);console.log('  light',await v.textContent('#stats'));check('720p option',(await v.textContent('#stats')).includes('×720'));
 await h.click('#stop-sharing');await sleep(700);check('host stop',await v.locator('#viewer').isHidden(),await v.textContent('#toast'));
 // remembered password + quit
 await v.click('.device');await v.fill('#secret','sunflower');await v.check('#remember');await v.click('#ask-go');await h.waitForSelector('#allow:enabled');await h.click('#deny');await sleep(500);
 await v.click('.device');await h.waitForSelector('#allow:enabled',{timeout:5000});check('remembered password',true);await h.click('#allow');await v.waitForSelector('#viewer',{state:'visible'});await sleep(1500);
 await v.mouse.move(400,400);await v.click('#leave');await sleep(700);check('viewer disconnect frees host',await h.locator('#live').isHidden());
 // by address
 await v.click('#by-address');await v.fill('#address','127.0.0.1');await v.fill('#secret','sunflower');await v.click('#ask-go');await h.waitForSelector('#allow:enabled',{timeout:5000}).then(()=>check('by address',true),()=>check('by address',false));await v.click('#waiting-cancel');await sleep(700);check('cancel withdraws request',await h.locator('#permission').isHidden());
 // lockout
 for(let k=0;k<6;k++){await v.click('.device').catch(()=>{});const r=await v.evaluate(()=>api.connect({id:devices[0].id,address:'127.0.0.1',password:'bad'}));if(k===5)check('lockout',r.error==='locked',r.error);await v.evaluate(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close()})}
 await h.evaluate(()=>document.getElementById('available').click());await sleep(800);check('hidden host disappears',await v.locator('.device').count()===0);
 await v.screenshot({path:shot('7empty.png')});
 await finish(A, B);
})().catch((e) => { console.log('FAIL', e.message); process.exit(1); });
