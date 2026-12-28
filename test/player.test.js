const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load');

const CR = load('phrases', 'speech-text', 'math', 'code-block', 'voices', 'page', 'engine', 'player');

// ---- A fake engine: records what it is asked to say, and drives the callbacks ----

function fakeEngine({ voices = DEFAULT_VOICES, manual = false, fail = null } = {}) {
  const calls = [];
  let open = [];
  let last = null;
  const attempts = new Map();
  const engine = {
    calls,
    voices: async () => voices,
    speak(request, handlers) {
      const n = (attempts.get(request.text) ?? 0) + 1;
      attempts.set(request.text, n);
      calls.push({ text: request.text, voice: request.voice?.name ?? null, rate: request.rate, lang: request.lang });
      const item = { request, handlers, live: true };
      open.push(item);
      last = item;
      const code = fail?.(request.text, n) ?? null;
      if (code) {
        setImmediate(() => { if (item.live) { item.live = false; handlers.error(code); } });
      } else if (!manual) {
        setImmediate(() => {
          if (!item.live) return;
          for (const match of request.text.matchAll(/\S+/g)) handlers.word(match.index);
          item.live = false;
          handlers.end();
        });
      }
    },
    cancel() {
      // The browser drops interrupted speech silently, which the engine module passes on as nothing.
      open.forEach((item) => { item.live = false; });
      open = [];
    },
    // Manual control, for tests that need to act in the middle of one sentence.
    word(charIndex) { open.find((i) => i.live).handlers.word(charIndex); },
    end() { const item = open.find((i) => i.live); item.live = false; item.handlers.end(); },
    lateEnd() { last.handlers.end(); },
    pending: () => open.filter((i) => i.live).length,
  };
  return engine;
}

const DEFAULT_VOICES = [
  { name: 'Samantha', lang: 'en-US', voiceURI: 'samantha', default: true, localService: true },
  { name: 'Anna', lang: 'de-DE', voiceURI: 'anna', default: false, localService: true },
  { name: 'Lana', lang: 'hr-HR', voiceURI: 'lana', default: false, localService: true },
  { name: 'Google US English', lang: 'en-US', voiceURI: 'google', default: false, localService: false },
];

const detect = async (text) => {
  if (/Hallo|geht|dir/.test(text)) return 'de';
  if (/Ovo|Hvala/.test(text)) return 'hr';
  return 'en';
};

// ---- A fake transcript: turns built by hand, shaped like the ones page.js makes ----

let groups = 0;
const part = (text) => ({ type: 'text', text, spans: [{ node: null, start: 0, end: text.length }] });

function turn(role, paragraphs, { streaming = false } = {}) {
  const segments = [{ kind: 'speaker', group: ++groups, el: null, role, parts: [] }];
  for (const text of paragraphs) {
    segments.push({ kind: 'text', group: ++groups, el: null, role, parts: [part(text)] });
  }
  return { role, print: '', el: null, segments, streaming };
}

// A table: its summary, then one row per body row, all in one group.
function tableTurn(role, columns, rows, { before = [], after = [] } = {}) {
  const segments = [{ kind: 'speaker', group: ++groups, el: null, role, parts: [] }];
  for (const text of before) segments.push({ kind: 'text', group: ++groups, el: null, role, parts: [part(text)] });
  const group = ++groups;
  segments.push({ kind: 'table', group, el: null, role, parts: [], table: { rows: rows.length, columns }, columns });
  for (const cells of rows) {
    segments.push({ kind: 'row', group, el: null, role, parts: cells.flatMap((c) => [part(c)]), cells: cells.map((c) => [part(c)]), columns });
  }
  for (const text of after) segments.push({ kind: 'text', group: ++groups, el: null, role, parts: [part(text)] });
  return { role, print: '', el: null, segments, streaming: false };
}

const texts = (engine) => engine.calls.map((c) => c.text);

// Lets the player and the fake engine run until nothing is left to do.
const settle = () => new Promise((resolve) => setImmediate(resolve));
async function until(check, limit = 2000) {
  for (let i = 0; i < limit; i++) {
    if (check()) return;
    await settle();
  }
  assert.fail('the condition never became true');
}

