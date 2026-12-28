// Loads the extension's plain scripts into this Node process, in the order the
// extension loads them, and returns the shared ChatReader namespace.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = path.join(__dirname, '..', 'extension', 'src');

module.exports = function load(...names) {
  for (const name of names) {
    const file = path.join(SRC, `${name}.js`);
    if (!fs.existsSync(file)) continue; // lets a test fail on behaviour, not on a missing file
    vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: file });
  }
  return (globalThis.ChatReader ??= {});
};
