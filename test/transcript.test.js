const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, browserOptions } = require('./browser');
const { claudePage } = require('./claude-page');

const SRC = path.join(__dirname, '..', 'extension', 'src');
const SCRIPTS = ['phrases', 'speech-text', 'math', 'code-block', 'page', 'transcript'].map((name) => path.join(SRC, `${name}.js`));
const LAYOUTS = ['current', 'older'];

let browser;
let page;

test.before(async () => {
  browser = await chromium.launch({ ...browserOptions, args: ['--no-sandbox'] });
  page = await browser.newPage({ viewport: { width: 1000, height: 720 } });
});

test.after(async () => {
  await browser.close();
});

// Opens the mock chat, loads the reader, and creates one Transcript as window.tr.
async function open(layout, turns, virtual = false) {
  await page.setContent(claudePage({ layout, turns, virtual }));
  for (const file of SCRIPTS) await page.addScriptTag({ path: file });
  await page.evaluate(() => {
    window.tr = new globalThis.ChatReader.Transcript();
  });
}

// The turn texts in conversation order, as the transcript stored them.
const prints = () => page.evaluate(() => window.tr.turns.map((turn) => turn.print));

function both(name, fn) {
  for (const layout of LAYOUTS) {
    test(`${name} (${layout} layout)`, () => fn(layout));
  }
}

// Long enough that the mock keeps only a few rows mounted at a time.
const longTurns = (count) => Array.from({ length: count }, (_, i) => ({
  role: 'assistant',
  html: `<p>Turn ${i}. ${'lorem ipsum dolor sit amet '.repeat(20)}</p>`,
}));

both('keeps every message of a short chat without scrolling', async (layout) => {
  const turns = Array.from({ length: 5 }, (_, i) => ({ role: 'assistant', html: `<p>Message ${i}</p>` }));
  await open(layout, turns);
  await page.evaluate(() => window.tr.collectAll({ from: 'top' }));
  const texts = await prints();
  assert.equal(texts.length, 5);
  assert.deepEqual(texts.map((t) => t.match(/Message (\d)/)[1]), ['0', '1', '2', '3', '4']);
  assert.equal(await page.evaluate(() => document.querySelector('.list').scrollTop), 0);
});

both('collects a long virtual chat in order and returns to the top', async (layout) => {
  await open(layout, longTurns(40), true);
  const mountedBefore = await page.evaluate(() => document.querySelectorAll('[data-testid="transcript-row"], [data-test-render-count]').length);
  assert.ok(mountedBefore < 40, `only some rows should be mounted, found ${mountedBefore}`);
  await page.evaluate(() => window.tr.collectAll({ from: 'top' }));
  const order = (await prints()).map((t) => Number(t.match(/Turn (\d+)\./)[1]));
  assert.deepEqual(order, Array.from({ length: 40 }, (_, i) => i));
  assert.equal(await page.evaluate(() => document.querySelector('.list').scrollTop), 0);
});

both('keeps two identical messages sent in a row', async (layout) => {
  const turns = longTurns(40);
  turns[5] = { role: 'user', html: 'continue' };
  turns[25] = { role: 'user', html: 'continue' };
  await open(layout, turns, true);
  await page.evaluate(() => window.tr.collectAll({ from: 'top' }));
  const continues = (await prints()).filter((t) => t === 'user|continue');
  assert.equal(continues.length, 2);
  assert.equal((await prints()).length, 40);
});

both('keeps the same turn object when Claude redraws a message', async (layout) => {
  const turns = Array.from({ length: 4 }, (_, i) => ({ role: 'assistant', html: `<p>Reply ${i}</p>` }));
  await open(layout, turns);
  await page.evaluate(() => window.tr.sync());
  const result = await page.evaluate(() => {
    const before = window.tr.turns[2];
    window.mock.redraw(2);
    window.tr.sync();
    return {
      same: window.tr.turns[2] === before,
      connected: window.tr.turns[2].el.isConnected,
      count: window.tr.turns.length,
    };
  });
  assert.deepEqual(result, { same: true, connected: true, count: 4 });
});

both('adds one turn when Claude adds a message', async (layout) => {
  await open(layout, [{ role: 'user', html: 'Hi' }]);
  await page.evaluate(() => window.tr.sync());
  await page.evaluate(() => {
    window.mock.addTurn({ role: 'assistant', html: '<p>Hello there</p>' });
    window.tr.sync();
  });
  const texts = await prints();
  assert.equal(texts.length, 2);
  assert.match(texts[1], /Hello there/);
});

both('updates a streaming reply without adding a turn', async (layout) => {
  const turns = [{ role: 'user', html: 'Hi' }, { role: 'assistant', html: '<p>Start</p>', streaming: true }];
  await open(layout, turns);
  await page.evaluate(() => window.tr.sync());
  await page.evaluate(() => {
    window.mock.setHtml(1, '<p>Start and more</p>');
    window.tr.sync();
  });
  const texts = await prints();
  assert.equal(texts.length, 2);
  assert.match(texts[1], /Start and more/);
});