function build({ turns = [], engine = fakeEngine(), settings = {}, hidden = false, region = 'US', ...rest } = {}) {
  const transcript = { turns };
  const waits = [];
  const views = [];
  const player = new CR.Player({
    transcript,
    engine,
    settings: { sayWho: true, readMine: true, code: 'describe', tables: 'rows', ...settings },
    detect,
    region,
    wait: (ms) => { waits.push(ms); return Promise.resolve(); },
    isHidden: () => hidden,
    onChange: (view) => views.push(view),
    ...rest,
  });
  return { player, engine, transcript, waits, views };
}

const isDone = (player) => () => ['done', 'idle'].includes(player.view().state);

// ---- Tests ----

test('reads both sides in order, one utterance per sentence', async () => {
  const { player, engine } = build({
    turns: [turn('user', ['Hi there.']), turn('assistant', ['Hello. How are you?'])],
  });
  player.playAll();
  await until(isDone(player));
  assert.deepEqual(texts(engine), ['You said:', 'Hi there.', 'Claude said:', 'Hello.', 'How are you?']);
});

test('pause after the third word, then play, continues from that word', async () => {
  const engine = fakeEngine({ manual: true });
  const { player } = build({ turns: [turn('assistant', ['one two three four five six.'])], engine, settings: { sayWho: false } });
  player.playAll();
  await until(() => engine.pending() === 1);
  engine.word(0);
  engine.word(4);
  engine.word(8);
  player.pause();
  assert.equal(player.view().state, 'paused');
  player.toggle();
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'three four five six.');
});

test('changing the speed while playing restarts from the word being read', async () => {
  const engine = fakeEngine({ manual: true });
  const { player } = build({ turns: [turn('assistant', ['one two three four five six.'])], engine, settings: { sayWho: false } });
  player.playAll();
  await until(() => engine.pending() === 1);
  engine.word(8);
  player.update({ rate: 1.5 });
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'three four five six.');
  assert.equal(engine.calls.at(-1).rate, 1.5);
});

test('next passage moves past the rows of a table', async () => {
  const engine = fakeEngine({ manual: true });
  const table = tableTurn('assistant', ['Plan', 'Price'], [['Basic', '10'], ['Pro', '20']], { before: ['Intro.'], after: ['Outro.'] });
  const { player } = build({ turns: [table], engine, settings: { sayWho: false } });
  player.playFrom(table, 1);
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Intro.');
  player.move('passage', 1);
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Table with 2 rows.');
  // Moving on from the table skips its rows and the columns line, and goes to the next passage.
  player.move('passage', 1);
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Outro.');
});

test('previous passage goes back to the start of the passage being read', async () => {
  const engine = fakeEngine({ manual: true });
  const reply = turn('assistant', ['One.', 'Two. More two.']);
  const { player } = build({ turns: [reply], engine, settings: { sayWho: false } });
  player.playFrom(reply, 2);
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Two.');
  engine.end();
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'More two.');
  player.move('passage', -1);
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Two.');
});

test('next message moves to the next turn and says who is speaking', async () => {
  const engine = fakeEngine({ manual: true });
  const turns = [turn('user', ['Hi.']), turn('assistant', ['Hello.'])];
  const { player } = build({ turns, engine });
  player.playFrom(turns[0], 0);
  await until(() => engine.pending() === 1);
  player.move('message', 1);
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Claude said:');
});

test('leaves out the user text when reading my messages is off', async () => {
  const engine = fakeEngine();
  const turns = [turn('user', ['Hi.']), turn('assistant', ['Hello.'])];
  const { player } = build({ turns, engine, settings: { readMine: false } });
  player.playAll();
  await until(isDone(player));
  assert.deepEqual(texts(engine), ['Claude said:', 'Hello.']);
});

test('waits at a streaming reply, then reads what it gained, then the end', async () => {
  const engine = fakeEngine();
  const reply = turn('assistant', ['First.'], { streaming: true });
  const { player, transcript } = build({ turns: [reply], engine });
  player.playAll();
  await until(() => player.view().state === 'waiting');
  assert.deepEqual(texts(engine), ['Claude said:']);

  reply.segments.push({ kind: 'text', group: ++groups, el: null, role: 'assistant', parts: [part('Second.')] });
  player.transcriptChanged();
  await until(() => player.view().state === 'waiting');
  assert.deepEqual(texts(engine), ['Claude said:', 'First.']);

  reply.streaming = false;
  transcript.turns = [reply];
  player.transcriptChanged();
  await until(isDone(player));
  assert.deepEqual(texts(engine), ['Claude said:', 'First.', 'Second.']);
});

