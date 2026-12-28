const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, browserOptions } = require('./browser');
const { claudePage } = require('./claude-page');

const SRC = path.join(__dirname, '..', 'extension', 'src');
const SCRIPTS = ['phrases', 'speech-text', 'math', 'code-block', 'page'].map((name) => path.join(SRC, `${name}.js`));
const LAYOUTS = ['current', 'older'];
const SETTINGS = { readMine: true, sayWho: true, code: 'describe', tables: 'rows' };

let browser;
let page;

test.before(async () => {
  browser = await chromium.launch({ ...browserOptions, args: ['--no-sandbox'] });
  page = await browser.newPage();
});

test.after(async () => {
  await browser.close();
});

// Opens the mock chat in one layout and loads the reader's scripts into it.
async function open(layout, turns, options = {}) {
  await page.setContent(claudePage({ layout, turns, ...options }));
  for (const file of SCRIPTS) await page.addScriptTag({ path: file });
}

// Every spoken segment in the chat, speaker included, as the player would say it.
const spoken = (settings = SETTINGS) => page.evaluate((s) => {
  const CR = globalThis.ChatReader;
  return CR.page.findTurns().flatMap(({ el, role }) => CR.page.readTurn(el, role))
    .map((segment) => CR.renderSegment(segment, 'en', s).text)
    .filter(Boolean);
}, settings);

// Registers the same test once per layout, so both page shapes are always covered.
function both(name, fn) {
  for (const layout of LAYOUTS) {
    test(`${name} (${layout} layout)`, () => fn(layout));
  }
}

both('reads headings and inline code, and drops the words that are not for the ear', async (layout) => {
  await open(layout, [{ role: 'assistant', html: '<h2>Plan</h2><p>Use <code>get_user</code>, e.g. now.</p>' }]);
  assert.deepEqual(await spoken(), ['Claude said:', 'Plan.', 'Use get user, for example now.']);
});

both('keeps list numbers and nested items', async (layout) => {
  await open(layout, [{ role: 'assistant', html: '<ol start="3"><li>Go<ul><li>Fast</li></ul></li><li>Stop</li></ol>' }]);
  assert.deepEqual(await spoken(), ['Claude said:', '3. Go.', 'Fast.', '4. Stop.']);
});

both('reads a table as a summary and then row by row', async (layout) => {
  const html = '<table><thead><tr><th>Plan</th><th>Price</th><th>Seats</th></tr></thead><tbody>'
    + '<tr><td>Basic</td><td>10</td><td>—</td></tr><tr><td>Pro</td><td>20</td><td>✅</td></tr></tbody></table>';
  await open(layout, [{ role: 'assistant', html }]);
  assert.deepEqual(await spoken(), [
    'Claude said:',
    'Table with 2 rows. Columns: Plan, Price and Seats.',
    'Basic. Price: 10; Seats: none.',
    'Pro. Price: 20; Seats: yes.',
  ]);
});

both('reads a two-column table as key and value', async (layout) => {
  const html = '<table><thead><tr><th>Key</th><th>Value</th></tr></thead><tbody><tr><td>A</td><td>1</td></tr></tbody></table>';
  await open(layout, [{ role: 'assistant', html }]);
  assert.deepEqual(await spoken(), ['Claude said:', 'Table with 1 row. Columns: Key and Value.', 'A: 1.']);
});

both('describes a code block by its label and skips the copy button', async (layout) => {
  const html = '<div><div><span>python</span><button>Copy</button></div><pre><code>def load():\n    pass</code></pre></div>';
  await open(layout, [{ role: 'assistant', html }]);
  assert.deepEqual(await spoken(), ['Claude said:', 'Python code, 2 lines. It defines load.']);
});

both('reads inline formulas as words', async (layout) => {
  const katex = '<span class="katex"><span class="katex-mathml"><math><semantics><mrow></mrow>'
    + '<annotation encoding="application/x-tex">x^2</annotation></semantics></math></span>'
    + '<span class="katex-html" aria-hidden="true"><span>x</span><span>2</span></span></span>';
  await open(layout, [{ role: 'assistant', html: `<p>So ${katex} holds</p>` }]);
  assert.deepEqual(await spoken(), ['Claude said:', 'So x squared holds.']);
});

both('does not read link chips', async (layout) => {
  await open(layout, [{ role: 'assistant', html: '<p>Paris is big.<a class="chip" href="#">Reuters</a> See <a href="#">docs</a></p>' }]);
  assert.deepEqual(await spoken(), ['Claude said:', 'Paris is big. See docs.']);
});

both('never reads hidden text, thought status, action buttons or the screen-reader heading', async (layout) => {
  const html = '<p>Shown</p><p hidden>Secret</p><p style="display:none">Gone</p>';
  await open(layout, [{ role: 'assistant', html }]);
  assert.deepEqual(await spoken(), ['Claude said:', 'Shown.']);
});

both('reads user text line by line, with code in backticks', async (layout) => {
  await open(layout, [{ role: 'user', html: 'Fix `a.js`\n- now' }]);
  assert.deepEqual(await spoken(), ['You said:', 'Fix a dot js.', 'now.']);
});

both('announces attached file names for a user message', async (layout) => {
  await open(layout, [{ role: 'user', html: 'Look', files: ['plan.pdf'] }]);
  assert.deepEqual(await spoken(), ['You said:', 'Attached: plan.pdf.', 'Look.']);
});

