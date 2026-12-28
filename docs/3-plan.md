# Chat Reader for Claude Implementation Plan

> **For agentic workers:** implement task by task, in order. Test first: write the test, see it fail, then write the code. Commit after each task.

**Goal:** finish the Chrome extension described in the spec, on top of the speech core that already exists.
**Architecture:** `page.js` turns Claude's page into messages and passages. `transcript.js` keeps the ordered list even when rows are removed. `player.js` walks through it using `engine.js` (browser speech). `highlight.js`, `panel.js` and `main.js` connect that to the page.
**Tech Stack:** plain JavaScript, Manifest V3, `node:test`, Playwright.
**Spec:** `docs/2-spec.md` (read it first; it wins over this plan).

## Global Constraints
- Every file in `extension/src/` is `(function (CR) { 'use strict'; ... })((globalThis.ChatReader ??= {}));`. No imports, no build, no dependencies.
- No network requests. No `innerHTML`: build elements with `createElement`/`createElementNS`. Panel styles go through `adoptedStyleSheets`.
- Never change Claude's own DOM. Highlight only with the CSS Custom Highlight API.
- Existing modules and their tests stay unchanged: `phrases`, `speech-text`, `math`, `code-block`, `voices`.
- Load order: phrases, speech-text, math, code-block, voices, page, transcript, engine, player, highlight, panel, main.
- UI text is sentence case and exactly as in the spec.
- Tests: `npm test`. Playwright: `require('/opt/npm-tools/node_modules/playwright')`, `executablePath: '/usr/bin/google-chrome'`. Close every browser in `after()`.
- Comments explain why, not what.

## Existing API
- `CR.rich(text, start)`, `CR.inserted(text, at)`, `CR.joinRich(parts)` -> `{text, map}`; `map[i]` is a source position or -1
- `CR.speakText(rich, lang)`, `CR.speakInlineCode(rich, lang)`, `CR.stripMarkdown(rich)` -> rich
- `CR.sentences(text, lang)`, `CR.chunks(text, max)` -> `[start, end][]`
- `CR.speakMath(tex)` -> string; `CR.speakCodeBlock({text, language}, 'describe'|'full'|'skip', lang)` -> string
- `CR.phrases(lang)`: `speaker.user`, `speaker.assistant`, `table({rows, columns})`, `none`, `yes`, `no`, `done`, `todo`, `quote`, `image(alt)`, `visual(title)`, `attached(names)`; `CR.phraseLang(lang)`, `CR.baseLang(lang)`
- `CR.pickVoice(voices, lang, {chosen, region})` -> `{voice, matches}`; `CR.voicesFor(voices, lang, region)`

## Review Focus
1. The same message sent twice ("continue"): both are read, in order (Task 2).
2. Claude redraws a message while it is read: the place is kept (Task 2).
3. Play pressed on a page with no messages: a clear message, no error (Task 4).
4. No voice installed, or speech blocked until a click: the player says what to do (Tasks 3, 4).
5. Extension installed while a Claude tab is open: it works without a reload, and never shows two players (Task 4).

---

### Task 1: Read the page (`page.js`)

**Files:** create `extension/src/page.js`, `test/claude-page.js` (mock page), `test/page.test.js`

**Produces**
```
CR.page.findTurns()          -> [{el, role: 'user'|'assistant'}]  in conversation order, no nesting
CR.page.readTurn(el, role)   -> Segment[]                        no settings or language applied
CR.page.isStreaming(el)      -> boolean                          nearest/own/inner data-is-streaming !== 'false'; absent = false
CR.page.scroller()           -> Element                          scrollable ancestor of the first turn, else document.scrollingElement
CR.page.conversationId()     -> string                           location.pathname
CR.page.report()             -> string                           structure of the first 2 turns, no chat text
CR.renderSegment(segment, lang, settings) -> {text, map, lang}   text '' when switched off
CR.locate(segment, map, from, to)         -> Range | null        null if nothing maps or nodes are detached

Span    = {node: Text, start, end}
Part    = {type: 'text'|'code'|'math'|'own', text, spans: Span[]}   'own' = words we add, no spans
Segment = {kind: 'speaker'|'heading'|'text'|'item'|'quote'|'code'|'table'|'row'|'math'|'note',
           group: number, el: Element, role, parts: Part[],
           code?: {text, language}, table?: {rows, columns: string[]}, cells?: Part[][], columns?: string[],
           number?: number, names?: string[]}
```
A map value is an index into the segment's spans laid end to end. `locate` converts it back to node and offset.

