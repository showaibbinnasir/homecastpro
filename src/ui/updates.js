// The Updates section, and the pop-up that offers a new version.
const REPEAT = 6 * 60 * 60 * 1000; // Homecast is often left open for days
let update = { state: 'idle' };
let putOff = null; // the version the person said "Later" to, until Homecast is next opened

// Release notes arrive as the changelog's list. Only their text is ever used.
function noteLines(raw) {
  const plain = /<li[\s>]/i.test(raw) ? [...new DOMParser().parseFromString(raw, 'text/html').querySelectorAll('li')].map((li) => li.textContent)
    : raw.split(/\r?\n/).filter((l) => /^\s*[-*] /.test(l)).map((l) => l.replace(/^\s*[-*] /, ''));
  return plain.map((l) => l.replace(/\*\*|`/g, '').trim()).filter(Boolean).slice(0, 8);
}

const busyNow = () => guests.size > 0 || !!view || !!asking || !!document.querySelector('dialog[open]');

function offerUpdate(force = false) {
  if (!['available', 'downloading', 'installing', 'error'].includes(update.state) || $('update-offer').open) return;
  if (!force && (update.state !== 'available' || update.version === putOff || busyNow())) return; // never interrupts a cast
  if ($('updates').open) $('updates').close();
  drawUpdate();
  $('update-offer').showModal();
  $('update-now').focus();
}

function drawUpdate() {
  const { state, version, current } = update;
  $('updates-open').classList.toggle('new', state === 'available');
  $('updates-open').textContent = state === 'available' ? 'Update available' : 'Updates';
  $('updates-current').textContent = `You have Homecast ${current}.`;
  $('updates-status').textContent = !update.supported ? 'Updates work in the installed Windows app.' : {
    idle: '', checking: 'Checking for a new version.', latest: 'This is the newest version.',
    available: `Homecast ${version} is available.`, downloading: `Downloading Homecast ${version}.`, installing: 'Installing the update.',
    error: 'Could not check for updates. Check the internet connection, then try again.',
  }[state];
  $('updates-check').disabled = !update.supported || ['checking', 'downloading', 'installing'].includes(state);
  $('updates-check').textContent = state === 'available' ? 'See the update' : 'Check for updates';

  if (!version) return;
  const loading = state === 'downloading' || state === 'installing';
  $('update-title').textContent = `Homecast ${version} is ready`;
  $('update-sub').textContent = `You have ${current}.${guests.size || view ? ' Updating disconnects your devices.' : ''}`;
  $('update-notes').replaceChildren(...noteLines(update.notes || '').map((l) => Object.assign(document.createElement('li'), { textContent: l })));
  $('update-progress').hidden = !loading;
  $('update-bar').value = state === 'installing' ? 1 : update.size ? update.done / update.size : 0;
  $('update-text').textContent = state === 'installing' ? 'Installing. Homecast will close and open again by itself.'
    : update.size ? `${sizeText(update.done)} of ${sizeText(update.size)}` : 'Starting the download.';
  $('update-error').hidden = state !== 'error';
  $('update-now').hidden = loading;
  $('update-now').textContent = state === 'error' ? 'Try again' : 'Update now';
  $('update-page').hidden = state !== 'error';
  $('update-later').textContent = state === 'downloading' ? 'Cancel' : 'Later';
  $('update-later').disabled = state === 'installing';
}

function putOffUpdate() {
  if (update.state === 'installing') return;
  if (update.state === 'downloading') api['update-cancel']();
  putOff = update.version;
  $('update-offer').close();
}

api.on('update', (next) => {
  update = next;
  drawUpdate();
  if (next.state === 'available' && !next.later) offerUpdate();
});
$('updates-open').onclick = () => { if (update.state === 'available') offerUpdate(true); else { drawUpdate(); $('updates').showModal(); } };
$('updates-close').onclick = () => $('updates').close();
$('updates-check').onclick = () => { if (update.state === 'available') offerUpdate(true); else { putOff = null; $('updates').dataset.asked = '1'; api['update-check'](); } };
$('updates').onclose = () => offerUpdate();
$('update-later').onclick = putOffUpdate;
$('update-offer').oncancel = (event) => { event.preventDefault(); putOffUpdate(); };
$('update-page').onclick = () => api['update-page']();
$('update-now').onclick = async () => {
  if (update.state === 'error') await api['update-check']();
  if (update.state === 'available') api['update-install']();
};

api['update-check']().then((next) => { update = next; drawUpdate(); offerUpdate(); });
setInterval(() => api['update-check'](), REPEAT);
