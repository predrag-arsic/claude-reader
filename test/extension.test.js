// Loads the real unpacked extension in Chrome (from a temporary copy with the speech double first)
// and checks what is spoken and what is on the screen. Claude's page is served from a mock.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium, browserOptions } = require('./browser');
const { claudePage } = require('./claude-page');

const EXTENSION = path.join(__dirname, '..', 'extension');
const SHOTS = path.join(__dirname, 'shots');
const VIEWPORT = { width: 1100, height: 820 };
const NOTHING_FOUND = 'No messages found. Open a chat, or copy a page report so this can be fixed.';

// A copy of the extension with the speech double as the first content script.
function copyExtension() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-reader-ext-'));
  fs.cpSync(EXTENSION, dir, { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'fake-speech.js'), path.join(dir, 'fake-speech.js'));
  const manifestPath = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  // These tests use the simulated system voices; the natural ones have tests of their own.
  const scripts = manifest.content_scripts[0].js.filter((file) => file !== 'src/natural.js');
  manifest.content_scripts[0].js = ['fake-speech.js', ...scripts];
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return dir;
}

const EXTENSION_COPY = copyExtension();

// Plain English with words instead of numbers: the language detector calls numbered lists Japanese.
const NAMES = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet',
  'kilo', 'lima', 'mike', 'november', 'oscar'];
const ORDINALS = ['one', 'two', 'three'];
const question = (i) => `What is ${NAMES[i]} about?`;
const point = (i, part) => `Point ${ORDINALS[part - 1]} of answer ${NAMES[i]} is clear and simple.`;

// A chat of n question and answer pairs. Each answer has several paragraphs, so the page is tall.
function chat(pairs) {
  const turns = [];
  for (let i = 0; i < pairs; i++) {
    turns.push({ role: 'user', html: `<p>${question(i)}</p>` });
    const paragraphs = [1, 2, 3].map((part) => `<p>${point(i, part)}</p>`).join('');
    turns.push({ role: 'assistant', html: paragraphs });
  }
  return turns;
}

// What the reader says for chat(pairs), in order, with the default settings.
function spokenFor(pairs, from = 0) {
  const said = [];
  for (let i = from; i < pairs; i++) {
    said.push('You said:', question(i), 'Claude said:');
    for (let part = 1; part <= 3; part++) said.push(point(i, part));
  }
  return said;
}

// ---- Harness ----

