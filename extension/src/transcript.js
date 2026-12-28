// Keeps the whole conversation in order. Claude only keeps the rows near the screen,
// so each look at the page is a window of the chat; this lines that window up with the
// messages already seen, and scrolls to collect the rest.
(function (CR) {
  'use strict';

  const BUDGET_TO_REVEAL_MS = 3000;
  const STEP = 0.8; // of a screen, so the rows at the edge are seen twice
  const REACHES_END = 1.2; // of a screen: closer than this to the end counts as the end

  // Two animation frames, or 120 ms if frames are paused (background tab).
  const pause = () => new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    requestAnimationFrame(() => requestAnimationFrame(finish));
    setTimeout(finish, 120);
  });

  const atBottom = (scroller) => scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;

  // Where an edge of an element sits inside the scrolled content. The document's own
  // scroller is measured from its top edge already, so it gets no scroll offset.
  const inContent = (scroller, el, edge) => {
    const offset = scroller === document.scrollingElement ? 0 : scroller.scrollTop;
    return el.getBoundingClientRect()[edge] - scroller.getBoundingClientRect().top + offset;
  };

  // Hidden content above or below the mounted turns, measured in screens.
  const gaps = (scroller, mounted) => {
    const first = mounted[0];
    const last = mounted[mounted.length - 1];
    return {
      above: inContent(scroller, first, 'top'),
      below: scroller.scrollHeight - inContent(scroller, last, 'bottom'),
      limit: REACHES_END * scroller.clientHeight,
    };
  };

  class Transcript {
    constructor(page = CR.page) {
      this.page = page;
      this.turns = [];
      this.known = new WeakMap(); // element -> Turn, for the elements mounted so far
      this.windowStart = -1;
    }

    /** Re-reads the mounted turns. Returns true when a message was added or its content changed. */
    sync() {
      const mounted = this.page.findTurns();
      if (!mounted.length) {
        this.turns.forEach((turn) => { turn.el = null; });
        return false;
      }
      const scroller = this.page.scroller();
      const prints = mounted.map(({ el, role }) => this.page.printOf(el, role));
      const streams = mounted.map(({ el }) => this.page.isStreaming(el));
      const aligned = this.#alignment(mounted, prints, streams);
      const s = aligned ?? this.turns.length;

      // A window that starts before the known turns: those come first, so they are prepended.
      // Afterwards mounted[i] is turns[i], which is what the loop below relies on.
      let changed = false;
      let first = 0;
      let base = s;
      if (s < 0) {
        first = -s;
        this.turns.unshift(...mounted.slice(0, first).map((m, i) => this.#fresh(m, prints[i], streams[i])));
        base = 0;
        changed = true;
      }

      let mismatch = false;
      for (let i = first; i < mounted.length; i++) {
        const j = base + i;
        const turn = this.turns[j];
        if (turn === undefined) {
          this.turns.push(this.#fresh(mounted[i], prints[i], streams[i]));
          changed = true;
        } else if (this.known.get(mounted[i].el) === turn || turn.print === prints[i] || turn.streaming) {
          changed = this.#update(turn, mounted[i], prints[i], streams[i]) || changed;
        } else {
          // Only this message changed: the others around it are still valid.
          this.turns[j] = this.#fresh(mounted[i], prints[i], streams[i]);
          mismatch = true;
          changed = true;
        }
      }

      // Messages after the window are dropped only when the window is at the end of the chat:
      // otherwise they are unseen messages that are still correct.
      const end = base + mounted.length;
      const gap = gaps(scroller, mounted.map((m) => m.el));
      if (mismatch && gap.below <= gap.limit) this.turns.length = end;

      mounted.forEach((m, i) => {
        const turn = this.turns[base + i];
        if (turn) turn.top = inContent(scroller, m.el, 'top');
      });
      this.windowStart = base;
      const onPage = new Set(mounted.map((m) => m.el));
      this.turns.forEach((turn) => { if (!onPage.has(turn.el)) turn.el = null; });
      return changed;
    }

    /** Collects every message: scrolls through the chat, syncing at each step. */
    async collectAll({ from = 'top', budgetMs = 10000 } = {}) {
      this.sync();
      const scroller = this.page.scroller();
      const mounted = this.page.findTurns().map((m) => m.el);
      if (!mounted.length) return;
      const gap = gaps(scroller, mounted);
      if (gap.above <= gap.limit && gap.below <= gap.limit) return;

      const start = scroller.scrollTop;
      const deadline = Date.now() + budgetMs;
      let position = from === 'top' ? 0 : start;
      scroller.scrollTo({ top: position, behavior: 'instant' });
      for (;;) {
        await pause();
        this.sync();
        if (atBottom(scroller) || Date.now() >= deadline) break;
        position += STEP * scroller.clientHeight;
        scroller.scrollTo({ top: position, behavior: 'instant' });
      }
      scroller.scrollTo({ top: start, behavior: 'instant' });
      this.sync();
    }

    /** Scrolls until the turn is on the page. Returns its element, or null within 3 seconds. */
    async reveal(turn) {
      if (turn.el?.isConnected) return turn.el;
      const index = this.turns.indexOf(turn);
      if (index < 0) return null;
      const scroller = this.page.scroller();
      const deadline = Date.now() + BUDGET_TO_REVEAL_MS;
      // Jump to where the turn was last seen; stepping from the bottom of a long chat would not finish in time.
      if (turn.top !== undefined) {
        scroller.scrollTo({ top: turn.top, behavior: 'instant' });
        await pause();
        this.sync();
        if (turn.el?.isConnected) return turn.el;
      }
      while (Date.now() < deadline) {
        const before = scroller.scrollTop;
        const up = index < this.windowStart;
        scroller.scrollTo({ top: before + (up ? -STEP : STEP) * scroller.clientHeight, behavior: 'instant' });
        await pause();
        this.sync();
        if (turn.el?.isConnected) return turn.el;
        if (scroller.scrollTop === before) break;
      }
      return null;
    }

    reset() {
      this.turns = [];
      this.known = new WeakMap();
      this.windowStart = -1;
    }

    // Where the mounted window starts in this.turns (negative when it starts before them), or
    // null when no place fits. A place is good when more messages agree than disagree.
    #alignment(mounted, prints, streams) {
      const known = mounted.findIndex(({ el }) => this.known.has(el) && this.turns.includes(this.known.get(el)));
      if (known >= 0) return this.turns.indexOf(this.known.get(mounted[known].el)) - known;

      // The last mounted turn, and a streaming reply, may still be changing, so they are not
      // held against a place.
      let best = null;
      const last = mounted.length - 1;
      for (let s = -last; s <= this.turns.length; s++) {
        let equal = 0;
        let unequal = 0;
        for (let i = 0; i <= last; i++) {
          const j = s + i;
          if (j < 0) continue;
          if (j >= this.turns.length) break;
          const turn = this.turns[j];
          if (prints[i] === turn.print) equal++;
          else if (i !== last && !streams[i] && !turn.streaming) unequal++;
        }
        const score = equal - unequal;
        if (equal > 0 && score > 0 && (best === null || score >= best.score)) best = { s, score };
      }
      return best ? best.s : null;
    }

    #fresh(m, print, streaming) {
      const turn = { role: m.role, print, el: m.el, segments: this.page.readTurn(m.el, m.role), streaming, top: undefined };
      this.known.set(m.el, turn);
      return turn;
    }

    #update(turn, m, print, streaming) {
      const changed = turn.print !== print || turn.streaming !== streaming;
      // Segments hold references into the page, so they are read again when the element is new.
      if (turn.el !== m.el || turn.print !== print) turn.segments = this.page.readTurn(m.el, m.role);
      turn.el = m.el;
      turn.print = print;
      turn.streaming = streaming;
      this.known.set(m.el, turn);
      return changed;
    }
  }

  CR.Transcript = Transcript;
})((globalThis.ChatReader ??= {}));
