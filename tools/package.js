// Makes dist/claude-reader-<version>.zip, holding one folder that Chrome can load.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8'));
const dist = path.join(root, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(path.join(root, 'extension'), path.join(dist, 'claude-reader'), { recursive: true });
execFileSync('zip', ['-qrX', `claude-reader-${version}.zip`, 'claude-reader'], { cwd: dist });
fs.rmSync(path.join(dist, 'claude-reader'), { recursive: true });
console.log(`dist/claude-reader-${version}.zip`);