async function openChat(t, { turns = [], layout = 'current', virtual = true, dark = false, route = null } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-reader-profile-'));
  const context = await chromium.launchPersistentContext(profile, {
    ...browserOptions,
    headless: true,
    viewport: VIEWPORT,
    args: [
      `--disable-extensions-except=${EXTENSION_COPY}`,
      `--load-extension=${EXTENSION_COPY}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });
  t.after(() => context.close());

  let html = route ?? claudePage({ layout, turns, virtual });
  if (dark) html = html.replace('</head>', '<style>html, body { background: #15181f; color: #eef1f6; }</style></head>');
  await context.route('https://claude.ai/**', (r) => {
    if (r.request().resourceType() === 'document') {
      return r.fulfill({ status: 200, contentType: 'text/html', body: html });
    }
    return r.fulfill({ status: 204, body: '' });
  });

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(`page: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  t.after(() => assert.deepEqual(errors, [], 'page or console errors'));
  await page.goto('https://claude.ai/chat/abc');
  await page.locator('chat-reader-panel').waitFor({ state: 'attached' });
  return { context, page, errors };
}

const panel = (page) => page.locator('chat-reader-panel');
const button = (page, name) => panel(page).getByRole('button', { name });
const spoken = (page) => page.evaluate(() => JSON.parse(document.documentElement.dataset.spoken || '[]'));

async function openPanel(page) {
  const launcher = button(page, 'Open Chat Reader for Claude');
  if (await launcher.isVisible()) await launcher.click();
}

async function waitForEnd(page, timeout = 60000) {
  await panel(page).getByText('End of the chat.').waitFor({ state: 'visible', timeout });
}

// ---- Tests ----

test('one player appears, as a round button that opens the panel', { timeout: 60000 }, async (t) => {
  const { page } = await openChat(t, { turns: chat(1) });
  assert.equal(await page.locator('chat-reader-panel').count(), 1);
  await button(page, 'Open Chat Reader for Claude').waitFor({ state: 'visible' });
  await openPanel(page);
  await button(page, 'Read the whole chat').waitFor({ state: 'visible' });
  await button(page, 'From here').waitFor({ state: 'visible' });
  await button(page, 'Last reply').waitFor({ state: 'visible' });
});

test('Read the whole chat speaks a 30-turn virtual chat in full and in order', { timeout: 120000 }, async (t) => {
  const { page, errors } = await openChat(t, { turns: chat(15), virtual: true });
  await openPanel(page);
  await button(page, 'Read the whole chat').click();
  await waitForEnd(page);
  assert.deepEqual(await spoken(page), spokenFor(15));
  assert.deepEqual(errors, []);
});

test('both highlights are on the page while reading, and they match what is spoken', { timeout: 120000 }, async (t) => {
  const { page } = await openChat(t, { turns: chat(6), virtual: true });
  await openPanel(page);
  await button(page, 'Read the whole chat').click();
  await page.waitForFunction(() => CSS.highlights.has('chat-reader-sentence') && CSS.highlights.has('chat-reader-word'));
  const pair = await page.evaluate(() => {
    const text = (name) => [...CSS.highlights.get(name)].map((range) => range.toString()).join('');
    return { sentence: text('chat-reader-sentence'), word: text('chat-reader-word') };
  });
  assert.ok(pair.sentence.length > 0 && pair.word.length > 0, JSON.stringify(pair));
  assert.ok(pair.sentence.includes(pair.word), `"${pair.word}" is in "${pair.sentence}"`);
  await waitForEnd(page);
});

test('pause stops speech, and continue resumes it', { timeout: 120000 }, async (t) => {
  const { page } = await openChat(t, { turns: chat(6), virtual: true });
  await openPanel(page);
  await button(page, 'Read the whole chat').click();
  await page.waitForFunction(() => JSON.parse(document.documentElement.dataset.spoken || '[]').length >= 3);
  await button(page, 'Pause').click();
  await button(page, 'Continue').waitFor({ state: 'visible' });
  await page.waitForTimeout(300);
  const paused = (await spoken(page)).length;
  await page.waitForTimeout(600);
  assert.equal((await spoken(page)).length, paused);
  await button(page, 'Continue').click();
  await page.waitForFunction((count) => JSON.parse(document.documentElement.dataset.spoken || '[]').length > count, paused);
  await waitForEnd(page);
  assert.deepEqual(await spoken(page), spokenFor(6));
});

test('Last reply speaks only the newest reply, after scrolling to the end', { timeout: 120000 }, async (t) => {
  const { page } = await openChat(t, { turns: chat(15), virtual: true });
  await openPanel(page);
  await button(page, 'Last reply').click();
  await waitForEnd(page);
  assert.deepEqual(await spoken(page), ['Claude said:', point(14, 1), point(14, 2), point(14, 3)]);
});

test('From here starts at the first passage on screen, not at the top', { timeout: 120000 }, async (t) => {
  const { page } = await openChat(t, { turns: chat(15), virtual: true });
  // Scrolls in steps, as a person would, so the page mounts the rows on the way.
  await page.evaluate(async () => {
    const list = document.querySelector('.list');
    const target = Math.floor(list.scrollHeight / 2);
    for (let y = 0; y < target; y += 300) {
      list.scrollTop = y;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    list.scrollTop = target;
  });
  // The page redraws its rows as they appear; wait until the height stops changing.
  await page.waitForFunction(() => new Promise((resolve) => {
    const list = document.querySelector('.list');
    const first = list.scrollHeight;
    setTimeout(() => resolve(list.scrollHeight === first), 400);
  }));
  // The first paragraph whose bottom is below the top of the list, and who said it.
  const first = await page.evaluate(() => {
    const top = document.querySelector('.list').getBoundingClientRect().top;
    const p = [...document.querySelectorAll('.list p')].find((el) => el.getBoundingClientRect().bottom > top);
    const message = p.closest('[data-testid="user-message"], [data-testid="assistant-message"]');
    const speaker = message.matches('[data-testid="user-message"]') ? 'You said:' : 'Claude said:';
    // The name is said only when the passage is the first of its message.
    const isFirst = message.querySelector('p') === p;
    return { said: isFirst ? [speaker, p.textContent] : [p.textContent] };
  });
  await openPanel(page);
  await button(page, 'From here').click();
  await waitForEnd(page);
  const said = await spoken(page);
  assert.deepEqual(said.slice(0, first.said.length), first.said);
  assert.ok(said.includes(point(14, 3)), 'reads to the end');
  assert.ok(!said.includes(question(0)), 'does not start at the top');
});

test('settings survive a reload', { timeout: 60000 }, async (t) => {
  const { page } = await openChat(t, { turns: chat(40), virtual: true });
  await openPanel(page);
  await button(page, 'Read the whole chat').click();
  await page.waitForFunction(() => JSON.parse(document.documentElement.dataset.spoken || '[]').length >= 2);
  // Speed is set in the reading controls, so it is changed while reading.
  const speed = panel(page).getByRole('slider', { name: 'Speed' });
  await speed.evaluate((el) => { el.value = '1.5'; el.dispatchEvent(new Event('change')); });
  await button(page, 'Settings').click();
  await panel(page).getByRole('checkbox', { name: 'Read new replies automatically' }).check();
  await page.waitForTimeout(300);

  await page.reload();
  await page.locator('chat-reader-panel').waitFor({ state: 'attached' });
  await openPanel(page);
  await button(page, 'Read the whole chat').click();
  await speed.waitFor({ state: 'visible' });
  assert.equal(await speed.inputValue(), '1.5');
  await button(page, 'Settings').click();
  assert.equal(await panel(page).getByRole('checkbox', { name: 'Read new replies automatically' }).isChecked(), true);
});

test('the speed slider keeps its value and focus while the words are updated', { timeout: 120000 }, async (t) => {
  const { page } = await openChat(t, { turns: chat(40), virtual: true });
  await openPanel(page);
  await button(page, 'Read the whole chat').click();
  await page.waitForFunction(() => JSON.parse(document.documentElement.dataset.spoken || '[]').length >= 3);
  const speed = panel(page).getByRole('slider', { name: 'Speed' });
  await speed.focus();
  await speed.evaluate((el) => { el.value = '1.5'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  const count = (await spoken(page)).length;
  await page.waitForFunction((n) => JSON.parse(document.documentElement.dataset.spoken || '[]').length >= n + 4, count);
  assert.equal(await speed.inputValue(), '1.5');
  assert.equal(await speed.evaluate((el) => el.getRootNode().activeElement === el), true, 'the slider lost its focus');
  await button(page, 'Stop').click();
});

test('an empty page says that nothing was found', { timeout: 60000 }, async (t) => {
  const { page } = await openChat(t, { turns: [] });
  await openPanel(page);
  await button(page, 'Read the whole chat').click();
  await panel(page).getByText(NOTHING_FOUND).waitFor({ state: 'visible' });
  assert.deepEqual(await spoken(page), []);
});

test('changing the chat stops reading', { timeout: 120000 }, async (t) => {
  const { page } = await openChat(t, { turns: chat(15), virtual: true });
  await openPanel(page);
  await button(page, 'Read the whole chat').click();
  await page.waitForFunction(() => JSON.parse(document.documentElement.dataset.spoken || '[]').length >= 2);
  await page.evaluate(() => {
    history.pushState({}, '', '/chat/another');
    window.mock.addTurn({ role: 'user', html: '<p>New message.</p>' });
  });
  await button(page, 'Read the whole chat').waitFor({ state: 'visible' });
  const after = (await spoken(page)).length;
  await page.waitForTimeout(600);
  const said = await spoken(page);
  assert.equal(said.length, after);
  assert.ok(!said.includes('New message.'));
});

test('injecting the content scripts again leaves one player', { timeout: 60000 }, async (t) => {
  const { context, page } = await openChat(t, { turns: chat(1) });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10000 });
  await worker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'https://claude.ai/*' });
    const { js } = chrome.runtime.getManifest().content_scripts[0];
    for (const tab of tabs) await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: js });
  });
  await page.waitForTimeout(300);
  assert.equal(await page.locator('chat-reader-panel').count(), 1);
  await openPanel(page);
  await button(page, 'Read the whole chat').waitFor({ state: 'visible' });
});