test('starts a reply by itself once when auto-read is on, and only while it is being written', async () => {
  const engine = fakeEngine();
  const reply = turn('assistant', ['Hello.'], { streaming: true });
  const { player, transcript } = build({ turns: [turn('user', ['Hi.'])], engine, settings: { autoRead: true } });
  transcript.turns.push(reply);
  player.transcriptChanged();
  await until(() => player.view().state === 'waiting');
  assert.deepEqual(texts(engine), ['Claude said:']);

  reply.streaming = false;
  player.transcriptChanged();
  await until(isDone(player));
  assert.deepEqual(texts(engine), ['Claude said:', 'Hello.']);
  player.transcriptChanged();
  await settle();
  assert.equal(engine.calls.length, 2);
});

test('does not read the old replies of a chat that loads, even with auto-read on', async () => {
  const engine = fakeEngine();
  const { player, transcript } = build({ turns: [], engine, settings: { autoRead: true } });
  for (let i = 0; i < 3; i++) {
    transcript.turns.push(turn('user', [`Question ${i}.`]), turn('assistant', [`Answer ${i}.`]));
  }
  player.transcriptChanged();
  await settle();
  await settle();
  assert.equal(engine.calls.length, 0);
  assert.equal(player.view().state, 'idle');
});

test('a late end after stop does nothing', async () => {
  const engine = fakeEngine({ manual: true });
  const { player } = build({ turns: [turn('assistant', ['One.', 'Two.'])], engine, settings: { sayWho: false } });
  player.playAll();
  await until(() => engine.pending() === 1);
  player.stop();
  engine.lateEnd();
  await settle();
  await settle();
  assert.deepEqual(texts(engine), ['One.']);
  assert.equal(player.view().state, 'idle');
});

test('says that no voice is installed, and stops', async () => {
  const engine = fakeEngine({ voices: [] });
  const { player } = build({ turns: [turn('assistant', ['Hello.'])], engine });
  player.playAll();
  await until(() => player.view().notice === 'no-voice');
  assert.equal(player.view().state, 'idle');
  assert.deepEqual(texts(engine), []);
});

test('reads a language with no matching voice, and says so', async () => {
  const engine = fakeEngine({ voices: [DEFAULT_VOICES[0]] });
  const { player } = build({ turns: [turn('assistant', ['Ovo je tekst koji treba pročitati.'])], engine, settings: { sayWho: false } });
  player.playAll();
  await until(isDone(player));
  assert.equal(engine.calls[0].voice, 'Samantha');
  assert.equal(player.view().notice, 'no-match');
});

test('says that sound is blocked, and waits for a press', async () => {
  const engine = fakeEngine({ fail: (text, n) => (n === 1 ? 'not-allowed' : null) });
  const { player } = build({ turns: [turn('assistant', ['Hello.'])], engine, settings: { sayWho: false } });
  player.playAll();
  await until(() => player.view().state === 'paused');
  assert.equal(player.view().notice, 'blocked');
  assert.deepEqual(texts(engine), ['Hello.']);
});

test('a German message asks for a German voice', async () => {
  const engine = fakeEngine();
  const { player } = build({ turns: [turn('assistant', ['Hallo, wie geht es dir heute?'])], engine });
  player.playAll();
  await until(isDone(player));
  const german = engine.calls.filter((c) => c.text.includes('Hallo'));
  assert.equal(german.length, 1);
  assert.equal(german[0].voice, 'Anna');
  assert.equal(german[0].lang, 'de');
  assert.equal(engine.calls[0].text, 'Claude antwortet:');
  assert.equal(engine.calls[0].voice, 'Anna');
});

test('retries a sentence once when it fails, and reads it', async () => {
  const engine = fakeEngine({ fail: (text, n) => (text === 'First.' && n === 1 ? 'synthesis-failed' : null) });
  const { player } = build({ turns: [turn('assistant', ['First.', 'Second.'])], engine, settings: { sayWho: false } });
  player.playAll();
  await until(isDone(player));
  assert.deepEqual(texts(engine), ['First.', 'First.', 'Second.']);
});

