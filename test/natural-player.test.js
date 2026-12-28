// How the player uses the natural voices: which one it picks, what it prepares, what it does on failure.
const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load');
const CR = load('phrases', 'speech-text', 'math', 'code-block', 'voices', 'page', 'engine', 'player');

const HEART = { name: 'Heart (natural, American woman)', voiceURI: 'natural:heart', lang: 'en-US', localService: true, default: false, natural: 'heart' };
const AVA = { name: 'Ava (Premium)', voiceURI: 'ava', lang: 'en-GB', localService: true, default: true };
const ANNA = { name: 'Anna', voiceURI: 'anna', lang: 'de-DE', localService: true, default: false };

const passage = (text, group) => ({ kind: 'text', group, el: null, role: 'assistant', parts: [{ type: 'text', text, spans: [] }] });

function build({ texts, engine }) {
  const views = [];
  const player = new CR.Player({
    transcript: { turns: [{ role: 'assistant', segments: texts.map(passage), streaming: false }] },
    engine, detect: async () => 'en', region: 'en-GB', wait: async () => {}, onChange: (v) => views.push(v),
  });
  return { player, views };
}
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise(setImmediate); };

test('English uses the natural voice, even beside a premium default; other languages keep theirs', () => {
  const voices = [AVA, ANNA, HEART];
  assert.equal(CR.pickVoice(voices, 'en', { region: 'en-GB' }).voice, HEART);
  assert.equal(CR.pickVoice(voices, 'de', {}).voice, ANNA);
  assert.equal(CR.pickVoice(voices, 'en', { chosen: { en: 'ava' } }).voice, AVA);
});

test('the next sentences are prepared while one is spoken, across passages', async () => {
  const prepared = [];
  const { player } = build({
    texts: ['One. Two.', 'Three.'],
    engine: { voices: async () => [HEART], cancel() {}, speak() {}, prepare: (r) => prepared.push(r.text) },
  });
  player.playAll();
  await settle();
  assert.deepEqual(prepared, ['Two.', 'Three.']);
});

test('a long sentence is cut to what the natural voice can hold', async () => {
  const said = [];
  const { player } = build({
    texts: [`${'many words here, '.repeat(40)}end.`],
    engine: { voices: async () => [HEART], cancel() {}, speak: (r, h) => { said.push(r.text); setImmediate(h.end); } },
  });
  player.playAll();
  await settle();
  assert.ok(said.length >= 3);
  assert.ok(said.every((t) => t.length <= 250));
});

test('when the natural voice fails, the same sentence is read by the other voice, and it says so', async () => {
  const said = [];
  let broken = false;
  const { player, views } = build({
    texts: ['One.', 'Two.'],
    engine: {
      voices: async () => (broken ? [AVA] : [HEART, AVA]),
      cancel() {},
      speak: ({ text, voice }, h) => {
        said.push(`${voice.name[0]} ${text}`);
        setImmediate(() => { if (voice.natural) { broken = true; h.error('natural-failed'); } else h.end(); });
      },
    },
  });
  player.playAll();
  await settle();
  assert.deepEqual(said, ['H One.', 'A One.', 'A Two.']);
  assert.ok(views.some((v) => v.notice === 'natural-failed'));
});

test('says that the voice is loading, until it speaks', async () => {
  let handlers;
  const { player } = build({ texts: ['One.'], engine: { voices: async () => [HEART], cancel() {}, speak: (r, h) => { handlers = h; } } });
  player.playAll();
  await settle();
  handlers.loading();
  assert.equal(player.view().notice, 'loading');
  handlers.start();
  assert.equal(player.view().notice, '');
});

test('pauses when another tab starts reading', async () => {
  const { player } = build({ texts: ['One.'], engine: { voices: async () => [HEART], cancel() {}, speak: (r, h) => setImmediate(() => h.error('taken')) } });
  player.playAll();
  await settle();
  assert.equal(player.view().state, 'paused');
});
