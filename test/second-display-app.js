const fs = require('fs');
const os = require('os');
const path = require('path');
const { root } = require('./helpers');

// A copy of the app whose virtual displays are spare X monitors, for machines without the Windows driver.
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

module.exports = { standIn };
