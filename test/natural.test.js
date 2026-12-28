// The extension exactly as it is installed, with the real voice model, in a real browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium, browserOptions } = require('./browser');
const { claudePage } = require('./claude-page');

const EXTENSION = path.join(__dirname, '..', 'extension');

test('the natural voice reads a chat to the end and marks its words, and nothing leaves the computer', { timeout: 240000 }, async (t) => {
  const context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'chat-reader-profile-')), {
    ...browserOptions,
    headless: true,
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
  t.after(() => context.close());
  const requests = [];
  context.on('request', (r) => { if (!/^(chrome-extension|blob|data):|^https:\/\/claude\.ai\//.test(r.url())) requests.push(r.url()); });
  const turns = [{ role: 'user', html: '<p>Is it ready?</p>' }, { role: 'assistant', html: '<p>Yes, it is ready now.</p>' }];
  await context.route('https://claude.ai/**', (r) => r.fulfill({ contentType: 'text/html', body: claudePage({ turns }) }));
  const page = await context.newPage();
  await page.goto('https://claude.ai/chat/a');
  await page.evaluate(() => {
    window.marked = [];
    setInterval(() => {
      const word = document.querySelector('chat-reader-panel')?.shadowRoot.querySelector('.sentence mark, .sentence .word')?.textContent;
      if (word && window.marked.at(-1) !== word) window.marked.push(word);
    }, 10);
  });
  await page.locator('chat-reader-panel .launcher').click();
  await page.getByRole('button', { name: 'Read the whole chat' }).click();
  await page.getByText('End of the chat.').waitFor({ timeout: 200000 });
  const marked = await page.evaluate(() => window.marked);
  for (const word of ['ready?', 'Claude', 'Yes,', 'now.']) assert.ok(marked.includes(word), `${word} in ${marked}`);
  assert.equal(await page.getByText('could not start').count(), 0);
  assert.deepEqual(requests, []);
});
