// The browser the tests use: Playwright's own Chromium, or the one named in CHROME.
const { chromium } = require('playwright');

module.exports = {
  chromium,
  browserOptions: process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chromium' },
};