**Rules**
- Turn elements: first set that matches anything: (a) `[data-testid="user-message"]`, `[data-testid="assistant-message"]`; (b) `[data-testid="user-message"]`, `.font-claude-response`; (c) `[data-testid="user-message"]` and outermost `.standard-markdown, .progressive-markdown`. Set (a) counts only if it includes an assistant message, unless no set does. Sort by document position; drop elements inside an accepted one.
- Reply content: outermost `.standard-markdown, .progressive-markdown` in the reply, except inside `[data-cds="TurnStatus"]`; if none, the reply element.
- Never read: `script style svg button textarea select noscript template`, `[aria-hidden="true"]` (except formulas), `.sr-only`, `[hidden]`, `[data-cds="TurnStatus"]`, `[data-testid="message-actions"]`, `[role="toolbar"]`, computed `display:none` or `visibility:hidden`. Also links styled as chips: computed display `inline-flex` or `inline-block` with border radius >= 6px.
- First segment is always `speaker`. For a user turn, file names from `[data-cds="MessageAttachmentsFile"], [data-testid="file-thumbnail"]` in the closest `[data-testid="transcript-row"], [data-test-render-count]` become one `note` with `names` (`title`, else `h3`, else text).
- Blocks: h1-h6 heading; p text; li item (nested lists give further items; `ol` sets `number` from `start`; a checkbox adds the `done`/`todo` phrase); blockquote text is `quote`; `.katex-display` is `math`; `hr` nothing; `img[alt]` and `iframe[title]` are `note`; a `div` without block children is text.
- Code block: `pre`. Language from `code[class*="language-"]`, else the short label (<= 20 characters) beside it. The label and copy button are not spoken.
- Table: one `table` segment plus one `row` per body row, all in one `group`. Every other segment has its own group.
- Inline: `code` -> code part; `.katex` -> math part, TeX from `annotation[encoding="application/x-tex"]`, spans from the visible `.katex-html`; `br` -> line break.
- User text: each non-empty line is its own text segment; `` `x` `` is a code part; lines between ``` fences are one code segment.
- Render: text parts through `stripMarkdown` (user only) and `speakText`; code parts through `speakInlineCode`; join with single spaces only where the source had them. Add "." when the text does not end in `. ! ? : ; …`. `number` gives the prefix "3. ". The first quote of a blockquote starts with `quote`.
- Row: "{first}. {column}: {value}; {column}: {value}." With exactly two columns: "{first}: {second}." Empty, "-", "–" or "—" is said as `none`; a cell with only ✅ ✔ ☑ is `yes`; only ❌ ✖ ✗ is `no`.
- Off: `speaker` if `!settings.sayWho`; every segment of a user turn if `!settings.readMine`; `row` if `settings.tables === 'mention'`; code uses `settings.code`.
- Our own words (`speaker`, `table`, `code`, `note`) use `CR.phraseLang(lang)`; everything else keeps `lang`.

**Mock page:** `claudePage({layout: 'current'|'older', turns, virtual: false})` in `test/claude-page.js` returns an HTML string with the exact structure from the spec's "Claude's page" section. `turns` is `[{role, html, streaming?, files?}]`. Rows are 24px apart, body text 16px, column 700px wide; the list is the scroller (`height:100vh; overflow-y:auto`). With `virtual: true` an inline script keeps only rows within 600px of the viewport, sets spacer height, and updates on scroll. It exposes `window.mock = {addTurn(turn), setHtml(i, html), finish(i), redraw(i)}`; `redraw` replaces the row's nodes with copies.

- [ ] **Step 1:** write `test/claude-page.js` and `test/page.test.js`. Load src files with `page.addScriptTag({path})`. Run every test for both layouts. Cases and exact spoken text (settings: all on, `describe`, `rows`; lang `en`):

| Content | Expected spoken segments after the speaker |
|---|---|
| `<h2>Plan</h2><p>Use <code>get_user</code>, e.g. now.</p>` | `Plan.` / `Use get user, for example now.` |
| `<ol start="3"><li>Go<ul><li>Fast</li></ul></li><li>Stop</li></ol>` | `3. Go.` / `Fast.` / `4. Stop.` |
| table Plan, Price, Seats; rows Basic, 10, `—` and Pro, 20, ✅ | `Table with 2 rows. Columns: Plan, Price and Seats.` / `Basic. Price: 10; Seats: none.` / `Pro. Price: 20; Seats: yes.` |
| two-column table Key, Value; row A, 1 | `Table with 1 row. Columns: Key and Value.` / `A: 1.` |
| code wrapper: copy button, label `python`, `<pre><code>def load():\n    pass</code></pre>` | `Python code, 2 lines. It defines load.` |
| inline KaTeX for `x^2` in `<p>So … holds</p>` | `So x squared holds.` |
| `<p>Paris is big.<a chip>Reuters</a></p>` | `Paris is big.` |
| user text ``Fix `a.js`\n- now`` | `Fix a dot js.` / `now.` |

Also: speaker is `You said:` / `Claude said:`; "Thought for 12s", the sr-only heading and action buttons never appear; a user file `plan.pdf` gives `Attached: plan.pdf.`; `readMine: false` renders user turns empty; `isStreaming` follows the attribute; `locate` for the words "get user" returns a range whose text is `get_user`; `report()` contains `assistant-message` and not `Paris`.
- [ ] **Step 2:** `node --test test/page.test.js` fails: `CR.page` is undefined.
- [ ] **Step 3:** implement. **Step 4:** `npm test` passes. **Step 5:** commit "Read messages from the Claude page".

### Task 2: Keep the whole conversation (`transcript.js`)

**Files:** create `extension/src/transcript.js`, `test/transcript.test.js`

**Produces**
```
new CR.Transcript(page = CR.page)
  .turns -> Turn[]                      Turn = {role, print, el: Element|null, segments, streaming}
  .sync() -> boolean                    re-reads mounted turns; true if anything changed
  .collectAll({from: 'top'|'here', budgetMs: 10000}) -> Promise<void>
  .reveal(turn) -> Promise<Element|null>   scrolls until the turn is on the page (max 3 s)
  .reset()
