const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const NATURAL = path.join(__dirname, '..', 'extension', 'natural');
const get = (file) => import(pathToFileURL(path.join(NATURAL, file)).href);

async function said(text) {
  const [{ pronounce }, { phonemize }] = await Promise.all([get('pronounce.js'), get('vendor/phonemizer.js')]);
  return pronounce(text, phonemize);
}
const wordsOf = (text, words) => words.map(({ index }) => /^\S+/.exec(text.slice(index))[0]);

test('keeps pauses, and links every word to its sounds', async () => {
  const text = 'Hello there, my good friend.';
  const { symbols, words } = await said(text);
  assert.equal(symbols, 'həlˈoʊ ðˈɛɹ, maɪ ɡˈʊd fɹˈɛnd.');
  assert.deepEqual(wordsOf(text, words), ['Hello', 'there,', 'my', 'good', 'friend.']);
  assert.deepEqual(words.map((w) => symbols[w.symbol]), ['h', 'ð', 'm', 'ɡ', 'f']);
});

test('says a decimal number in one go, and does not lose the words after it', async () => {
  const text = 'It costs 3.5 euros, or 1,000 in total.';
  const { symbols, words } = await said(text);
  assert.match(symbols, /θɹˈiː pˈɔɪnt fˈaɪv/);
  assert.match(symbols, /θˈaʊzənd/);
  assert.equal((symbols.match(/[.,]/g) ?? []).length, 2);
  assert.ok(wordsOf(text, words).includes('total.'));
});

test('every symbol is one the model knows, in awkward text too', async () => {
  const known = require('../extension/natural/model/symbols.json');
  const { symbols } = await said('“Node.js” isn’t C sharp — it’s (roughly) 50% faster; see example.com!');
  assert.deepEqual([...symbols].filter((s) => known[s] === undefined), []);
});

test('text without words gives no words', async () => {
  assert.deepEqual((await said('...')).words, []);
});
