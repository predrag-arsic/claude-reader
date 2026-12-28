# Intent: Chat Reader for Claude

**What was asked for:** a Chrome plugin that reads out the Claude conversation in the window, with complete understanding.

**What we take that to mean:** press one button and hear the whole conversation, both sides, from first message to last, and be able to follow it by ear alone. The listener should know who is speaking and what a table, code block or formula contains, without looking at the screen.

**Why build it:** Claude has a "Read aloud" button, but it reads one reply at a time. It skips code, does not read your own messages, and cannot read new replies automatically.

**It succeeds if**
- the whole chat is read in order with one press, even when Claude keeps only part of it on the page;
- nothing is skipped silently: code, tables and formulas are at least described;
- you can work in another tab while it reads;
- the text stays on the computer unless you choose an online voice.

**It fails if** it reads buttons, menus or "Thought for 12s" aloud, loses its place, reads German with an English voice without saying so, or covers Claude's send button for good.

**Not in this version:** summarising or explaining the chat, reading Claude's thinking, saving audio files, sites other than claude.ai, publishing in the Chrome Web Store.

**Assumption to correct if wrong:** "complete understanding" means the listener can fully follow the chat. It does not mean AI-written explanations.