```
**Algorithm for `sync`** (mounted turns are one unbroken window of the conversation)
1. `print` = role + "|" + whitespace-collapsed text of the turn's content.
2. Find where the window starts in `turns`: if a mounted element is already known (WeakMap element -> Turn), use its index. Otherwise try every start and take the one with the most equal prints and no unequal ones (ignore the last mounted turn and streaming turns when judging "unequal"); on a tie take the last.
3. No match: when `turns` is empty, take the window as is; otherwise append it.
4. Keep the same Turn object for matched turns; update `el`, `print`, `segments`, `streaming`. A known element with changed text is an update, not a new turn. A turn that no longer matches is replaced; see Task 2b for when later turns are dropped.
5. Turns not mounted keep their `segments`; `el = null`.

`collectAll`: sync. If nothing is hidden (first turn top and last turn bottom within 1.2 screen heights of the content's ends), return. Otherwise go to the top (or stay, for 'here'), then step 0.8 screen heights with `scrollTo({behavior: 'instant'})`, sync after each, until the bottom or the budget. Return to the start position. Wait per step: two animation frames, or 120 ms, whichever is first.

- [ ] **Step 1:** browser tests on the mock page: older layout with 5 turns gives 5 without scrolling; `virtual: true` with 40 turns of about 300px gives 40 in the right order and ends at scroll position 0; two identical "continue" turns are both kept in a virtual chat; `redraw(2)` keeps the same Turn object with a connected `el`; `addTurn` appends one; `setHtml` on a streaming turn updates segments without adding a turn; `reveal(turns[0])` from the bottom returns a connected element.
- [ ] **Step 2:** see them fail. **Step 3:** implement. **Step 4:** `npm test` passes. **Step 5:** commit "Collect the whole conversation".

### Task 2b: Corrections from review (`page.js`, `transcript.js`)

Each item: add the named test first, see it fail, then fix. Extend `test/claude-page.js` where needed.

1. **`print` must ignore everything that is not content.** It uses the whole element's text, so "Copy" turning into "Copied" or a changed status line looks like a different message. Build `print` from the turn's readable content only (same exclusions as `readTurn`); expose it as `CR.page.printOf(el, role)`. Test: collect a 40-turn virtual chat, change the status and button text of a row that is not on the page, scroll back to it, sync: still 40 turns, same objects.
2. **A mismatch must not drop unseen messages.** Replace only the mismatched turn. Drop turns after the window only if a mismatch happened in this sync and the window reaches the end of the content (gap below <= 1.2 screens). Tests: one message changed in the middle of a collected 40-turn virtual chat leaves 40 turns; a short chat whose last 2 of 4 messages are replaced by 1 new one ends with 3.
3. **Prepending uses the wrong index.** After `unshift`, mounted item i belongs to `turns[i]`. Also try negative starts in the alignment, so earlier messages are found when no element is known. Test: `collectAll({from: 'here'})` from the middle of a 40-turn virtual chat, then scroll to the top in steps with `sync()`: 40 turns, in order, none twice.
4. **`collectAll({from: 'top'})` ends at the top** even when it began at the bottom. `reveal` first jumps to the scroll position where that turn was last seen (`turn.top`), then steps. Test: begin at the bottom of 200 virtual turns, collect, end at 0; then `reveal(turns[199])` and `reveal(turns[0])` both succeed.
5. **List items are blocks, not one line.** `<li><p>One.</p><p>Two.</p><pre>…</pre></li>` must give item "1. One.", item "Two.", then a code segment. Only the first gets the number. Read `li` with `flow`.
6. **User messages with several blocks.** `<p>Hello</p><p>World</p>` must give two segments, and `<br>` starts a new line. Skip hidden text and buttons ("Show more"). If the message contains `pre, ul, ol, table, h1-h6`, read it with `flow` as role `user`.
7. **`scroller()`** must pick the first ancestor that has overflow auto/scroll and really overflows (`scrollHeight > clientHeight + 1`); if none does, the first with overflow auto/scroll; else `document.scrollingElement`. Test: a wrapper with only `overflow-x: auto` around the rows is not chosen.

Run `npm test`; commit "Fix message tracking and block reading".

### Task 3: Speak it (`engine.js`, `player.js`)

**Files:** create `extension/src/engine.js`, `extension/src/player.js`, `test/player.test.js` (Node only, fake engine and transcript)

**Produces**
```
CR.DEFAULTS = {rate: 1, chosen: {}, readMine: true, sayWho: true, code: 'describe', tables: 'rows', autoRead: false, follow: true}
CR.engine = {voices(): Promise<Voice[]>, speak({text, voice, rate, lang}, {start, word(i), end, error(code)}), cancel()}
new CR.Player({transcript, engine, settings, detect(text) -> Promise<lang>, region, wait(ms) -> Promise, isHidden() -> boolean, onChange(view)})
  .playAll() .playLast() .playFrom(turn, segmentIndex) .toggle() .pause() .stop()
  .move('passage'|'message', 1|-1) .update(settings) .transcriptChanged()