both('scrolls back to a turn that is not on the page', async (layout) => {
  await open(layout, longTurns(40), true);
  await page.evaluate(() => window.tr.collectAll({ from: 'top' }));
  await page.evaluate(() => {
    const list = document.querySelector('.list');
    list.scrollTop = list.scrollHeight;
    list.dispatchEvent(new Event('scroll'));
  });
  await page.waitForTimeout(300);
  const found = await page.evaluate(async () => {
    window.tr.sync();
    const element = await window.tr.reveal(window.tr.turns[0]);
    return element !== null && element.isConnected;
  });
  assert.equal(found, true);
});

// Scrolls the chat in steps until a message containing the text is on the page.
const scrollUntil = (text) => page.evaluate(async (wanted) => {
  const list = document.querySelector('.list');
  for (let y = 0; y <= list.scrollHeight; y += 200) {
    list.scrollTop = y;
    list.dispatchEvent(new Event('scroll'));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const mounted = [...document.querySelectorAll('[data-testid="transcript-row"], [data-test-render-count]')];
    if (mounted.some((el) => el.textContent.includes(wanted))) return true;
  }
  return false;
}, text);

both('ignores status and button text when telling whether a message is the same', async (layout) => {
  await open(layout, longTurns(40), true);
  await page.evaluate(() => window.tr.collectAll({ from: 'top' }));
  await page.evaluate(() => {
    window.before = [...window.tr.turns];
    window.mock.setChrome(30, { status: 'Thought for 13s', actions: 'Copied' });
  });
  assert.equal(await scrollUntil('Turn 30.'), true);
  const result = await page.evaluate(() => {
    window.tr.sync();
    return { count: window.tr.turns.length, same: window.tr.turns.every((turn, i) => turn === window.before[i]) };
  });
  assert.deepEqual(result, { count: 40, same: true });
});

both('keeps the rest of a long chat when one message in the middle changes', async (layout) => {
  await open(layout, longTurns(40), true);
  await page.evaluate(() => window.tr.collectAll({ from: 'top' }));
  await page.evaluate(() => window.mock.setHtml(20, '<p>Turn 20, edited.</p>'));
  assert.equal(await scrollUntil('edited'), true);
  await page.evaluate(() => window.tr.sync());
  const result = await page.evaluate(() => ({
    count: window.tr.turns.length,
    edited: window.tr.turns[20].print.includes('edited'),
  }));
  assert.deepEqual(result, { count: 40, edited: true });
});

both('ends with three when the last two of four messages become one', async (layout) => {
  const turns = Array.from({ length: 4 }, (_, i) => ({ role: 'assistant', html: `<p>Message ${i}</p>` }));
  await open(layout, turns);
  await page.evaluate(() => window.tr.sync());
  await page.evaluate(() => {
    window.mock.replaceTail(2, [{ role: 'assistant', html: '<p>Replaced</p>' }]);
    window.tr.sync();
  });
  const texts = await prints();
  assert.equal(texts.length, 3);
  assert.match(texts[2], /Replaced/);
});

both('collects from the middle, then fills in the earlier messages in order', async (layout) => {
  await open(layout, longTurns(40), true);
  assert.equal(await scrollUntil('Turn 20.'), true);
  await page.evaluate(() => window.tr.collectAll({ from: 'here' }));
  await page.evaluate(async () => {
    const list = document.querySelector('.list');
    while (list.scrollTop > 0) {
      list.scrollTop = Math.max(0, list.scrollTop - 500);
      list.dispatchEvent(new Event('scroll'));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      window.tr.sync();
    }
    window.tr.sync();
  });
  const order = (await prints()).map((t) => Number(t.match(/Turn (\d+)\./)[1]));
  assert.deepEqual(order, Array.from({ length: 40 }, (_, i) => i));
});

both('goes back to where it started after collecting from the top, and reveals both ends', async (layout) => {
  await open(layout, longTurns(200), true);
  // Measure every row once, so the bottom is the same position every time it is reached.
  await page.evaluate(() => window.tr.collectAll({ from: 'top' }));
  await page.evaluate(() => {
    const list = document.querySelector('.list');
    list.scrollTop = list.scrollHeight;
    list.dispatchEvent(new Event('scroll'));
  });
  await page.waitForTimeout(300);
  const start = await page.evaluate(() => document.querySelector('.list').scrollTop);
  await page.evaluate(() => window.tr.collectAll({ from: 'top' }));
  assert.equal(await page.evaluate(() => document.querySelector('.list').scrollTop), start);
  const result = await page.evaluate(async () => {
    // Checked straight after each reveal, because scrolling to the other end unmounts the first.
    const last = await window.tr.reveal(window.tr.turns[199]);
    const lastOk = last?.isConnected === true;
    const first = await window.tr.reveal(window.tr.turns[0]);
    return { count: window.tr.turns.length, last: lastOk, first: first?.isConnected === true };
  });
  assert.deepEqual(result, { count: 200, last: true, first: true });
});
