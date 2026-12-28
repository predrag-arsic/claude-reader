const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load');
const CR = load('phrases', 'speech-text', 'math', 'code-block', 'voices', 'page', 'engine', 'player');

test('reports a voice that never starts, and drops it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let cancelled = 0;
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  globalThis.speechSynthesis = { speak() {}, resume() {}, cancel() { cancelled++; } };
  const errors = [];
  CR.engine.speak({ text: 'Hi', voice: null, rate: 1 }, { word() {}, end() {}, error: (e) => errors.push(e) });
  t.mock.timers.tick(7999);
  assert.deepEqual(errors, []);
  t.mock.timers.tick(2);
  assert.deepEqual(errors, ['silent']);
  assert.equal(cancelled, 1);
});

test('does not call a long sentence silent once it has started', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let spoken;
  globalThis.speechSynthesis = { speak(u) { spoken = u; }, resume() {}, cancel() {} };
  const errors = [];
  CR.engine.speak({ text: 'Hi', voice: null, rate: 1 }, { word() {}, end() {}, error: (e) => errors.push(e) });
  spoken.onstart();
  t.mock.timers.tick(60000);
  assert.deepEqual(errors, []);
});

test('pauses with a notice when the voice stays silent', async () => {
  const voice = { name: 'A', voiceURI: 'a', lang: 'en-US', localService: true, default: true };
  const segments = [{ kind: 'text', group: 1, el: null, role: 'assistant', parts: [{ type: 'text', text: 'Hello.', spans: [] }] }];
  const player = new CR.Player({
    transcript: { turns: [{ role: 'assistant', segments, streaming: false }] },
    engine: { voices: async () => [voice], speak: (r, h) => setImmediate(() => h.error('silent')), cancel() {} },
    detect: async () => 'en', region: 'en-US', wait: async () => {},
  });
  player.playAll();
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  assert.equal(player.view().state, 'paused');
  assert.equal(player.view().notice, 'silent');
});