view = {state: 'idle'|'playing'|'paused'|'waiting'|'done', turn, turnIndex, turnCount, segment, sentence: {text, map, from, to},
        word: {from, to}|null, lang, languages: string[], notice: ''|'no-voice'|'no-match'|'blocked'}
```
**Rules**
- Every speak carries a run number; `cancel`, move and stop raise it, and callbacks from older runs are ignored.
- Skip segments that render to ''. Next sentence: speak at once in `end`. Next passage: `wait(250)`. Next message: `wait(500)`. All 0 when `isHidden()`.
- Pause keeps the index of the last word heard; `toggle` continues from that word. Changing rate or voice while playing restarts from that word.
- `move('passage', 1)` goes to the next segment with a different `group`; `-1` goes to the start of this group, or to the previous one if within the first sentence. While paused, moving updates the view but stays paused.
- Chunks: 600 characters for `localService`, 180 otherwise.
- Last segment of a streaming turn: state `waiting` until `transcriptChanged()` shows a further segment or the end of streaming.
- After the last message: `done`. With `autoRead`, a new assistant turn arriving in `idle` or `done` starts by itself.
- Language: `detect` once per turn on its full text, and again per segment with 60+ letters.
- `pickVoice` null -> stop, notice `no-voice`. `matches: false` -> read anyway, notice `no-match`. Error `not-allowed` -> `paused`, notice `blocked`. Other errors: retry the sentence once, then move on.
- Engine: resolve `voices()` on `voiceschanged` or after 1500 ms; keep a reference to the utterance; call `resume()` before `speak`; wait 60 ms after cancelling active speech; ignore `interrupted` and `canceled` errors.

- [ ] **Step 1:** tests, each checking what the fake engine was asked to say: reads both sides in order; two sentences give two utterances; pause after word 3 then toggle continues from word 3; next passage leaves a table; next message; `readMine: false` skips user turns; streaming waits, then continues; autoRead starts once; a late `end` after stop does nothing; each notice; hidden tab uses no waits; German turn asks for a German voice; error retried once, then skipped.
- [ ] **Step 2:** see them fail. **Step 3:** implement. **Step 4:** `npm test` passes. **Step 5:** commit "Speak the conversation".

### Task 3b: Corrections from review (`engine.js`, `player.js`)

Each item: add the test first, see it fail, then fix.

1. **Cancelled speech must not start.** `speak` right after `cancel` waits 60 ms, but a second `cancel` in that time does not stop it. The delayed start must check that its utterance is still the current one. New `test/engine.test.js` with a stub `speechSynthesis`: speak, cancel, speak, cancel within 60 ms, wait 100 ms: nothing further is spoken. Also cover: late `voiceschanged`, 1500 ms timeout, `interrupted`/`canceled` ignored, `resume` before `speak`.
2. **Detect language from the chat's own words only.** The text given to `detect` includes "You said:" and code descriptions, so a short German message can look English. Leave out segments of kind `speaker`, `table`, `code`, `note`, both per turn and per segment. Test: record what `detect` receives for a German turn with a code block; it contains only the paragraph text.
3. **Auto-read only replies being written.** When a chat loads, its old replies arrive as "new". Start by itself only if the last turn is an assistant turn that is `streaming` and was not known before. Tests: 6 finished turns arriving at once start nothing; a streaming one starts once and is read in full after it ends. Update the existing auto-read test to a streaming reply; this replaces the old rule.
4. **Moving must skip what is not spoken.** With `readMine` off, "previous message" lands on a user turn, which is silent, so it jumps back to where it was. `move` ignores segments and turns that render to nothing. Tests: previous message and previous passage with `readMine` off; table rows with `tables: 'mention'`.
5. **A replaced message must not end the reading.** If the current turn is no longer in `transcript.turns`, continue with the turn now at its last known index, from the next passage. Test: replace the turn being read, with one more after it: the later one is still read.
6. **`toggle` from `done` or `idle`** starts from the first turn, and a `no-match` notice is cleared on `done`. Tests for both.

Run `npm test`; commit "Fix speech timing, language and navigation".

### Task 4: Player on the page and extension files

**Files:** create `extension/manifest.json`, `background.js`, `highlight.css`, `src/highlight.js`, `src/panel.js`, `src/main.js`, `test/extension.test.js`, `test/fake-speech.js`

**Produces:** `CR.highlight.show(view)`, `CR.highlight.clear()`, `new CR.Panel({onAction(name, value)})` with `.render(view, settings, voices)`.

**Rules**
- Manifest: name "Chat Reader for Claude", version 1.0.0, `minimum_chrome_version` "116", permissions exactly as in the spec, content scripts in load order at `document_idle`, `highlight.css` as content CSS, the four commands with the spec's shortcuts, an action without popup.
- `highlight.css`: `::highlight(chat-reader-sentence)` background `rgb(31 95 191 / .16)`; `::highlight(chat-reader-word)` background `rgb(31 95 191 / .38)`.
- When `CR.locate` gives null: for `code`, `table`, `row`, `note` and `math` highlight the whole `segment.el`; for `speaker` highlight nothing but still scroll to it.
- Scroll along: when the sentence is above 12% or below 70% of the scroller, scroll it to 30%. Pause this for 6 s after wheel, touch or a scrolling key. No smooth scrolling with `prefers-reduced-motion`. A turn not on the page: `reveal` it first, only while visible and following.
- Panel: element `chat-reader-panel` with open shadow root, appended to `<html>`; remove an existing one first. Stop key events from leaving it. 320px wide, 20px from the right, 104px from the bottom, draggable by its header, always kept inside the window. System font, 14px; radius 14px. Icons are inline SVG. Every control has a visible focus ring, `aria-label` and tooltip; hit size at least 36px.
- Colours, light: surface #FFFFFF, text #1D2433, quiet #5C6577, line #DDE1E8, accent #1F5FBF, on accent #FFFFFF. Dark: surface #20252E, text #EEF1F6, quiet #A7B0C0, line #39414E, accent #7FB0FF, on accent #10151D. Dark when the page background is darker than 50%; re-check when `<html>` attributes change.
- Notices: `no-voice` "No voice is installed for this language. Pick one under Settings."; `no-match` "No {language} voice is installed, so this may sound wrong."; `blocked` "Press play once to allow sound."; nothing found "No messages found. Open a chat, or copy a page report so this can be fixed."; collecting "Collecting the conversation…"; done "End of the chat."
- `main.js`: settings and position in `chrome.storage.local`; `detect` uses `chrome.i18n.detectLanguage`, falling back to the turn's language, then "en"; a MutationObserver runs only while reading or with autoRead on, at most every 300 ms; stop when `conversationId()` changes; wrap `chrome.*` calls so an outdated copy fails quietly.
- Starting, in `main.js`: "Read the whole chat" and Alt+Shift+R from idle run `collectAll({from: 'top'})`, then `playAll()`. "From here" syncs, finds the first segment whose element ends below the top of the scroller, runs `collectAll({from: 'here'})`, then `playFrom`. "Last reply" scrolls to the bottom until no new turns appear, then `playLast()`. "Read aloud from here" uses the element that was right-clicked. Pressing stop while collecting cancels the start.
- After an awaited step, check that the same start is still wanted (chat not changed, not stopped).
- `detect` gives a language only when Chrome calls the result reliable; `region` is `navigator.language`.
- `background.js`: context menu; commands and the toolbar button send `{type: 'toggle'|'next'|'previous'|'stop'|'open'|'from-here'}` to the active tab. If nobody answers on a claude.ai tab, inject CSS and scripts, then send again. On install, inject into open claude.ai tabs. The toolbar button elsewhere opens https://claude.ai/recents.
- `test/fake-speech.js` replaces `speechSynthesis` and `SpeechSynthesisUtterance` in the content-script world (8 ms per word, word events, voices Samantha en-US default, Anna de-DE, Lana hr-HR, Google US English online) and appends each spoken text to `document.documentElement.dataset.spoken` as JSON. The test copies `extension/` to a temp folder and puts this script first in that copy's manifest. Serve `https://claude.ai/**` with `context.route`.

