# Spec: Chat Reader for Claude

Implements `1-intent.md`. Chrome extension, Manifest V3, plain JavaScript, no build step, no dependencies, no network requests.

## What the person sees
1. A round button at the lower right of claude.ai opens the player. The player can be dragged; its position is remembered.
2. Idle: **Read the whole chat** (main button), **From here** (first passage on screen), **Last reply**.
3. Reading: who is speaking, "Message 3 of 12", the current sentence with the current word marked, and five controls: previous message, previous passage, pause/continue, next passage, next message. Also speed and stop.
4. The sentence and word being read are highlighted on the page, and the page scrolls along. Manual scrolling pauses that for 6 seconds.
5. Right-click > **Read aloud from here**. Shortcuts: Alt+Shift+R play/pause, Alt+Shift+Period next, Alt+Shift+Comma previous, Alt+Shift+S stop.
6. Settings, inside the player: speed 0.6-2.5, one voice per language found in the chat, read my messages (on), say who is speaking (on), code (Describe / Read every line / Skip), tables (Row by row / Only mention), read new replies automatically (off), scroll along (on), Copy page report.

## How it reads
| Content | Spoken as |
|---|---|
| Start of a message | "You said:" / "Claude said:" |
| Paragraph, heading, list item | own passage; numbered items keep their number |
| Inline code, links, signs, abbreviations | natural words (built: `speech-text.js`) |
| Code block | description, or every line (built: `code-block.js`) |
| Table | row count and columns, then "first cell. Column: value; Column: value." |
| Formula | words (built: `math.js`) |
| Quote, image, embedded view, attachment | announced with a short phrase |
| Buttons, status and thinking lines, source chips, hidden text | never spoken |

Language is detected per message, and per passage of 60+ letters. Announcements exist in English, German and Serbian/Croatian/Bosnian; in other languages they are spoken in English by an English voice. If no voice fits, the player says so in text. Online voices are used only when picked, and are labelled "online: text is sent to the voice provider".

## Claude's page (reported by public sources, Oct-Dec 2026; not checked live)
- **Current:** `transcript-list` > `transcript-sizer` > `transcript-spacer` + `transcript-row` (all `data-testid`). Only rows near the screen exist. Replies are `[data-testid="assistant-message"]` with `data-is-streaming`, containing `h2.sr-only`, `[data-cds="TurnStatus"]`, `.standard-markdown` (or `.progressive-markdown` while streaming) and `[data-testid="message-actions"]`. User text is `[data-testid="user-message"]`.
- **Older:** `[data-test-render-count]` wrappers, replies `.font-claude-response` inside `[data-is-streaming]`. All messages exist.
- **Fallback:** any `.standard-markdown`/`.progressive-markdown` counts as a reply.

Claude's markup changes often. If no message is found, say so and offer **Copy page report**: tag names, test ids, classes and text lengths, never chat text.

## Behaviour that matters
- **Whole chat:** before reading, scroll through once to collect every message, so reading continues in a background tab. Limit 10 s; later messages are collected on the way.
- **Position** survives Claude redrawing or removing a message.
- **Streaming reply:** read finished passages; wait for the last one until the reply ends.
- **Pause** cancels speech and continues from the last spoken word. Browser pause is unreliable for online voices.
- **Utterances:** one sentence each, cut at 600 characters (local voice) or 180 (online).
- **Gaps:** 0 ms between sentences, 250 ms between passages, 500 ms between messages; all 0 when the tab is hidden.
- **Switching chats** stops reading.
- **Permissions:** `storage`, `contextMenus`, `scripting`, host `https://claude.ai/*`.

## Approaches considered
1. **Read the page + browser voices (chosen).** Free, private, works offline. Needs upkeep when Claude changes its page.
2. Read through Claude's internal web interface. Complete text at once, but undocumented, and highlighting would need a second copy of the logic.
3. Cloud voices (ElevenLabs, OpenAI). Better sound, but needs a key, costs money and sends chats elsewhere.
