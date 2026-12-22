// Gathers the phone app's pages, including what it shares with the PC app, into the Android project.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.resolve(process.argv[2] || path.join(root, 'android/app/src/main/assets/www'));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });
const copy = (from, to = path.basename(from)) => fs.copyFileSync(path.join(root, from), path.join(out, to));
for (const f of ['index.html', 'style.css', 'link.js', 'phone.js']) copy(`phone/${f}`);
for (const f of ['common.js', 'files.js', 'updates.js']) copy(`src/ui/${f}`);
for (const f of ['bricolage.woff2', 'hanken.woff2']) copy(`src/ui/fonts/${f}`, `fonts/${f}`);
copy('node_modules/scrypt-js/scrypt.js');
