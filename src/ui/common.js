// Shared by the PC app and the phone app.
const $ = (id) => document.getElementById(id);

let toastTimer;

function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('on');
  // A modal dialog covers the page, so the message is announced but may sit behind it.
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 5000);
}

// ---------- each PC gets its own small landscape, always the same for that PC ----------
const SCENES = [
  ['#ff8a5b', '#ffd166', '#7a2e4d', '#3c1a3d'], ['#5ec2d8', '#fff1b8', '#1f6f78', '#123f4d'],
  ['#8f7ae6', '#ffb3c7', '#4a3aa0', '#271f63'], ['#7fcf8f', '#fff6c2', '#2b7a4b', '#174a35'],
  ['#ff9fb2', '#fff0d9', '#c04a6b', '#6f2447'], ['#4f8ef0', '#ffe08a', '#2450a8', '#142c66'],
];
function monitor(id) {
  let h = 7;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [sky, sun, near, front] = SCENES[h % SCENES.length];
  const x = 30 + (h >>> 5) % 110;
  const a = 45 + (h >>> 9) % 25;
  const b = 50 + (h >>> 13) % 25;
  const el = document.createElement('div');
  el.className = 'screen';
  el.style.setProperty('--glow', `${sky}b0`);
  el.innerHTML = `<div class="glass"><svg viewBox="0 0 172 102" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="172" height="102" fill="${sky}"/><circle cx="${x}" cy="38" r="17" fill="${sun}"/>
    <path d="M0 ${a} Q45 ${a - 28} 90 ${b} T172 ${a} V102 H0Z" fill="${near}"/>
    <path d="M0 ${b + 26} Q60 ${b + 2} 110 ${a + 26} T172 ${b + 16} V102 H0Z" fill="${front}"/></svg></div>`;
  return el;
}

// Asks the sender for stereo sound and a fast start instead of a slow quality ramp.
function tuneAnswer(sdp) {
  const formats = {};
  for (const m of sdp.matchAll(/^a=rtpmap:(\d+) ([\w-]+)\//gm)) formats[m[1]] = m[2].toUpperCase();
  const extra = (pt) => (formats[pt] === 'OPUS' ? 'stereo=1;sprop-stereo=1;maxaveragebitrate=192000'
    : ['H264', 'VP8', 'VP9', 'AV1'].includes(formats[pt]) ? 'x-google-start-bitrate=8000' : '');
  const seen = new Set();
  let out = sdp.replace(/^a=fmtp:(\d+) (.*?)\r?$/gm, (line, pt, rest) => {
    seen.add(pt);
    return extra(pt) ? `a=fmtp:${pt} ${rest};${extra(pt)}\r` : line;
  });
  out = out.replace(/^a=rtpmap:(\d+) .*$/gm, (line, pt) => (extra(pt) && !seen.has(pt)
    ? `${line.replace(/\r$/, '')}\r\na=fmtp:${pt} ${extra(pt)}${line.endsWith('\r') ? '\r' : ''}` : line));
  return out;
}

