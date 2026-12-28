// npm run version:set 1.2.3 - the manifest is the only place the version is kept.
const fs = require('node:fs');
const path = require('node:path');

const version = process.argv[2] ?? '';
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('Give a version such as 1.2.3');
  process.exit(1);
}
const file = path.join(__dirname, '..', 'extension', 'manifest.json');
const text = fs.readFileSync(file, 'utf8');
fs.writeFileSync(file, text.replace(/("version":\s*")[^"]+"/, `$1${version}"`));
console.log(`Version ${version}`);