- [ ] **Step 1:** tests: one player appears; Read the whole chat speaks a 30-turn virtual chat in full and in order; both highlights exist while reading; pause stops, continue resumes; Last reply; From here; settings survive a reload; an empty page shows the "nothing found" text; changing the path stops; injecting twice leaves one player; clicking a control does not reach page key handlers; no page or console errors.
- [ ] **Step 2:** see them fail. **Step 3:** implement. **Step 4:** `npm test` passes. **Step 5:** save screenshots of idle, reading and settings in light and dark to `test/shots/`. **Step 6:** commit "Add the player".

### Task 4b: Corrections from review (`main.js`, `panel.js`, `player.js`, `highlight.css`)

Add a test first wherever behaviour is visible or audible.

1. **Stacking and place.** `.launcher` and `.panel` get `z-index: 2147483000`. The launcher moves to 104px from the bottom, like the panel, so it does not sit on Claude's send button. Test: a page element with `z-index: 1000` over that corner does not cover it (`elementFromPoint` gives the reader's host).
2. **Do not fight the reader's scrolling.** `reveal` in `show()` runs even just after manual scrolling, and starts again at once when it fails. Reveal and follow only in state `playing`, only when `Date.now() >= manualUntil`, and at most once per passage. Test: in a virtual chat, wheel far away while reading; the scroll position is not pulled back for 5 s, and is after 6 s.
3. **Starting again must silence the old reading.** `startAll`, `startFrom` and `startLast` call `player.stop()` first. Test: press "Last reply" while another message is read; nothing of the old message is spoken afterwards.
4. **Stop while collecting.** While the notice is "Collecting the conversation…", show the Stop button and disable the three start buttons.
5. **Speed belongs with the controls** (spec, item 3): move the speed slider from Settings to the reading block, on the same line as Stop. It must keep its value and focus while words are updated.
6. **Wrong language on short or numbered text.** Chrome calls "Answer 0, part 1." reliably Japanese. New pure function `CR.sureLanguage(text, result)` in `voices.js` returns a language or null: null if not reliable, if there are fewer than 20 letters, or if the script does not fit (ja, zh, ko, ru, uk, bg, mk, el, ar, fa, ur, he, iw, hi, bn, ta, te, th, ka, hy need at least half of the letters outside Latin). Remove digits before detecting. `main.js` uses it. This is the one allowed change to `voices.js`: add, do not alter.
7. **No sure language:** use the language last found in this chat, and "en" only if there is none. Test in `player.test.js`: a German turn, then a short "Ja, gern." is read by Anna.
8. **Highlight is too faint on dark pages.** Sentence `rgb(80 140 255 / .28)`, word `rgb(80 140 255 / .55)`.
9. **Copy page report gives no answer.** After copying, the button says "Copied" for 2 s; if it fails, "Could not copy". Test that the clipboard text contains `turns found` and no chat text.

