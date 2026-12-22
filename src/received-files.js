// Saves files arriving from another PC into Downloads\Homecast. Names come from the other PC,
// so they are cleaned, never replace an existing file, and are marked as coming from elsewhere.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { app, shell } = require('electron');

const open = new Map(); // id -> { handle, part, name, size, written }
const saved = new Map(); // id -> finished path, for "Show in folder"
const folder = () => path.join(app.getPath('downloads'), 'Homecast');

function cleanName(name) {
  let clean = String(name).split(/[\\/]/).pop()
    .replace(/[\u0000-\u001f\u007f<>:"|?*\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '_')
    .replace(/[. ]+$/, '').trim();
  if (!clean || /^\.+$/.test(clean)) clean = 'file';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(clean)) clean = `_${clean}`;
  const ext = path.extname(clean).slice(0, 20);
  return clean.length > 150 ? clean.slice(0, 150 - ext.length) + ext : clean;
}

async function room(bytes) {
  await fs.promises.mkdir(folder(), { recursive: true });
  const disk = await fs.promises.statfs(folder());
  return disk.bavail * disk.bsize > bytes + 100 * 1024 * 1024;
}

async function begin(name, size) {
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('Bad file size');
  await fs.promises.mkdir(folder(), { recursive: true });
  const id = crypto.randomUUID();
  const part = path.join(folder(), `${id}.part`);
  open.set(id, { handle: await fs.promises.open(part, 'wx'), part, name: cleanName(name), size, written: 0 });
  return id;
}

async function write(id, data) {
  const file = open.get(id);
  if (!file) throw new Error('That file is no longer open');
  const bytes = Buffer.from(data);
  if (file.written + bytes.length > file.size) throw new Error('More data than announced');
  file.written += bytes.length;
  await file.handle.writeFile(bytes);
}

async function finish(id) {
  const file = open.get(id);
  if (!file) throw new Error('That file is no longer open');
  if (file.written !== file.size) throw new Error('The file is incomplete');
  await file.handle.close();
  const { name: stem, ext } = path.parse(file.name);
  for (let n = 0; n < 10000; n++) {
    const final = path.join(folder(), n ? `${stem} (${n})${ext}` : file.name);
    try {
      await (await fs.promises.open(final, 'wx')).close(); // claims the name, or fails if it is taken
    } catch (error) {
      if (error.code === 'EEXIST') continue;
      throw error;
    }
    await fs.promises.rename(file.part, final);
    open.delete(id);
    saved.set(id, final);
    // Lets Windows warn before running a program that came from another PC.
    if (process.platform === 'win32') await fs.promises.writeFile(`${final}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {});
    return path.basename(final);
  }
  throw new Error('No free file name');
}

async function abandon(id) {
  const file = open.get(id);
  if (!file) return;
  open.delete(id);
  await file.handle.close().catch(() => {});
  await fs.promises.rm(file.part, { force: true }).catch(() => {});
}

function show(id) { if (saved.has(id)) shell.showItemInFolder(saved.get(id)); }

module.exports = { room, begin, write, finish, abandon, show, abandonAll: () => Promise.all([...open.keys()].map(abandon)), cleanName };