both('keeps the same message sent twice, in order', async (layout) => {
  await open(layout, [
    { role: 'user', html: 'continue' },
    { role: 'assistant', html: '<p>Going on.</p>' },
    { role: 'user', html: 'continue' },
  ]);
  assert.deepEqual(await spoken(), ['You said:', 'continue.', 'Claude said:', 'Going on.', 'You said:', 'continue.']);
});

both('leaves out the speaker and the user text when those are switched off', async (layout) => {
  await open(layout, [{ role: 'user', html: 'Hidden' }, { role: 'assistant', html: '<p>Shown</p>' }]);
  assert.deepEqual(await spoken({ ...SETTINGS, readMine: false, sayWho: false }), ['Shown.']);
});

both('reads only the mention of a table when tables are set to mention', async (layout) => {
  const html = '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>x</td><td>y</td></tr></tbody></table>';
  await open(layout, [{ role: 'assistant', html }]);
  assert.deepEqual(await spoken({ ...SETTINGS, tables: 'mention' }), ['Claude said:', 'Table with 1 row. Columns: A and B.']);
});

both('reports streaming from the attribute', async (layout) => {
  await open(layout, [{ role: 'assistant', html: '<p>Partly</p>', streaming: true }]);
  const flags = await page.evaluate(() => {
    const CR = globalThis.ChatReader;
    return CR.page.findTurns().map(({ el }) => CR.page.isStreaming(el));
  });
  assert.deepEqual(flags, [true]);
  await page.evaluate(() => {
    document.querySelectorAll('[data-is-streaming]').forEach((el) => el.setAttribute('data-is-streaming', 'false'));
  });
  assert.deepEqual(await page.evaluate(() => globalThis.ChatReader.page.findTurns().map(({ el }) => globalThis.ChatReader.page.isStreaming(el))), [false]);
});

both('finds the text the segment came from, so the page can highlight it', async (layout) => {
  await open(layout, [{ role: 'assistant', html: '<p>Use <code>get_user</code>, e.g. now.</p>' }]);
  const selected = await page.evaluate(() => {
    const CR = globalThis.ChatReader;
    const { el, role } = CR.page.findTurns()[0];
    const segment = CR.page.readTurn(el, role).find((s) => s.kind === 'text');
    const rendered = CR.renderSegment(segment, 'en', { readMine: true, sayWho: true, code: 'describe', tables: 'rows' });
    const from = rendered.text.indexOf('get user');
    const range = CR.locate(segment, rendered.map, from, from + 'get user'.length);
    return range ? range.toString() : null;
  });
  assert.equal(selected, 'get_user');
});

both('report shows structure and never chat text', async (layout) => {
  await open(layout, [{ role: 'user', html: 'Paris is the topic' }, { role: 'assistant', html: '<p>Paris again</p>' }]);
  const report = await page.evaluate(() => globalThis.ChatReader.page.report());
  assert.match(report, /assistant-message|font-claude-response|standard-markdown|user-message/);
  assert.doesNotMatch(report, /Paris/);
});

both('finds the element that scrolls the messages', async (layout) => {
  await open(layout, [{ role: 'user', html: 'Hi' }, { role: 'assistant', html: '<p>Hello</p>' }]);
  const isList = await page.evaluate(() => globalThis.ChatReader.page.scroller() === document.querySelector('.list'));
  assert.equal(isList, true);
});

both('numbers only the first block of a list item, and reads the other blocks on their own', async (layout) => {
  const html = '<ol><li><p>One.</p><p>Two.</p><pre><code>def load():\n    pass</code></pre></li></ol>';
  await open(layout, [{ role: 'assistant', html }]);
  assert.deepEqual(await spoken(), ['Claude said:', '1. One.', 'Two.', 'Code, 2 lines. It defines load.']);
});

both('reads each paragraph of a user message on its own', async (layout) => {
  await open(layout, [{ role: 'user', html: '<p>Hello</p><p>World</p>' }]);
  assert.deepEqual(await spoken(), ['You said:', 'Hello.', 'World.']);
});

both('starts a new line at a line break in a user message', async (layout) => {
  await open(layout, [{ role: 'user', html: 'Hello<br>World' }]);
  assert.deepEqual(await spoken(), ['You said:', 'Hello.', 'World.']);
});

both('leaves out hidden text and buttons in a user message', async (layout) => {
  await open(layout, [{ role: 'user', html: 'Hello<button>Show more</button><span hidden>Secret</span>' }]);
  assert.deepEqual(await spoken(), ['You said:', 'Hello.']);
});

both('reads a user message with a list block by block', async (layout) => {
  await open(layout, [{ role: 'user', html: '<p>See</p><ul><li>one</li></ul>' }]);
  assert.deepEqual(await spoken(), ['You said:', 'See.', 'one.']);
});

both('does not pick a wrapper that only scrolls sideways', async (layout) => {
  const turns = Array.from({ length: 40 }, (_, i) => ({ role: 'assistant', html: `<p>Part ${i}. ${'Some text. '.repeat(30)}</p>` }));
  await open(layout, turns);
  const isList = await page.evaluate(() => {
    const target = document.querySelector('[data-testid="transcript-list"]') ?? document.querySelector('.sizer');
    const wrap = document.createElement('div');
    wrap.style.overflowX = 'auto';
    target.before(wrap);
    wrap.append(target);
    return globalThis.ChatReader.page.scroller() === document.querySelector('.list');
  });
  assert.equal(isList, true);
});