test('keys pressed in the panel do not reach the page', { timeout: 60000 }, async (t) => {
  const { page } = await openChat(t, { turns: chat(1) });
  await page.evaluate(() => {
    window.__keys = [];
    document.addEventListener('keydown', (event) => window.__keys.push(event.key));
  });
  await openPanel(page);
  await button(page, 'Settings').click();
  await button(page, 'Settings').focus();
  await page.keyboard.press('a');
  assert.deepEqual(await page.evaluate(() => window.__keys), []);
  await page.mouse.click(10, 400);
  await page.keyboard.press('a');
  assert.deepEqual(await page.evaluate(() => window.__keys), ['a']);
});

test('the player is above the page and clear of the send button', { timeout: 60000 }, async (t) => {
  const { page } = await openChat(t, { turns: chat(1) });
  // A page element with a high z-index over the lower right corner must not cover the player.
  await page.evaluate(() => {
    const cover = document.createElement('div');
    cover.id = 'cover';
    cover.style.cssText = 'position:fixed;right:0;bottom:0;width:360px;height:260px;z-index:1000;background:red';
    document.body.append(cover);
  });
  const hitAt = (box) => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.localName, {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  });
  const launcher = await button(page, 'Open Chat Reader for Claude').boundingBox();
  assert.equal(Math.round(VIEWPORT.height - (launcher.y + launcher.height)), 104, 'launcher sits 104px from the bottom');
  assert.equal(await hitAt(launcher), 'chat-reader-panel');

  await openPanel(page);
  const read = await button(page, 'Read the whole chat').boundingBox();
  assert.equal(await hitAt(read), 'chat-reader-panel', 'the open panel is not covered either');
});

