// After `git pull` puts new files on disk, the extension notices and restarts itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium, browserOptions } = require('./browser');
const { claudePage } = require('./claude-page');

test('a new version on disk is loaded by itself, with one working player', { timeout: 60000 }, async (t) => {
  const extension = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-reader-update-'));
  fs.cpSync(path.join(__dirname, '..', 'extension'), extension, { recursive: true });
  const file = path.join(extension, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Chrome brings an unpacked extension back after a reload only in Developer mode, as on a real install.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-reader-profile-'));
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ extensions: { ui: { developer_mode: true } } }));
  const context = await chromium.launchPersistentContext(profile, {
    ...browserOptions,
    headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  t.after(() => context.close());
  const html = claudePage({ turns: [{ role: 'user', html: '<p>Hello</p>' }] });
  await context.route('https://claude.ai/**', (r) => r.fulfill({ contentType: 'text/html', body: html }));
  const page = await context.newPage();
  await page.goto('https://claude.ai/chat/a');
  const version = page.locator('chat-reader-panel .version');
  await version.waitFor({ state: 'attached' });
  assert.equal(await version.textContent(), `Version ${manifest.version}`);

  fs.writeFileSync(file, JSON.stringify({ ...manifest, version: '99.0.0' }));
  await page.locator('chat-reader-panel .launcher').click();
  await page.waitForFunction(() => document.querySelector('chat-reader-panel')?.shadowRoot
    .querySelector('.version')?.textContent === 'Version 99.0.0', null, { timeout: 20000 });
  assert.equal(await page.locator('chat-reader-panel').count(), 1);
  await page.locator('chat-reader-panel .launcher').click();
  assert.equal(await page.getByRole('button', { name: 'Read the whole chat' }).isVisible(), true);
});
