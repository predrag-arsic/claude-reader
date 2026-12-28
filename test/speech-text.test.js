const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load');

const CR = load('phrases', 'speech-text');

const say = (text, lang = 'en') => CR.speakText(CR.rich(text), lang).text;
const code = (text, lang = 'en') => CR.speakInlineCode(CR.rich(text), lang).text;

test('collapses line breaks and repeated spaces', () => {
  assert.equal(say('one\n   two\t three'), 'one two three');
});

test('expands English abbreviations into words', () => {
  assert.equal(say('Use a cache, e.g. Redis, i.e. memory.'), 'Use a cache, for example Redis, that is memory.');
  assert.equal(say('Cats vs. dogs, w/ or w/o food, etc.'), 'Cats versus dogs, with or without food, et cetera');
});

test('expands German abbreviations into words', () => {
  assert.equal(say('Das kostet ca. 5 Euro, z. B. im Laden bzw. online usw.', 'de'),
    'Das kostet circa 5 Euro, zum Beispiel im Laden beziehungsweise online und so weiter');
});

test('expands Serbian abbreviations into words', () => {
  assert.equal(say('Voće, npr. jabuke, tj. zdrava hrana itd.', 'sr'), 'Voće, na primer jabuke, to jest zdrava hrana i tako dalje');
});

test('says a web address as a link to its site', () => {
  assert.equal(say('See https://www.example.com/docs/a?b=1#c.'), 'See link to example.com.');
  assert.equal(say('Siehe https://example.com/x', 'de'), 'Siehe Link zu example.com');
});

test('uses only the site name when the language has no phrases', () => {
  assert.equal(say('Voir https://example.com/x', 'fr'), 'Voir example.com');
});

test('reads arrows as steps in text and as "to" between numbers', () => {
  assert.equal(say('Open Settings → Privacy → Export'), 'Open Settings, then Privacy, then Export');
  assert.equal(say('from 5 → 10'), 'from 5 to 10');
  assert.equal(say('a -> b'), 'a, then b');
});

test('reads number ranges as "to" but leaves dates and phone numbers alone', () => {
  assert.equal(say('10–20 people'), '10 to 20 people');
  assert.equal(say('3-4 days'), '3 to 4 days');
  assert.equal(say('10–20 Leute', 'de'), '10 bis 20 Leute');
  assert.equal(say('on 2026-12-28'), 'on 2026-12-28');
  assert.equal(say('call 555-1234'), 'call 555-1234');
});

test('says approximate and comparison signs in words', () => {
  assert.equal(say('~50 users'), 'about 50 users');
  assert.equal(say('x ≥ 3 and y ≤ 4'), 'x greater than or equal to 3 and y less than or equal to 4');
  assert.equal(say('3 × 4 ≠ 11'), '3 times 4 not equal to 11');
  assert.equal(say('a 1920×1080 screen'), 'a 1920 by 1080 screen');
});

test('turns dashes and bullets into short pauses', () => {
  assert.equal(say('fast — really fast'), 'fast, really fast');
  assert.equal(say('fast—really fast'), 'fast, really fast');
  assert.equal(say('red • green'), 'red, green');
});

test('drops decorative emoji and keeps the words', () => {
  assert.equal(say('🎉 Great job! 👍🏽'), 'Great job!');
  assert.equal(say('👩‍💻'), '');
});

test('says programming language names the way people do', () => {
  assert.equal(say('C# or C++ on .NET'), 'C sharp or C plus plus on dot NET');
});

test('keeps every spoken character linked to where it came from', () => {
  const source = 'Go → Mars, e.g. now';
  const out = CR.speakText(CR.rich(source), 'en');
  assert.equal(out.text, 'Go, then Mars, for example now');
  assert.equal(out.map.length, out.text.length);
  assert.equal(source[out.map[out.text.indexOf('Mars')]], 'M');
  assert.equal(source[out.map[out.text.indexOf('now')]], 'n');
  assert.equal(out.map[out.text.indexOf('for example')], source.indexOf('e.g.'));
});

test('splits code names into words', () => {
  assert.equal(code('get_user_name'), 'get user name');
  assert.equal(code('getUserName()'), 'get User Name');
  assert.equal(code('XMLHttpRequest'), 'XML Http Request');
  assert.equal(code('iPhone'), 'iPhone');
  assert.equal(code('HTTP_PROXY'), 'HTTP PROXY');
});

test('says file names, paths and flags clearly', () => {
  assert.equal(code('config.json'), 'config dot json');
  assert.equal(code('src/main.py:42'), 'src slash main dot py line 42');
  assert.equal(code('--force'), 'dash dash force');
  assert.equal(code('-v'), 'dash v');
  assert.equal(code('v1.2.3'), 'v1.2.3');
  assert.equal(code('config.json', 'de'), 'config Punkt json');
});

test('says keys, tags and operators in words', () => {
  assert.equal(code('Ctrl+C'), 'Control C');
  assert.equal(code('⌘K'), 'Command K');
  assert.equal(code('Cmd+Shift+P'), 'Command Shift P');
  assert.equal(code('<div>'), 'div tag');
  assert.equal(code('x = y + 1'), 'x equals y plus 1');
  assert.equal(code('a !== b'), 'a not equal to b');
});

test('leaves plain commands as they are', () => {
  assert.equal(code('npm run build'), 'npm run build');
});

test('splits text into sentences without breaking titles or list numbers', () => {
  const split = (t, lang = 'en') => CR.sentences(t, lang).map(([a, b]) => t.slice(a, b).trim());
  assert.deepEqual(split('Hello there. How are you?'), ['Hello there.', 'How are you?']);
  assert.deepEqual(split('Dr. Smith met Mr. Jones. They talked.'), ['Dr. Smith met Mr. Jones.', 'They talked.']);
  assert.deepEqual(split('1. Install it. Then run it.'), ['1. Install it.', 'Then run it.']);
  assert.deepEqual(split('No full stop here'), ['No full stop here']);
  assert.deepEqual(split('   '), []);
});

test('cuts an overlong sentence at a natural pause', () => {
  const text = 'This first part is fairly long and it keeps going for a while, and then the second part carries on after the comma until the end.';
  const parts = CR.chunks(text, 80);
  assert.ok(parts.length >= 2);
  assert.ok(parts.every(([a, b]) => b - a <= 80));
  assert.equal(text.slice(parts[0][0], parts[0][1]).trim().at(-1), ',');
  assert.equal(parts.map(([a, b]) => text.slice(a, b)).join(''), text);
});

test('cuts text without any spaces rather than overflowing', () => {
  const parts = CR.chunks('x'.repeat(250), 100);
  assert.ok(parts.every(([a, b]) => b - a <= 100));
});

test('removes markdown marks from plainly typed messages', () => {
  const strip = (t) => CR.stripMarkdown(CR.rich(t)).text;
  assert.equal(strip('**Important:** use `npm` and __this__'), 'Important: use npm and this');
  assert.equal(strip('## Title'), 'Title');
  assert.equal(strip('- first'), 'first');
  assert.equal(strip('2 * 3 * 4'), '2 * 3 * 4');
  assert.equal(strip('snake_case_name'), 'snake_case_name');
});
