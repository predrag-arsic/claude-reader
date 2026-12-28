const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load');

const CR = load('engine');

// ---- A stub of the browser's speech API: records what really reaches speak() ----

function installStub() {
  const log = [];
  const listeners = {};
  const stub = {
    log,
    speaking: false,
    pending: false,
    voices: [],
    getVoices: () => stub.voices,
    resume: () => log.push('resume'),
    cancel: () => { log.push('cancel'); stub.speaking = false; stub.pending = false; },
    speak: (utterance) => {
      log.push(`speak:${utterance.text}`);
      stub.speaking = true;
      stub.current = utterance;
    },
    addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
    removeEventListener: (type, fn) => { listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn); },
    fire: (type) => (listeners[type] ?? []).slice().forEach((fn) => fn({ type })),
  };
  globalThis.speechSynthesis = stub;
  globalThis.SpeechSynthesisUtterance = class {
    constructor(text) { this.text = text; }
  };
  return stub;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function handlers(seen = []) {
  return {
    word: () => {},
    end: () => seen.push('end'),
    error: (code) => seen.push(`error:${code}`),
  };
}

// ---- Tests ----

test('a start that is still waiting is dropped when cancel comes again', async () => {
  const stub = installStub();
  await sleep(70);
  CR.engine.speak({ text: 'A', rate: 1 }, handlers());
  CR.engine.cancel();
  CR.engine.speak({ text: 'B', rate: 1 }, handlers());
  CR.engine.cancel();
  await sleep(100);
  // A was spoken before the first cancel; B was cancelled before its delayed start came.
  assert.deepEqual(stub.log.filter((l) => l.startsWith('speak:')), ['speak:A']);
});

test('a voice list that arrives late is picked up by the change event', async () => {
  const stub = installStub();
  stub.voices = [];
  const pending = CR.engine.voices();
  stub.voices = [{ name: 'Samantha', lang: 'en-US' }];
  stub.fire('voiceschanged');
  const found = await pending;
  assert.deepEqual(found.map((v) => v.name), ['Samantha']);
});

test('gives up waiting for voices after about 1.5 seconds', async () => {
  const stub = installStub();
  stub.voices = [];
  const started = Date.now();
  const found = await CR.engine.voices();
  const waited = Date.now() - started;
  assert.deepEqual(found, []);
  assert.ok(waited >= 1400 && waited < 2500, `waited ${waited} ms`);
});

test('interrupted and canceled errors are not reported as failures', async () => {
  const stub = installStub();
  await sleep(70);
  const seen = [];
  CR.engine.speak({ text: 'C', rate: 1 }, handlers(seen));
  stub.current.onerror({ error: 'interrupted' });
  CR.engine.speak({ text: 'D', rate: 1 }, handlers(seen));
  stub.current.onerror({ error: 'canceled' });
  CR.engine.speak({ text: 'E', rate: 1 }, handlers(seen));
  stub.current.onerror({ error: 'network' });
  assert.deepEqual(seen, ['error:network']);
});

test('resume() is called before speak()', async () => {
  const stub = installStub();
  await sleep(70);
  stub.log.length = 0;
  CR.engine.speak({ text: 'F', rate: 1 }, handlers());
  assert.deepEqual(stub.log, ['resume', 'speak:F']);
});