test('a hand scroll is not pulled back for six seconds, then the reader follows again', { timeout: 120000 }, async (t) => {
  const { page } = await openChat(t, { turns: chat(40), virtual: true });
  await openPanel(page);
  await button(page, 'Read the whole chat').click();
  // Far enough down that the passage being read is outside the rows the mock keeps mounted.
  await page.waitForFunction(() => JSON.parse(document.documentElement.dataset.spoken || '[]').length >= 40);
  // A wheel turn far up the chat: the passage being read is taken off the page.
  await page.evaluate(() => {
    window.dispatchEvent(new Event('wheel'));
    document.querySelector('.list').scrollTop = 0;
  });
  const position = () => page.evaluate(() => document.querySelector('.list').scrollTop);
  await page.waitForTimeout(4000);
  assert.ok((await position()) < 2, 'the list was pulled back while the hand scroll was being respected');
  await page.waitForTimeout(3500);
  assert.ok((await position()) > 100, 'the reader does not follow again after six seconds');
  await button(page, 'Pause').click();
});

test('a new start silences the reading that was going on, while the chat is collected', { timeout: 120000 }, async (t) => {
  const { context, page } = await openChat(t, { turns: chat(40), virtual: true });
  await openPanel(page);
  await button(page, 'Read the whole chat').click();
  await page.waitForFunction(() => JSON.parse(document.documentElement.dataset.spoken || '[]').length >= 6);
  // Only "Read aloud from here" can start while the panel is reading; it collects before it speaks.
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10000 });
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://claude.ai/*' });
    await chrome.tabs.sendMessage(tab.id, { type: 'from-here' });
  });
  const before = (await spoken(page)).length;
  // One look at the page, taken in a single step, so the notice and the rest belong to the same moment.
  const look = () => page.evaluate(() => {
    const root = document.querySelector('chat-reader-panel').shadowRoot;
    const pause = [...root.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Pause');
    return {
      collecting: root.querySelector('.notice').textContent === 'Collecting the conversation…',
      pauseShown: Boolean(pause?.getClientRects().length),
      highlighted: CSS.highlights.has('chat-reader-sentence'),
      spoken: JSON.parse(document.documentElement.dataset.spoken || '[]').length,
    };
  });
  // Every look while the chat is collected finds the old reading stopped: no Pause, no highlight, no speech.
  let checks = 0;
  for (let i = 0; i < 100; i++) {
    const now = await look();
    if (!now.collecting) break;
    checks++;
    assert.equal(now.pauseShown, false, 'the old reading is still on screen while the new start collects');
    assert.equal(now.highlighted, false, 'the old sentence is still highlighted');
    assert.equal(now.spoken, before, 'the old reading went on while the new start collected');
    await page.waitForTimeout(30);
  }
  assert.ok(checks >= 5, `collecting was too quick to check (${checks} looks)`);
});

