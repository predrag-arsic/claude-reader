# Chat Reader for Claude

A Chrome extension that reads a claude.ai conversation aloud, both sides, from first message to last. How to use it: [extension/README.md](extension/README.md).

## Install once (Mac)
1. In Terminal: `git clone https://github.com/predrag-arsic/claude-reader.git ~/claude-reader`
2. If an older copy is installed, remove it at `chrome://extensions`.
3. At `chrome://extensions`, turn on **Developer mode** and leave it on. Click **Load unpacked** and choose `claude-reader/extension` in your home folder.

## Update
Double-click `update.command` in the `claude-reader` folder, then open the reader in a Claude chat. It switches to the new version by itself; the version is shown under Settings.

## Report a problem
Say what you heard and what you expected. If messages are not found, add the page report (Settings > **Copy page report**). It contains no chat text.

## Go back to an earlier version
Every version is under [Releases](https://github.com/predrag-arsic/claude-reader/releases) as a zip file.

## Development
`npm install`, `npx playwright install chromium`, `npm test`. Set `CHROME` to use another Chrome. Rules for changes are in [CLAUDE.md](CLAUDE.md).
