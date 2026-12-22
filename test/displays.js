// Simulated Windows display system: real buffers, real offsets, checks what the app asks for.
const M=require('module'),o=M._load,real=require('koffi');Object.defineProperty(process,'platform',{value:'win32'});
const LU=[1,0],mon={},active=[];// active:{t,s,x,y,w,h}
mon[10]='\\\\?\\DISPLAY#DEL40F4#1';for(const i of [20,21,22,23])mon[i]='\\\\?\\DISPLAY#MTT1337#'+i;const ad=t=>t<20?7:9;
active.push({t:10,s:0,x:0,y:0,w:2560,h:1440});let calls=0;
const path=(a,s,t,on,mi)=>{const b=Buffer.alloc(72);b.writeUInt32LE(a,0);b.writeUInt32LE(s,8);b.writeUInt32LE(mi[0],12);b.writeUInt32LE(a,20);b.writeUInt32LE(t,28);b.writeUInt32LE(mi[1],32);b.writeInt32LE(1,60);b.writeUInt32LE(on?1:0,68);return b};
const snap=k=>{const P=[],Mo=[];for(const a of active){const m=Buffer.alloc(64);m.writeUInt32LE(1,0);m.writeUInt32LE(a.w,16);m.writeUInt32LE(a.h,20);m.writeInt32LE(a.x,28);m.writeInt32LE(a.y,32);const tm=Buffer.alloc(64);tm.writeUInt32LE(2,0);Mo.push(tm,m);P.push(path(ad(a.t),a.s,a.t,1,[Mo.length-1,Mo.length-2]))}
 if(k===1)for(const t of Object.keys(mon).map(Number))for(let s=0;s<4;s++)if(!active.some(a=>a.t===t&&a.s===s))P.push(path(ad(t),s,t,0,[0xffffffff,0xffffffff]));return{P,Mo}};
const F={GetDisplayConfigBufferSizes:(k,p,m)=>{const s=snap(k);p.writeUInt32LE(s.P.length);m.writeUInt32LE(s.Mo.length);return 0},
QueryDisplayConfig:(k,np,p,nm,m)=>{const s=snap(k);Buffer.concat(s.P).copy(p);if(s.Mo.length)Buffer.concat(s.Mo).copy(m);np.writeUInt32LE(s.P.length);nm.writeUInt32LE(s.Mo.length);return 0},
SetDisplayConfig:(n,p,nm,m,f)=>{calls++;if(f!==0x6a0)return 87;const out=[];for(let i=0;i<n;i++){const b=p.subarray(i*72,i*72+72);if(!(b.readUInt32LE(68)&1))return 87;const t=b.readUInt32LE(28),s=b.readUInt32LE(8),mi=b.readUInt32LE(12),ti=b.readUInt32LE(32);if(out.some(q=>q.s===s&&ad(q.t)===ad(t)||q.t===t))return 87;
 if(mi===0xffffffff)out.push({t,s,x:Math.max(0,...out.map(q=>q.x+q.w)),y:0,w:1920,h:1080});else{if(mi>=nm||ti>=nm)return 87;const q=m.subarray(mi*64,mi*64+64);if(q.readUInt32LE(0)!==1||m.readUInt32LE(ti*64)!==2)return 87;out.push({t,s,w:q.readUInt32LE(16),h:q.readUInt32LE(20),x:q.readInt32LE(28),y:q.readInt32LE(32)})}}
 if(!out.some(q=>q.x===0&&q.y===0))return 87;active.splice(0,9,...out);return 0},
DisplayConfigGetDeviceInfo:b=>{const ty=b.readUInt32LE(0),id=b.readUInt32LE(16);if(ty===2&&b.readUInt32LE(4)===420){b.write(mon[id]+'\0',164,'utf16le');return 0}if(ty===1&&b.readUInt32LE(4)===84){b.write(`\\\\.\\DISPLAY${b.readUInt32LE(8)*10+id}\0`,20,'utf16le');return 0}return 87},
EnumDisplaySettingsW:(d,i,m)=>{const S=[[1920,1080,60],[1366,768,60],[2560,1600,60],[2560,1600,30],[1920,1200,60]][i];if(!S)return 0;m.writeUInt32LE(S[0],172);m.writeUInt32LE(S[1],176);m.writeUInt32LE(S[2],184);return 1},
ChangeDisplaySettingsExW:(d,m)=>{const n=d.toString('utf16le').split('\0')[0],a=active.find(q=>`\\\\.\\DISPLAY${ad(q.t)*10+q.s}`===n);if(!a||m.readUInt32LE(72)!==0x580000)return -1;a.w=m.readUInt32LE(172);a.h=m.readUInt32LE(176);return 0},RegGetValueW:()=>0};
const koffi={load:()=>({func:sig=>{real.proto(sig);const n=sig.match(/(\w+)\(/)[1];if(!F[n])throw Error(n);return F[n]}})};
const electron={app:{},screen:{getAllDisplays:()=>active.map(a=>({id:a.t,bounds:{x:a.x,y:a.y,width:a.w,height:a.h}})),dipToScreenRect:(_,b)=>b},desktopCapturer:{getSources:async()=>active.map(a=>({id:'screen:'+a.t,display_id:String(a.t)}))}};
M._load=function(n,...a){return n==='koffi'?koffi:n==='electron'?electron:o.call(this,n,...a)};
const d=require('../src/displays.js');const ck=(l,v,x='')=>{console.log(v?'PASS':'FAIL',l,x);if(!v)process.exitCode=1};
(async()=>{ck('driver seen',d.status().ready);
 active.push({t:20,s:1,x:2560,y:0,w:1920,h:1080},{t:21,s:2,x:4480,y:0,w:1920,h:1080});d.tidy();ck('idle displays switched off',active.length===1&&active[0].w===2560);
 const a=await d.attach({width:1366,height:768}),b=await d.attach({width:2880,height:1800});ck('two devices, matched sizes',a.width===1366&&b.width===2560&&b.height===1600&&a.sourceId!==b.sourceId,JSON.stringify([a,b]));
 ck('own screen untouched',active[0].t===10&&active[0].w===2560&&active[0].x===0);ck('virtual areas',d.virtualAreas().length===2);
 const c=await d.attach({width:1920,height:1080}),e=await d.attach({width:1920,height:1080}),f=await d.attach({width:1920,height:1080});ck('four at most',!!c.key&&!!e.key&&f.error==='full',JSON.stringify(f));
 d.detach([a.key]);ck('one off, rest stay',active.length===4&&!active.some(q=>q.t===a.sourceId.slice(7)*1));d.tidy();ck('tidy keeps displays in use',active.length===4);
 active.forEach(q=>q.x-=2560);const n=active.find(q=>q.x===0)||(active[1].x=0,active[1]);d.detach([[...active].find(q=>q===n)].map(q=>Buffer.from(Uint32Array.of(9,0).buffer).toString('hex')+':'+q.t));ck('main display removed: another becomes main',active.some(q=>q.x===0&&q.y===0),JSON.stringify(active.map(q=>[q.t,q.x])));
 d.detachAll();ck('all off on exit',active.length===1&&active[0].t===10&&active[0].x===0,JSON.stringify(active))})();
