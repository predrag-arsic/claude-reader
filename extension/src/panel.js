// The player on the page: a round button that opens a panel. The panel lives in an open shadow
// root so Claude's styles cannot reach it, and it is built once and then updated in place, so
// a slider or a focused button keeps its place while reading goes on.
(function (CR) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const PANEL_WIDTH = 320;
  const EDGE = 20; // from the right and from the bottom of the window
  const PANEL_BOTTOM = 104; // above Claude's send button, which sits at the bottom of the window
  const TOP_LAYER = 2147483000; // above any z-index the page uses
  const KEYS_KEPT_IN_PANEL = ['keydown', 'keyup', 'keypress'];

  const ICONS = {
    previousMessage: 'M6 6h2v12H6z M18 6v12l-8-6z',
    previousPassage: 'M16 6v12l-8-6z',
    pause: 'M7 5h4v14H7z M13 5h4v14h-4z',
    play: 'M8 5v14l11-7z',
    nextPassage: 'M8 6v12l8-6z',
    nextMessage: 'M16 6h2v12h-2z M6 6v12l8-6z',
    stop: 'M7 7h10v10H7z',
  };

  const NOTICE_TEXT = {
    'no-voice': 'No voice is installed for this language. Pick one under Settings.',
    blocked: 'Press play once to allow sound.',
    silent: 'The voice did not start. Press play to try again, or pick another voice under Settings.',
    empty: 'No messages found. Open a chat, or copy a page report so this can be fixed.',
    collecting: 'Collecting the conversation…',
    loading: 'Getting the voice ready…',
    'natural-failed': 'The natural voice could not start, so a voice of your computer is used.',
  };

  const languageName = (code) => {
    try {
      return new Intl.DisplayNames(['en'], { type: 'language' }).of(CR.baseLang(code)) ?? code;
    } catch {
      return code;
    }
  };

  // Creates an element. Properties starting with "on" are listeners; "text" is the text content.
  function h(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key === 'value' || key === 'checked') node[key] = value;
      else node.setAttribute(key, value === true ? '' : String(value));
    }
    for (const child of children.flat()) {
      if (child !== null && child !== undefined && child !== false) node.append(child);
    }
    return node;
  }

  function icon(d, { stroke = false, size = 20 } = {}) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    if (stroke) {
      svg.setAttribute('fill', 'none');
      path.setAttribute('stroke', 'currentColor');
      path.setAttribute('stroke-width', '2');
      path.setAttribute('stroke-linecap', 'round');
    } else {
      path.setAttribute('fill', 'currentColor');
    }
    svg.append(path);
    return svg;
  }

  const CSS_TEXT = `
    :host { all: initial; }
    .root { font: 400 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--text); }
    .root, .launcher, .panel { --surface: #FFFFFF; --text: #1D2433; --quiet: #5C6577; --line: #DDE1E8;
      --accent: #1F5FBF; --on-accent: #FFFFFF; }
    .root.dark, .root.dark .launcher, .root.dark .panel { --surface: #20252E; --text: #EEF1F6; --quiet: #A7B0C0;
      --line: #39414E; --accent: #7FB0FF; --on-accent: #10151D; }
    .launcher { position: fixed; right: ${EDGE}px; bottom: ${PANEL_BOTTOM}px; width: 48px; height: 48px; border-radius: 50%;
      border: 0; padding: 0; display: grid; place-items: center; cursor: pointer; background: var(--accent);
      color: var(--on-accent); box-shadow: 0 4px 16px rgb(0 0 0 / 0.22); z-index: ${TOP_LAYER}; }
    .panel { position: fixed; right: ${EDGE}px; bottom: ${PANEL_BOTTOM}px; width: ${PANEL_WIDTH}px; box-sizing: border-box; z-index: ${TOP_LAYER};
      max-height: calc(100vh - ${PANEL_BOTTOM + 8}px); overflow-y: auto; background: var(--surface); color: var(--text);
      border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 10px 32px rgb(0 0 0 / 0.22); padding: 14px; }
    .panel[hidden], .launcher[hidden], [hidden] { display: none !important; }
    .head { display: flex; align-items: center; gap: 8px; cursor: move; user-select: none; touch-action: none; }
    .head h1 { margin: 0; flex: 1; font-size: 14px; font-weight: 600; }
    .icon-btn, .btn, .link { font: inherit; color: inherit; cursor: pointer; border-radius: 10px; }
    .icon-btn { width: 36px; height: 36px; padding: 0; border: 0; background: transparent; display: grid; place-items: center; }
    .icon-btn:hover, .link:hover { background: var(--line); }
    .btn { min-height: 36px; padding: 0 12px; border: 1px solid var(--line); background: var(--surface); }
    .btn:hover { border-color: var(--accent); }
    .btn.primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); font-weight: 600; }
    .btn.primary:hover { filter: brightness(1.08); }
    .row { display: flex; gap: 6px; }
    .row > .btn { flex: 1; }
    button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .who { display: flex; justify-content: space-between; align-items: baseline; margin: 12px 0 6px; color: var(--quiet); font-size: 13px; }
    .who strong { color: var(--text); font-size: 14px; }
    .sentence { margin: 0 0 12px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--line);
      min-height: 3.2em; font-size: 15px; line-height: 1.5; overflow-wrap: anywhere; }
    .word { background: rgb(31 95 191 / 0.2); border-radius: 4px; color: var(--text); font-weight: 600; }
    .root.dark .word { background: rgb(127 176 255 / 0.25); }
    .transport { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-bottom: 10px; }
    .transport .icon-btn { border: 1px solid var(--line); width: 100%; }
    .transport .primary-icon { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
    .stopline { display: flex; align-items: center; gap: 10px; margin-top: 10px; }
    .notice { margin: 10px 0 0; color: var(--quiet); font-size: 13px; }
    .notice:empty { display: none; }
    .notice.warn { color: var(--text); }
    .settings-toggle { font: inherit; font-weight: 600; color: var(--text); display: flex; align-items: center; min-height: 36px; padding: 0 8px; margin: 8px -8px 0; border: 0; border-radius: 10px; background: transparent; cursor: pointer; width: calc(100% + 16px); }
    .settings-toggle:hover { background: var(--line); }
    .settings { border-top: 1px solid var(--line); padding-top: 8px; display: grid; gap: 4px; }
    .field { display: grid; gap: 4px; padding: 4px 0; }
    .field > span, .field > label { color: var(--quiet); font-size: 13px; }
    .check { display: flex; align-items: center; gap: 10px; min-height: 36px; cursor: pointer; }
    .check input { width: 18px; height: 18px; margin: 0; accent-color: var(--accent); }
    select { font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--line); border-radius: 8px;
      min-height: 36px; padding: 0 8px; width: 100%; box-sizing: border-box; }
    .speed { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 8px; flex: 1; min-width: 0; }
    .speed input { width: 100%; accent-color: var(--accent); margin: 0; }
    .speed output { min-width: 3.4em; text-align: right; color: var(--quiet); font-variant-numeric: tabular-nums; }
    .version { margin: 6px 0 0; color: var(--quiet); font-size: 13px; }
    .spacer { height: 6px; }
    .stopline > .btn { flex: none; }
  `;

  const ALL_VOICE_OPTION = 'Automatic';
  const COPY_LABEL = 'Copy page report';
  const COPY_FEEDBACK_MS = 2000;

  class Panel {
    constructor({ onAction = () => {}, position = null, dark = false, version = '' } = {}) {
      this.onAction = onAction;
      this.position = position;
      this.version = version;
      this.dragging = null;
      this.settingsKey = '';
      this.lastVoices = null;

      // The page may still hold a copy of an earlier version of this player.
      document.querySelectorAll('chat-reader-panel').forEach((old) => old.remove());
      this.host = document.createElement('chat-reader-panel');
      // Keys typed in the player must not reach the page's own shortcuts.
      for (const type of KEYS_KEPT_IN_PANEL) this.host.addEventListener(type, (event) => event.stopPropagation());
      this.shadow = this.host.attachShadow({ mode: 'open' });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS_TEXT);
      this.shadow.adoptedStyleSheets = [sheet];

      this.root = h('div', { class: dark ? 'root dark' : 'root' });
      this.#build();
      this.shadow.append(this.root);
      document.documentElement.append(this.host);
      this.#applyPosition();
      this.close();
      globalThis.addEventListener?.('resize', () => this.#applyPosition());
    }

    open() {
      this.launcher.hidden = true;
      this.panel.hidden = false;
      this.#applyPosition();
    }

    close() {
      this.panel.hidden = true;
      this.launcher.hidden = false;
    }

    isOpen() {
      return !this.panel.hidden;
    }

    /** Says what happened to the copy for two seconds, then goes back to the button's own label. */
    flashCopy(text) {
      clearTimeout(this.copyTimer);
      this.copyButton.textContent = text;
      this.copyTimer = setTimeout(() => { this.copyButton.textContent = COPY_LABEL; }, COPY_FEEDBACK_MS);
    }

    setDark(dark) {
      this.root.classList.toggle('dark', dark);
    }

    remove() {
      this.host.remove();
    }

    /** Shows a view of the player. Controls are created once; this only updates them. */
    render(view, settings, voices = []) {
      const reading = view.state === 'playing' || view.state === 'paused' || view.state === 'waiting';
      // While the chat is collected nothing is read yet, but a start can still be stopped.
      const collecting = view.notice === 'collecting';
      this.idleBlock.hidden = reading;
      this.readingBlock.hidden = !reading;
      this.stopLine.hidden = !(reading || collecting);
      this.speedBox.hidden = !reading;
      // Words arrive many times a second; the slider is only set when nobody is using it.
      if (this.shadow.activeElement !== this.speed) {
        this.speed.value = String(settings.rate);
        this.speedOut.textContent = this.#speedText(settings.rate);
      }
      for (const button of this.startButtons) button.disabled = collecting;

      if (reading) this.#renderReading(view);
      this.#renderNotice(view);
      this.#renderSettings(view, settings, voices);
      return this;
    }

    // ---- building ----

    #build() {
      const action = (name, value) => () => this.onAction(name, value);

      this.launcher = h('button', {
        class: 'launcher', type: 'button', 'aria-label': 'Open Chat Reader for Claude', title: 'Chat Reader for Claude',
        onclick: () => { this.open(); this.onAction('open'); },
      }, icon('M4 9h4l5-4v14l-5-4H4z M16 8.5a5 5 0 0 1 0 7 M18.5 6a8.5 8.5 0 0 1 0 12', { stroke: true, size: 22 }));

      this.head = h('div', { class: 'head', onpointerdown: (e) => this.#dragStart(e), onpointermove: (e) => this.#dragMove(e), onpointerup: (e) => this.#dragEnd(e), onpointercancel: (e) => this.#dragEnd(e) },
        h('h1', { text: 'Chat Reader for Claude' }),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', title: 'Close', onclick: () => { this.close(); this.onAction('close'); } },
          icon('M6 6l12 12 M18 6L6 18', { stroke: true, size: 18 })));

      this.who = h('strong', { text: '' });
      this.count = h('span', { text: '' });
      this.sentence = h('p', { class: 'sentence', 'aria-live': 'off' });
      this.pauseButton = h('button', { class: 'icon-btn primary-icon', type: 'button', onclick: action('toggle') });
      this.transport = h('div', { class: 'transport' },
        this.#transportButton('Previous message', ICONS.previousMessage, action('move', 'previous-message')),
        this.#transportButton('Previous passage', ICONS.previousPassage, action('move', 'previous-passage')),
        this.pauseButton,
        this.#transportButton('Next passage', ICONS.nextPassage, action('move', 'next-passage')),
        this.#transportButton('Next message', ICONS.nextMessage, action('move', 'next-message')));
      this.stopButton = h('button', { class: 'btn', type: 'button', title: 'Stop reading', onclick: action('stop') }, 'Stop');
      this.speed = h('input', { type: 'range', min: '0.6', max: '2.5', step: '0.1', value: '1', 'aria-label': 'Speed',
        oninput: (e) => { this.speedOut.textContent = this.#speedText(e.target.value); },
        onchange: (e) => this.onAction('setting', { name: 'rate', value: Number(e.target.value) }) });
      this.speedOut = h('output', { for: 'cr-speed' }, this.#speedText(1));
      this.speedBox = h('div', { class: 'speed' }, this.speed, this.speedOut);
      this.stopLine = h('div', { class: 'stopline' }, this.speedBox, this.stopButton);
      this.readingBlock = h('div', { hidden: true },
        h('div', { class: 'who' }, this.who, this.count),
        this.sentence, this.transport);

      const readAll = h('button', { class: 'btn primary', type: 'button', style: 'width:100%', title: 'Read the whole chat', onclick: action('read-all') }, 'Read the whole chat');
      const fromHere = h('button', { class: 'btn', type: 'button', title: 'Read from the first passage on screen', onclick: action('from-here') }, 'From here');
      const lastReply = h('button', { class: 'btn', type: 'button', title: 'Read the newest reply', onclick: action('last-reply') }, 'Last reply');
      this.startButtons = [readAll, fromHere, lastReply];
      this.idleBlock = h('div', { class: 'idle' },
        readAll,
        h('div', { class: 'spacer' }),
        h('div', { class: 'row' }, fromHere, lastReply));

      this.notice = h('p', { class: 'notice', role: 'status', 'aria-live': 'polite' });

      // Built once, so its "Copied" message survives a rebuild of the settings.
      this.versionLine = h('p', { class: 'version', text: this.version ? `Version ${this.version}` : '' });
      this.copyButton = h('button', { class: 'btn', type: 'button', title: 'Copy the structure of this page, without chat text', onclick: () => this.onAction('copy-report') }, COPY_LABEL);

      this.settingsOpen = false;
      this.settingsToggle = h('button', { class: 'settings-toggle', type: 'button', 'aria-expanded': 'false', title: 'Show or hide the settings',
        onclick: () => { this.settingsOpen = !this.settingsOpen; this.#renderSettingsOpen(); } }, 'Settings');
      this.settings = h('div', { class: 'settings', hidden: true });

      this.panel = h('section', { class: 'panel', role: 'region', 'aria-label': 'Chat Reader for Claude' },
        this.head, this.readingBlock, this.idleBlock, this.stopLine, this.notice, this.settingsToggle, this.settings);
      this.root.append(this.launcher, this.panel);
    }

    #transportButton(label, d, onclick) {
      return h('button', { class: 'icon-btn', type: 'button', 'aria-label': label, title: label, onclick }, icon(d, { size: 22 }));
    }

    // ---- content ----

    #renderReading(view) {
      const segment = view.segment;
      const who = segment?.role === 'user' ? 'You' : 'Claude';
      this.who.textContent = segment ? who : '';
      this.count.textContent = view.turnIndex >= 0 ? `Message ${view.turnIndex + 1} of ${view.turnCount}` : '';

      const sentence = view.sentence;
      const text = sentence ? sentence.text.slice(sentence.from, sentence.to) : '';
      const word = view.word && sentence ? view.word : null;
      this.sentence.replaceChildren();
      if (word) {
        const before = sentence.text.slice(sentence.from, word.from);
        const inside = sentence.text.slice(word.from, word.to);
        const after = sentence.text.slice(word.to, sentence.to);
        this.sentence.append(before, h('span', { class: 'word', text: inside }), after);
      } else {
        this.sentence.textContent = text;
      }

      const paused = view.state === 'paused';
      this.pauseButton.replaceChildren(icon(paused ? ICONS.play : ICONS.pause, { size: 22 }));
      const label = paused ? 'Continue' : 'Pause';
      this.pauseButton.setAttribute('aria-label', label);
      this.pauseButton.title = label;
    }

    #renderNotice(view) {
      let text = '';
      let warn = false;
      // The end of the chat is what the person needs to see, whatever the last notice was.
      if (view.state === 'done') {
        text = 'End of the chat.';
      } else if (view.notice === 'no-match') {
        text = `No ${languageName(view.lang)} voice is installed, so this may sound wrong.`;
        warn = true;
      } else if (NOTICE_TEXT[view.notice]) {
        text = NOTICE_TEXT[view.notice];
        warn = view.notice !== 'collecting' && view.notice !== 'loading';
      }
      this.notice.textContent = text;
      this.notice.classList.toggle('warn', warn);
    }

    #renderSettingsOpen() {
      this.settings.hidden = !this.settingsOpen;
      this.settingsToggle.setAttribute('aria-expanded', String(this.settingsOpen));
    }

    // Rebuilt only when the languages or voices change, so an open list keeps its choice.
    #renderSettings(view, settings, voices) {
      const languages = view.languages.length ? view.languages : ['en'];
      const key = JSON.stringify({ languages, voices: voices.map((v) => v.voiceURI), chosen: settings.chosen });
      if (key === this.settingsKey) return;
      this.settingsKey = key;
      this.#renderSettingsOpen();

      const change = (name) => (event) => this.onAction('setting', { name, value: this.#valueOf(event.target) });
      const check = (name, label, value) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: value, onchange: change(name) }), label);
      const select = (name, label, options, value) => h('div', { class: 'field' },
        h('label', { for: `cr-${name}` }, label),
        h('select', { id: `cr-${name}`, onchange: change(name) },
          options.map(([v, text]) => h('option', { value: v, selected: v === value }, text))));

      const voiceFields = languages.map((lang) => {
        const base = CR.baseLang(lang);
        const options = [['', ALL_VOICE_OPTION], ...CR.voicesFor(voices, base).map((v) => [v.voiceURI, v.localService ? v.name : `${v.name} (online: text is sent to the voice provider)`])];
        return h('div', { class: 'field' },
          h('label', { for: `cr-voice-${base}` }, `Voice for ${languageName(base)}`),
          h('select', { id: `cr-voice-${base}`, onchange: (e) => this.onAction('voice', { lang: base, voiceURI: e.target.value }) },
            options.map(([v, text]) => h('option', { value: v, selected: (settings.chosen?.[base] ?? '') === v }, text))));
      });

      this.settings.replaceChildren(
        ...voiceFields,
        check('readMine', 'Read my messages', settings.readMine),
        check('sayWho', 'Say who is speaking', settings.sayWho),
        select('code', 'Code', [['describe', 'Describe'], ['full', 'Read every line'], ['skip', 'Skip']], settings.code),
        select('tables', 'Tables', [['rows', 'Row by row'], ['mention', 'Only mention']], settings.tables),
        check('autoRead', 'Read new replies automatically', settings.autoRead),
        check('follow', 'Scroll along', settings.follow),
        h('div', { class: 'spacer' }),
        this.copyButton,
        this.versionLine);
    }

    #speedText(value) {
      return `${Number(value).toFixed(1)}×`;
    }

    #valueOf(target) {
      if (target.type === 'checkbox') return target.checked;
      if (target.type === 'range') return Number(target.value);
      return target.value;
    }

    // ---- placing and dragging ----

    #applyPosition() {
      const p = this.position;
      if (!p) {
        this.panel.style.left = '';
        this.panel.style.top = '';
        return;
      }
      const width = this.panel.offsetWidth || PANEL_WIDTH;
      const height = this.panel.offsetHeight || 0;
      const left = Math.min(Math.max(0, p.left), Math.max(0, innerWidth - width));
      const top = Math.min(Math.max(0, p.top), Math.max(0, innerHeight - height));
      this.panel.style.right = 'auto';
      this.panel.style.bottom = 'auto';
      this.panel.style.left = `${left}px`;
      this.panel.style.top = `${top}px`;
      this.position = { left, top };
    }

    #dragStart(event) {
      if (event.target.closest('button')) return;
      const rect = this.panel.getBoundingClientRect();
      this.dragging = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
      this.head.setPointerCapture(event.pointerId);
    }

    #dragMove(event) {
      if (!this.dragging) return;
      this.position = { left: event.clientX - this.dragging.dx, top: event.clientY - this.dragging.dy };
      this.#applyPosition();
    }

    #dragEnd() {
      if (!this.dragging) return;
      this.dragging = null;
      this.onAction('position', { ...this.position });
    }
  }

  CR.Panel = Panel;
})((globalThis.ChatReader ??= {}));
