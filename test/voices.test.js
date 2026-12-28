const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load');

const CR = load('phrases', 'voices');

const voice = (name, lang, extra = {}) => ({ name, lang, voiceURI: name, localService: true, default: false, ...extra });
const MAC = [
  voice('Albert', 'en-US'), voice('Bad News', 'en-US'), voice('Eddy (English (US))', 'en-US'),
  voice('Samantha', 'en-US', { default: true }), voice('Daniel', 'en-GB'), voice('Anna', 'de-DE'),
  voice('Eddy (German (Germany))', 'de-DE'), voice('Lana', 'hr-HR'),
  voice('Google US English', 'en-US', { localService: false }), voice('Google polski', 'pl-PL', { localService: false }),
];
const pick = (lang, options = {}, voices = MAC) => CR.pickVoice(voices, lang, options);

test('uses the system voice when it speaks the language', () => {
  assert.equal(pick('en').voice.name, 'Samantha');
});

test('never starts with a joke voice', () => {
  const voices = MAC.filter((v) => v.name !== 'Samantha' && v.name !== 'Daniel');
  assert.equal(pick('en', {}, [...voices, voice('Karen', 'en-AU')]).voice.name, 'Karen');
  assert.equal(pick('de').voice.name, 'Anna');
});

test('prefers a higher quality version when one is installed', () => {
  assert.equal(pick('en', {}, [...MAC, voice('Ava (Premium)', 'en-US'), voice('Zoe (Enhanced)', 'en-US')]).voice.name, 'Ava (Premium)');
});

test('prefers the accent of the reader when quality is equal', () => {
  const voices = [voice('Karen', 'en-AU'), voice('Daniel', 'en-GB')];
  assert.equal(pick('en', { region: 'en-GB' }, voices).voice.name, 'Daniel');
});

test('uses the voice the person chose for that language', () => {
  assert.equal(pick('en', { chosen: { en: 'Daniel' } }).voice.name, 'Daniel');
  assert.equal(pick('en', { chosen: { en: 'Google US English' } }).voice.name, 'Google US English');
  assert.equal(pick('en', { chosen: { en: 'No longer installed' } }).voice.name, 'Samantha');
});

test('reads Serbian and Bosnian with a Croatian voice when that is the closest', () => {
  assert.equal(pick('sr').voice.name, 'Lana');
  assert.equal(pick('bs').voice.name, 'Lana');
  assert.equal(pick('sr').matches, true);
});

test('does not send text online unless the person picked that voice', () => {
  const { voice: chosen, matches } = pick('pl');
  assert.equal(chosen.localService, true);
  assert.equal(matches, false);
});

test('reports when there is no voice at all', () => {
  assert.deepEqual(pick('en', {}, []), { voice: null, matches: false });
});

test('lists voices for a language with the best first and joke voices last', () => {
  const names = CR.voicesFor(MAC, 'en').map((v) => v.name);
  assert.equal(names[0], 'Samantha');
  assert.ok(names.indexOf('Google US English') < names.indexOf('Albert'));
  assert.ok(!names.includes('Anna'));
});

test('a language is used only when Chrome is sure of it and the script fits', () => {
  const sure = (text, language, isReliable = true) => CR.sureLanguage(text, {
    isReliable,
    languages: [{ language, percentage: 90 }],
  });
  // A short numbered line is called Japanese reliably; it has too few letters to be trusted.
  assert.equal(sure('Answer 0, part 1.', 'ja'), null);
  assert.equal(sure('Dies ist eine ruhige Antwort auf Ihre Frage.', 'de'), 'de');
  assert.equal(sure('Dies ist eine ruhige Antwort auf Ihre Frage.', 'de', false), null, 'not reliable');
  assert.equal(sure('Это длинный ответ 12345 на ваш вопрос.', 'ru'), 'ru');
  // Latin letters do not fit a result for a Japanese text.
  assert.equal(sure('This is a long English answer with plenty of words.', 'ja'), null);
  assert.equal(sure('This answer has no clear language at all here.', 'und'), null);
  assert.equal(CR.sureLanguage('Dies ist eine ruhige Antwort auf Ihre Frage.', null), null);
});
