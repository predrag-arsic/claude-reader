// Connects the reader to Claude's page: starts and stops reading, keeps the panel, the highlight
// and the settings in step, and answers the background script's commands.
(function (CR) {
  'use strict';

  // A second copy of the content scripts (injected again by the extension) does nothing.
  if (CR.running) return;
  CR.running = true;

  const POLL_MS = 300; // the page is looked at at most this often while reading or auto-reading
  const MANUAL_PAUSE_MS = 6000; // scrolling by hand stops scroll-along for this long
  const COLLECT_LIMIT_MS = 10000;
  const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
  const SAVED = ['rate', 'chosen', 'readMine', 'sayWho', 'code', 'tables', 'autoRead', 'follow'];
  const READING = new Set(['playing', 'paused', 'waiting']);
  const NAVIGATION = {
    'previous-message': ['message', -1],
    'next-message': ['message', 1],
    'previous-passage': ['passage', -1],
    'next-passage': ['passage', 1],
  };

  const page = CR.page;
  const transcript = new CR.Transcript(page);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  let player = null;
  let panel = null;
  let voices = [];
  let startId = 0; // a start in progress is abandoned when a later action or a stop comes
  let overrideNotice = ''; // 'collecting' or 'empty', shown in place of the player's notice
  let manualUntil = 0;
  let revealing = false;
  let revealedFor = null; // the passage the last reveal was made for
  let transcriptChat = page.conversationId();
  let rightClicked = null;
  let observer = null;
  let pollTimer = null;

  // ---- chrome.* wrappers: an outdated copy of this script fails quietly ----

  const storage = {
    get(keys) {
      return new Promise((resolve) => {
        try {
          chrome.storage.local.get(keys, (items) => resolve(items ?? {}));
        } catch {
          resolve({});
        }
      });
    },
    set(items) {
      try {
        chrome.storage.local.set(items);
      } catch {
        // The extension was reloaded; settings are kept by the newer copy.
      }
    },
  };

  // The language of a passage, when Chrome is sure of it (see CR.sureLanguage); else null and the reader decides.
  const detect = (text) => new Promise((resolve) => {
    try {
      // Digits say nothing about the language, and they make Chrome call numbered lines Japanese.
      const plain = text.replace(/\p{Nd}/gu, '');
      chrome.i18n.detectLanguage(plain, (result) => resolve(CR.sureLanguage(plain, result)));
    } catch {
      resolve(null);
    }
  });

  // ---- what the panel shows ----

  function show(view = player.view()) {
    if (!panel) return;
    const reading = READING.has(view.state);
    panel.render(overrideNotice ? { ...view, notice: overrideNotice } : view, player.settings, voices);

    // Only while playing, and never during a hand scroll's pause. A failed reveal is not retried for
    // the same passage, or it would run again on every word.
    const following = view.state === 'playing' && player.settings.follow && Date.now() >= manualUntil;
    if (following && view.turn && !view.turn.el?.isConnected && !document.hidden && !revealing && revealedFor !== view.segment) {
      // The message being read is off screen: Claude has dropped it, so scroll back to it first.
      revealedFor = view.segment;
      revealing = true;
      transcript.reveal(view.turn).finally(() => { revealing = false; show(); });
    }
    CR.highlight.show(view, { follow: following });
    if (!reading) CR.highlight.clear();
    syncObserver(reading || player.settings.autoRead);
  }

  // ---- starting, stopping, moving ----

  const wanted = (id, chat) => id === startId && chat === page.conversationId();

  // Starts a new chat's transcript when the page moved to another conversation.
  function resetIfChatChanged() {
    if (transcriptChat === page.conversationId()) return;
    startId++;
    player.newChat();
    transcript.reset();
    transcriptChat = page.conversationId();
    overrideNotice = '';
    show();
  }

  function nothingFound() {
    overrideNotice = 'empty';
    show();
  }

  async function startAll() {
    resetIfChatChanged();
    player.stop();
    const id = ++startId;
    const chat = page.conversationId();
    panel.open();
    overrideNotice = 'collecting';
    show();
    await transcript.collectAll({ from: 'top', budgetMs: COLLECT_LIMIT_MS });
    if (!wanted(id, chat)) return;
    overrideNotice = '';
    if (!transcript.turns.length) return nothingFound();
    player.playAll();
  }

  // Where a turn is entered: its first passage. The speaker is said only before the first passage,
  // so a turn that starts further down is entered without its name.
  const entry = (turn, si) => ({ turn, si: si <= 1 ? 0 : si });

  // The first passage whose element ends below the top of the scroller, or the one under a click.
  // A speaker's element holds the whole message, so speakers are never the passage that is found.
  function spotFor(clicked) {
    const turns = transcript.turns;
    if (clicked) {
      const turn = turns.find((t) => t.el?.contains(clicked));
      if (turn) {
        const si = turn.segments.findIndex((s, i) => i > 0 && s.el && (s.el === clicked || s.el.contains(clicked)));
        return entry(turn, Math.max(0, si));
      }
    }
    const scroller = page.scroller();
    const top = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
    for (const turn of turns) {
      for (let si = 1; si < turn.segments.length; si++) {
        const el = turn.segments[si].el;
        if (el?.isConnected && el.getBoundingClientRect().bottom > top) return entry(turn, si);
      }
    }
    return null;
  }

  async function startFrom(clicked) {
    resetIfChatChanged();
    player.stop();
    const id = ++startId;
    const chat = page.conversationId();
    panel.open();
    overrideNotice = 'collecting';
    show();
    transcript.sync();
    const spot = spotFor(clicked);
    await transcript.collectAll({ from: 'here', budgetMs: COLLECT_LIMIT_MS });
    if (!wanted(id, chat)) return;
    overrideNotice = '';
    if (!transcript.turns.length) return nothingFound();
    const first = spot ?? { turn: transcript.turns[0], si: 0 };
    player.playFrom(first.turn, first.si);
  }

  async function startLast() {
    resetIfChatChanged();
    player.stop();
    const id = ++startId;
    const chat = page.conversationId();
    panel.open();
    overrideNotice = 'collecting';
    show();
    const scroller = page.scroller();
    const deadline = Date.now() + COLLECT_LIMIT_MS;
    let quiet = 0;
    // Scrolling to the bottom mounts the newest messages; stop once none are new any more.
    while (quiet < 2 && Date.now() < deadline) {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'instant' });
      await wait(120);
      if (!wanted(id, chat)) return;
      quiet = transcript.sync() ? 0 : quiet + 1;
    }
    overrideNotice = '';
    if (!transcript.turns.some((t) => t.role === 'assistant')) return nothingFound();
    player.playLast();
  }

  function toggle() {
    const state = player.view().state;
    if (READING.has(state)) player.toggle();
    else startAll();
  }

  function stop() {
    startId++;
    overrideNotice = '';
    player.stop();
    show();
  }

  function move(name) {
    const [kind, dir] = NAVIGATION[name] ?? [];
    if (!kind) return;
    if (!player.view().turn) return startAll();
    player.move(kind, dir);
  }

  // ---- settings ----

  function saveSettings() {
    const current = player.settings;
    storage.set({ settings: Object.fromEntries(SAVED.map((key) => [key, current[key]])) });
  }

  function setSetting(name, value) {
    player.update({ [name]: value });
    saveSettings();
    show();
  }

  function setVoice({ lang, voiceURI }) {
    const chosen = { ...player.settings.chosen };
    if (voiceURI) chosen[lang] = voiceURI;
    else delete chosen[lang];
    player.update({ chosen });
    saveSettings();
    show();
  }

  async function copyReport() {
    try {
      await navigator.clipboard.writeText(`version: ${version()}\n${navigator.userAgent}\n${page.report()}`);
      panel.flashCopy('Copied');
    } catch {
      panel.flashCopy('Could not copy');
    }
  }

  // ---- actions from the panel and the background ----

  function act(name, value) {
    switch (name) {
      case 'read-all': return startAll();
      case 'from-here': return startFrom(null);
      case 'last-reply': return startLast();
      case 'toggle': return toggle();
      case 'move': return move(value);
      case 'stop': return stop();
      case 'setting': return setSetting(value.name, value.value);
      case 'voice': return setVoice(value);
      case 'open':
        checkForUpdate();
        return warmUp();
      case 'copy-report': return copyReport();
      case 'position': return storage.set({ position: value });
      default: return undefined;
    }
  }

  // ---- watching the page while reading, or while auto-reading ----

  function syncObserver(on) {
    if (on && !observer) {
      observer = new MutationObserver(schedulePoll);
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    } else if (!on && observer) {
      observer.disconnect();
      observer = null;
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function schedulePoll() {
    if (!pollTimer) pollTimer = setTimeout(poll, POLL_MS);
  }

  function poll() {
    pollTimer = null;
    if (!observer) return;
    if (page.conversationId() !== transcriptChat) {
      resetIfChatChanged();
      return;
    }
    if (transcript.sync()) player.transcriptChanged();
  }

  // ---- page looks ----

  // Dark when the page background is darker than half; read again when the page's attributes change.
  function pageIsDark() {
    for (const el of [document.body, document.documentElement]) {
      if (!el) continue;
      const match = getComputedStyle(el).backgroundColor.match(/rgba?\(([^)]+)\)/);
      if (!match) continue;
      const [r, g, b, a = 1] = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      if (a === 0) continue;
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5;
    }
    return false;
  }

  function markManualScroll() {
    manualUntil = Date.now() + MANUAL_PAUSE_MS;
    // After the pause the passage being read may be brought back once more.
    revealedFor = null;
  }

  // Asks the background to look for new files on disk. Never while reading: a reload would cut it off.
  function checkForUpdate() {
    if (READING.has(player.view().state)) return;
    try {
      chrome.runtime.sendMessage({ type: 'check-update' }).catch(() => {});
    } catch {
      // An outdated copy: the newer one has already taken over.
    }
  }

  // The natural voice takes a few seconds to load; opening the player is a sign it is wanted soon.
  function warmUp() {
    const { voice } = CR.pickVoice(voices, 'en', { chosen: player.settings.chosen, region: navigator.language });
    if (voice) CR.engine.prepare({ text: CR.phrases('en').speaker.user, voice, rate: player.settings.rate });
  }

  const version = () => {
    try {
      return chrome.runtime.getManifest().version;
    } catch {
      return '';
    }
  };

  // ---- boot ----

  async function boot() {
    CR.engine.cancel(); // speech left over from a copy that this one replaces
    const stored = await storage.get(['settings', 'position']);
    const settings = { ...CR.DEFAULTS, ...(stored.settings ?? {}) };
    settings.chosen = { ...(settings.chosen ?? {}) };
    player = new CR.Player({
      transcript,
      engine: CR.engine,
      settings,
      detect,
      region: navigator.language,
      wait,
      isHidden: () => document.hidden,
      onChange: () => show(),
    });
    panel = new CR.Panel({ onAction: act, position: stored.position ?? null, dark: pageIsDark(), version: version() });
    show();

    new MutationObserver(() => panel.setDark(pageIsDark())).observe(document.documentElement, { attributes: true });
    window.addEventListener('wheel', markManualScroll, { capture: true, passive: true });
    window.addEventListener('touchstart', markManualScroll, { capture: true, passive: true });
    window.addEventListener('keydown', (event) => { if (SCROLL_KEYS.has(event.key)) markManualScroll(); }, true);

    voices = await CR.engine.voices();
    show();
  }

  // Registered at once, not after boot, so a command that arrives early still gets an answer.
  try {
    chrome.runtime.onMessage.addListener((message, sender, reply) => {
      if (player) {
        switch (message?.type) {
          case 'toggle': toggle(); break;
          case 'next': move('next-passage'); break;
          case 'previous': move('previous-passage'); break;
          case 'stop': stop(); break;
          case 'open': panel.open(); break;
          case 'from-here': startFrom(rightClicked); break;
          default: break;
        }
      }
      reply?.({ ok: Boolean(player) });
    });
  } catch {
    // Without messages from the background the panel still works on its own.
  }

  document.addEventListener('contextmenu', (event) => { rightClicked = event.target; }, true);
  boot();
})((globalThis.ChatReader ??= {}));