test('moves on after a sentence fails twice', async () => {
  const engine = fakeEngine({ fail: (text) => (text === 'First.' ? 'synthesis-failed' : null) });
  const { player } = build({ turns: [turn('assistant', ['First.', 'Second.'])], engine, settings: { sayWho: false } });
  player.playAll();
  await until(isDone(player));
  assert.deepEqual(texts(engine), ['First.', 'First.', 'Second.']);
});

test('uses no waits when the tab is hidden', async () => {
  const engine = fakeEngine();
  const turns = [turn('user', ['One.', 'Two.']), turn('assistant', ['Three.'])];
  const { player, waits } = build({ turns, engine, hidden: true });
  player.playAll();
  await until(isDone(player));
  assert.deepEqual(waits, []);
  assert.deepEqual(texts(engine), ['You said:', 'One.', 'Two.', 'Claude said:', 'Three.']);
});

test('waits a quarter second between passages and half a second between messages', async () => {
  const engine = fakeEngine();
  const turns = [turn('user', ['One.', 'Two.']), turn('assistant', ['Three.'])];
  const { player, waits } = build({ turns, engine });
  player.playAll();
  await until(isDone(player));
  // Speaker to first passage, passage to passage, message to message, then speaker to passage.
  assert.deepEqual(waits, [250, 250, 500, 250]);
});

test('a message with its own sentences gives no waits between sentences', async () => {
  const engine = fakeEngine();
  const { player, waits } = build({ turns: [turn('assistant', ['Hello. How are you?'])], engine, settings: { sayWho: false } });
  player.playAll();
  await until(isDone(player));
  assert.deepEqual(waits, []);
});

test('finishes at the last message, with the done state', async () => {
  const engine = fakeEngine();
  const { player, views } = build({ turns: [turn('assistant', ['Only.'])], engine, settings: { sayWho: false } });
  player.playAll();
  await until(isDone(player));
  assert.equal(player.view().state, 'done');
  assert.ok(views.some((v) => v.state === 'playing'));
});

// ---- Corrections from review (Task 3b) ----

test('language is detected from the words of the chat only, not from the speaker or code lines', async () => {
  const engine = fakeEngine();
  const seen = [];
  const spy = async (text) => { seen.push(text); return detect(text); };
  const code = { kind: 'code', group: ++groups, el: null, role: 'assistant', parts: [], code: { text: 'def load():\n    pass', language: 'python' } };
  const reply = {
    role: 'assistant',
    print: '',
    el: null,
    streaming: false,
    segments: [
      { kind: 'speaker', group: ++groups, el: null, role: 'assistant', parts: [] },
      { kind: 'text', group: ++groups, el: null, role: 'assistant', parts: [part('Hallo, wie geht es dir heute?')] },
      code,
    ],
  };
  const { player } = build({ turns: [reply], engine, detect: spy });
  player.playAll();
  await until(isDone(player));
  assert.ok(seen.length >= 1);
  assert.equal(seen[0], 'Hallo, wie geht es dir heute?');
  assert.ok(seen.every((text) => !/said|Python|Claude|code/.test(text)), JSON.stringify(seen));
});

test('a long passage of our own words is not used for language detection', async () => {
  const engine = fakeEngine();
  const seen = [];
  const spy = async (text) => { seen.push(text); return detect(text); };
  const names = ['Ein sehr langer deutscher Dateiname mit vielen Buchstaben für den Test.pdf'];
  const note = { kind: 'note', group: ++groups, el: null, role: 'user', parts: [], noteKind: 'files', names };
  const reply = turn('assistant', ['Hallo, wie geht es dir heute?']);
  const { player } = build({ turns: [{ ...reply, segments: [...reply.segments, note] }], engine, detect: spy });
  player.playAll();
  await until(isDone(player));
  assert.ok(seen.every((text) => !/Attached|Dateiname/.test(text)), JSON.stringify(seen));
});

test('previous message skips a user message that is not read', async () => {
  const engine = fakeEngine({ manual: true });
  const turns = [turn('assistant', ['Hello.']), turn('user', ['Hi.']), turn('assistant', ['Bye.'])];
  const { player } = build({ turns, engine, settings: { readMine: false, sayWho: false } });
  player.playFrom(turns[2], 0);
  await until(() => engine.pending() === 1);
  player.move('message', -1);
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Hello.');
});

