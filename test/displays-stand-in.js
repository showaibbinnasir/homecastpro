// TEST STAND-IN: Linux has no Windows driver, so extra X monitors play the virtual displays.
const { desktopCapturer } = require('electron'); const used=new Set(); let ready=false; const log=(...a)=>console.log('DISP',...a);
module.exports={status:()=>({supported:true,ready,own:ready}),setup:async()=>{log('setup');if(process.env.DECLINE&&!global.tried){global.tried=1;return{error:'declined'}}ready=true;return{ok:true}},remove:async()=>{ready=false;return{ok:true}},
attach:async w=>{const all=await desktopCapturer.getSources({types:['screen']});const s=all.slice(1).find(x=>!used.has(x.id));log('attach',JSON.stringify(w),s&&s.id);if(!s)return{error:'full'};used.add(s.id);await new Promise(r=>setTimeout(r,6000));return{key:s.id,sourceId:s.id,width:1920,height:1080}},
detach:k=>{log('detach',k.join());k.forEach(x=>used.delete(x))},detachAll(){},tidy(){},virtualAreas:()=>[]};
