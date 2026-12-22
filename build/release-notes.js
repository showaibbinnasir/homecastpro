// Copies this version's section of CHANGELOG.md to where the build and the release look for notes.
const fs = require('fs');
const path = require('path');
const { version } = require('../package.json');
const section = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8').split(/^## /m).find((s) => s.startsWith(`${version}\n`));
const notes = section?.slice(version.length).trim();
if (!notes) { console.error(`Add a "## ${version}" section to CHANGELOG.md first.`); process.exit(1); }
fs.writeFileSync(path.join(__dirname, 'release-notes.md'), `${notes}\n`);