test('while the chat is collected, Stop is offered and the start buttons are off', { timeout: 120000 }, async (t) => {
  const { page } = await openChat(t, { turns: chat(40), virtual: true });
  await openPanel(page);
  await button(page, 'Read the whole chat').click();
  await panel(page).getByText('Collecting the conversation…').waitFor({ state: 'visible' });
  for (const name of ['Read the whole chat', 'From here', 'Last reply']) {
    assert.equal(await button(page, name).isDisabled(), true, `${name} is off while collecting`);
  }
  await button(page, 'Stop').click();
  await panel(page).getByText('Collecting the conversation…').waitFor({ state: 'hidden' });
  await page.waitForTimeout(500);
  assert.deepEqual(await spoken(page), [], 'nothing is read after Stop');
  assert.equal(await button(page, 'Read the whole chat').isDisabled(), false, 'the start buttons come back after Stop');
});

test('copying the page report says so, and copies no chat text', { timeout: 60000 }, async (t) => {
  const { context, page } = await openChat(t, { turns: chat(2) });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://claude.ai' });
  await openPanel(page);
  await button(page, 'Settings').click();
  await button(page, 'Copy page report').click();
  await panel(page).getByRole('button', { name: 'Copied' }).waitFor({ state: 'visible' });
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(clip.includes('turns found'), 'the report is on the clipboard');
  assert.ok(!clip.includes('alpha'), 'no chat text is on the clipboard');
  await panel(page).getByRole('button', { name: 'Copy page report' }).waitFor({ state: 'visible', timeout: 5000 });
});

// Chrome gives no way to read a ::highlight style back, so the stylesheet itself is checked.
test('the reading highlight is strong enough on a dark page', () => {
  const css = fs.readFileSync(path.join(EXTENSION, 'highlight.css'), 'utf8');
  const colour = (name) => {
    const match = css.match(new RegExp(`::highlight\\(${name}\\)\\s*\\{\\s*background-color:\\s*rgb\\(([^)]*)\\)`));
    assert.ok(match, `${name} has a background colour`);
    return match[1].replace(/\s+/g, ' ');
  };
  assert.equal(colour('chat-reader-sentence'), '80 140 255 / 0.28');
  assert.equal(colour('chat-reader-word'), '80 140 255 / 0.55');
});

test('Read aloud from here starts at the paragraph that was right-clicked', { timeout: 120000 }, async (t) => {
  const { context, page } = await openChat(t, { turns: chat(15), virtual: true });
  await openPanel(page);
  // Brings the middle of the chat onto the page, as the mock mounts only the rows near the viewport.
  await page.evaluate(async () => {
    const list = document.querySelector('.list');
    for (let y = 0; y < 2000; y += 300) {
      list.scrollTop = y;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    list.scrollTop = 2000;
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const p = [...document.querySelectorAll('[data-testid="assistant-message"] p')]
      .find((el) => el.textContent.startsWith('Point two of answer golf'));
    p.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10000 });
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://claude.ai/*' });
    await chrome.tabs.sendMessage(tab.id, { type: 'from-here' });
  });
  await waitForEnd(page);
  assert.deepEqual(await spoken(page), [point(6, 2), point(6, 3), ...spokenFor(15, 7)]);
});

test('a Claude tab that gets the player twice, CSS and script, still has one working player', { timeout: 60000 }, async (t) => {
  const { context, page } = await openChat(t, { turns: chat(1) });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10000 });
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://claude.ai/*' });
    const { js, css } = chrome.runtime.getManifest().content_scripts[0];
    for (let i = 0; i < 2; i++) {
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: css });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: js });
    }
  });
  await page.waitForTimeout(300);
  assert.equal(await page.locator('chat-reader-panel').count(), 1);
  await openPanel(page);
  await button(page, 'Read the whole chat').click();
  await waitForEnd(page);
  assert.deepEqual(await spoken(page), spokenFor(1));
});

test('screenshots of the player in light and dark', { timeout: 180000 }, async (t) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const dark of [false, true]) {
    const name = dark ? 'dark' : 'light';
    const { page } = await openChat(t, { turns: chat(6), virtual: true, dark });
    await openPanel(page);
    await button(page, 'Read the whole chat').waitFor({ state: 'visible' });
    await page.screenshot({ path: path.join(SHOTS, `${name}-idle.png`) });

    await button(page, 'Read the whole chat').click();
    await page.waitForFunction(() => JSON.parse(document.documentElement.dataset.spoken || '[]').length >= 4);
    await button(page, 'Pause').click();
    await button(page, 'Continue').waitFor({ state: 'visible' });
    await page.screenshot({ path: path.join(SHOTS, `${name}-reading.png`) });

    await button(page, 'Settings').click();
    await page.screenshot({ path: path.join(SHOTS, `${name}-settings.png`) });
  }
});