test('previous passage skips a user message that is not read', async () => {
  const engine = fakeEngine({ manual: true });
  const turns = [turn('assistant', ['One.']), turn('user', ['Hi.']), turn('assistant', ['Two.'])];
  const { player } = build({ turns, engine, settings: { readMine: false, sayWho: false } });
  player.playFrom(turns[2], 1);
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Two.');
  player.move('passage', -1);
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'One.');
});

test('table rows that are not read are skipped when moving by passage', async () => {
  const engine = fakeEngine({ manual: true });
  const table = tableTurn('assistant', ['Plan', 'Price'], [['Basic', '10'], ['Pro', '20']], { before: ['Intro.'], after: ['Outro.'] });
  const { player } = build({ turns: [table], engine, settings: { sayWho: false, tables: 'mention' } });
  player.playFrom(table, 1);
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Intro.');
  player.move('passage', 1);
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Table with 2 rows.');
  player.move('passage', 1);
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Outro.');
  player.move('passage', -1);
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Table with 2 rows.');
});

test('a replaced message does not end the reading; the one after it is still read', async () => {
  const engine = fakeEngine({ manual: true });
  const first = turn('assistant', ['One.', 'Two.']);
  const later = turn('assistant', ['Three.']);
  const { player, transcript } = build({ turns: [first, later], engine, settings: { sayWho: false } });
  player.playAll();
  await until(() => engine.pending() === 1);
  engine.end();
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Two.');
  transcript.turns = [turn('assistant', ['Replaced.']), later];
  engine.end();
  await until(() => engine.pending() === 1);
  assert.equal(engine.calls.at(-1).text, 'Three.');
  engine.end();
  await until(isDone(player));
});

test('a short reply with no sure language is read in the language of the chat', async () => {
  const engine = fakeEngine();
  // Chrome is sure only of the long German message; "Ja, gern." is too short for a sure answer.
  const unsure = async (text) => (/Hallo/.test(text) ? 'de' : null);
  const { player } = build({
    turns: [turn('assistant', ['Hallo, wie geht es dir heute?']), turn('assistant', ['Ja, gern.'])],
    engine,
    detect: unsure,
  });
  player.playAll();
  await until(isDone(player));
  assert.equal(engine.calls.find((c) => c.text === 'Ja, gern.').voice, 'Anna');
});

test('with no sure language and no earlier one, a short reply is read in English', async () => {
  const engine = fakeEngine();
  const { player } = build({ turns: [turn('assistant', ['Ja, gern.'])], engine, detect: async () => null });
  player.playAll();
  await until(isDone(player));
  assert.equal(engine.calls.find((c) => c.text === 'Ja, gern.').voice, 'Samantha');
});

test('a new chat does not keep the language of the one before', async () => {
  const engine = fakeEngine();
  const unsure = async (text) => (/Hallo/.test(text) ? 'de' : null);
  const { player, transcript } = build({ turns: [turn('assistant', ['Hallo, wie geht es dir heute?'])], engine, detect: unsure });
  player.playAll();
  await until(isDone(player));
  transcript.turns = [turn('assistant', ['Ja, gern.'])];
  player.newChat();
  player.playAll();
  await until(isDone(player));
  assert.equal(engine.calls.find((c) => c.text === 'Ja, gern.').voice, 'Samantha');
});

test('toggle from done starts again from the first message', async () => {
  const engine = fakeEngine();
  const { player } = build({ turns: [turn('user', ['Hi.']), turn('assistant', ['Hello.'])], engine, settings: { sayWho: false } });
  player.playAll();
  await until(isDone(player));
  const first = texts(engine);
  player.toggle();
  await until(isDone(player));
  assert.deepEqual(texts(engine), [...first, ...first]);
});

test('toggle from idle starts from the first message', async () => {
  const engine = fakeEngine();
  const { player } = build({ turns: [turn('assistant', ['Hello.'])], engine, settings: { sayWho: false } });
  assert.equal(player.view().state, 'idle');
  player.toggle();
  await until(isDone(player));
  assert.deepEqual(texts(engine), ['Hello.']);
});
