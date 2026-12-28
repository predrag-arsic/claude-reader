// Marks the sentence and word being read on the page, with the CSS Custom Highlight API so that
// Claude's own DOM is never changed, and keeps that sentence on screen while it is read.
(function (CR) {
  'use strict';

  const SENTENCE = 'chat-reader-sentence';
  const WORD = 'chat-reader-word';
  // Where the sentence may sit on the scroller before it is brought back to this share of it.
  const TOP_LIMIT = 0.12;
  const BOTTOM_LIMIT = 0.7;
  const TARGET = 0.3;
  // These kinds have no words to locate, so the whole block is marked instead.
  const WHOLE_BLOCK = new Set(['code', 'table', 'row', 'note', 'math']);

  const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  const registry = () => globalThis.CSS?.highlights ?? null;

  const scrollerBox = (scroller) => (scroller === document.scrollingElement
    ? { top: 0, height: globalThis.innerHeight }
    : scroller.getBoundingClientRect());

  // Brings the sentence to 30% of the scroller when it is too near either edge.
  const followInto = (rect, scroller) => {
    const box = scrollerBox(scroller);
    if (!rect.height && !rect.width) return;
    const relative = (rect.top - box.top) / box.height;
    if (relative >= TOP_LIMIT && relative <= BOTTOM_LIMIT) return;
    const offset = rect.top - box.top - TARGET * box.height;
    scroller.scrollTo({ top: scroller.scrollTop + offset, behavior: reducedMotion() ? 'instant' : 'smooth' });
  };

  CR.highlight = {
    /** Shows the sentence and word of a player view. With follow, the page scrolls along. */
    show(view, { follow = false, scroller = null } = {}) {
      const reg = registry();
      if (!reg) return;
      reg.delete(SENTENCE);
      reg.delete(WORD);
      const segment = view.segment;
      if (!segment || !view.sentence) return;

      let range = CR.locate(segment, view.sentence.map, view.sentence.from, view.sentence.to);
      if (!range && WHOLE_BLOCK.has(segment.kind) && segment.el?.isConnected) {
        range = document.createRange();
        range.selectNodeContents(segment.el);
      }
      if (range) reg.set(SENTENCE, new Highlight(range));

      if (view.word) {
        const word = CR.locate(segment, view.sentence.map, view.word.from, view.word.to);
        if (word) reg.set(WORD, new Highlight(word));
      }

      if (follow) {
        const rect = range ? range.getBoundingClientRect() : segment.el?.isConnected ? segment.el.getBoundingClientRect() : null;
        if (rect) followInto(rect, scroller ?? CR.page.scroller());
      }
    },

    clear() {
      const reg = registry();
      reg?.delete(SENTENCE);
      reg?.delete(WORD);
    },
  };
})((globalThis.ChatReader ??= {}));