Also add tests for what Task 4 left out: "Read aloud from here" (dispatch `contextmenu` on a paragraph, then send `from-here` from the service worker), and a Claude tab that was open without the content script (remove it from the test copy's manifest entry is not needed: call `inject` from the service worker twice and check one working player).

Update the screenshots, look at them, run `npm test`, commit "Polish the player".

### Task 5: Icons, guide, package

**Files:** create `extension/icons/{16,32,48,128}.png`, `extension/README.md`, `dist/chat-reader-for-claude.zip`

- [ ] **Step 1:** icon: rounded square #1F5FBF, three white text lines at the left, two white sound arcs at the right; at 16px one line fewer. Not Claude's logo. Reference them in the manifest.
- [ ] **Step 2:** README, at most 40 lines: install, use, shortcuts, privacy (online voices), what to do when nothing is read. Say to reload the Claude tab after updating the extension.
- [ ] **Step 3:** real speech check: in Chrome under Xvfb with `--enable-speech-dispatcher` and espeak-ng, read a 3-turn chat and record whether start and end events arrive. Report the result; do not change product code for this environment.
- [ ] **Step 4:** zip with top folder `chat-reader-for-claude/`, no tests or docs. Load the unzipped copy in Chrome and confirm the player appears.
- [ ] **Step 5:** commit "Package the extension".
