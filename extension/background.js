// Forwards the keyboard commands, the toolbar button and the context menu to the claude.ai tab.
// The content scripts are listed once, in the manifest, and read from there.
const CLAUDE = 'https://claude.ai/';
const RECENTS = 'https://claude.ai/recents';
const MENU_ID = 'chat-reader-from-here';
const COMMANDS = { toggle: 'toggle', next: 'next', previous: 'previous', stop: 'stop' };

const contentFiles = () => {
  const entry = chrome.runtime.getManifest().content_scripts[0];
  return { js: entry.js, css: entry.css };
};

// Puts the player into a tab. Running it twice is harmless: the content script keeps one player.
async function inject(tabId) {
  const { js, css } = contentFiles();
  await chrome.scripting.insertCSS({ target: { tabId }, files: css });
  await chrome.scripting.executeScript({ target: { tabId }, files: js });
}

async function deliver(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch {
    // Nobody answered: the tab was open before the extension was installed or updated.
    await inject(tabId).catch(() => {});
    await chrome.tabs.sendMessage(tabId, message).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: MENU_ID,
    title: 'Read aloud from here',
    contexts: ['all'],
    documentUrlPatterns: [`${CLAUDE}*`],
  });
  const tabs = await chrome.tabs.query({ url: `${CLAUDE}*` });
  for (const tab of tabs) {
    await inject(tab.id).catch(() => {});
  }
});

// This folder is updated with `git pull`. Chrome keeps running the old files until the extension is
// reloaded, so compare the manifest on disk with the running one and reload when they differ.
async function reloadIfUpdated() {
  const read = async () => (await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json()).version;
  try {
    if (await read() === chrome.runtime.getManifest().version) return;
    await new Promise((resolve) => setTimeout(resolve, 1000)); // let the update finish writing its files
    await read(); // throws if the manifest is unreadable, so a broken update is never loaded
    chrome.runtime.reload();
  } catch {
    // Keep running the version that works.
  }
}

// The natural voices run in a hidden page, because a service worker cannot play sound.
let opening = null;
async function openVoicePage() {
  const open = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (open.length) return;
  opening ??= chrome.offscreen.createDocument({
    url: 'natural/offscreen.html',
    reasons: ['WORKERS', 'AUDIO_PLAYBACK'],
    justification: 'Makes and plays the natural voice on this computer.',
  }).finally(() => { opening = null; });
  await opening;
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type === 'check-update') reloadIfUpdated();
  if (message?.type !== 'natural-voice') return undefined;
  openVoicePage().then(() => reply({ ok: true }), () => reply({ ok: false }));
  return true; // the answer comes later
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_ID && tab?.id) deliver(tab.id, { type: 'from-here' });
});

chrome.commands.onCommand.addListener(async (command) => {
  const type = COMMANDS[command];
  if (!type) return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id && tab.url?.startsWith(CLAUDE)) deliver(tab.id, { type });
});

chrome.action.onClicked.addListener(async (tab) => {
  if (tab.url?.startsWith(CLAUDE)) {
    deliver(tab.id, { type: 'open' });
  } else {
    await chrome.tabs.create({ url: RECENTS });
  }
});
