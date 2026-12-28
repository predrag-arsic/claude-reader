// Walks through the conversation and speaks it, one utterance at a time, through an engine.
// Everything the player is asked to say goes through engine.speak; tests read that log.
(function (CR) {
  'use strict';

  CR.DEFAULTS = {
    rate: 1, chosen: {}, readMine: true, sayWho: true, code: 'describe', tables: 'rows', autoRead: false, follow: true,
  };

  const LOCAL_MAX = 600; // characters per utterance for a voice on this computer
  const NATURAL_MAX = 250; // the natural voices hold about this much, and start sooner on less
  const AHEAD = 4; // pieces made ready while one is spoken
  const ONLINE_MAX = 180; // and for a voice that sends the text elsewhere
  const PASSAGE_GAP = 250;
  const MESSAGE_GAP = 500;
  const DETECT_AT = 60; // letters before a passage gets its own language check
  const TRIES = 2;

  const maxFor = (voice) => (voice.natural ? NATURAL_MAX : voice.localService ? LOCAL_MAX : ONLINE_MAX);

  const letters = (text) => (text.match(/\p{L}/gu) ?? []).length;
  // Our own words (names of speakers, table and code phrases, notes) say nothing about the chat's language.
  const OWN_WORDS = new Set(['speaker', 'table', 'code', 'note']);
  const sameJSON = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // The end of the word that starts at `at`, not going past `limit`.
  const wordEnd = (text, at, limit) => {
    let end = at;
    while (end < limit && !/\s/.test(text[end])) end++;
    return end;
  };

  class Player {
    constructor({ transcript, engine, settings = {}, detect, region, wait, isHidden = () => false, onChange = () => {} }) {
      this.transcript = transcript;
      this.engine = engine;
      this.detect = detect;
      this.region = region;
      this.wait = wait;
      this.isHidden = isHidden;
      this.onChange = onChange;
      this.settings = { ...CR.DEFAULTS, ...settings };

      this.run = 0; // every change of position raises this; callbacks from older runs are ignored
      this.state = 'idle';
      this.cursor = null; // {turn, si, ci}: segment index and character index where reading goes on
      this.heard = null; // the position of the last word heard, where pause continues from
      this.sentence = null;
      this.word = null;
      this.lang = '';
      this.notice = '';
      this.languages = new Set();
      this.chatLang = ''; // the language Chrome was last sure of in this chat
      this.voices = null;
      this.fellBack = false; // the natural voice failed and another one took over
      this.pending = null; // resolves the utterance in progress
      this.last = null; // {turn, group} of the passage spoken last, for the gaps
      this.turnLangs = new WeakMap();
      this.segLangs = new WeakMap();
      this.seen = transcript.turns.length; // messages that existed when the player was made
      this.turnAt = -1; // where the message being read sat in the chat the last time it was seen
    }

    playAll() {
      if (this.transcript.turns.length) this.playFrom(this.transcript.turns[0], 0);
    }

    playLast() {
      const reply = [...this.transcript.turns].reverse().find((t) => t.role === 'assistant');
      if (reply) this.playFrom(reply, 0);
    }

    playFrom(turn, si = 0) {
      // A new start has no passage before it, so the first gap is not owed to anything.
      this.last = null;
      this.#start({ turn, si, ci: 0 });
    }

    toggle() {
      if (this.state === 'playing' || this.state === 'waiting') this.pause();
      else if (this.state === 'paused' && this.cursor) this.#start(this.cursor);
      else this.playAll();
    }

    pause() {
      if (this.state !== 'playing' && this.state !== 'waiting') return;
      this.#halt();
      if (this.heard) this.cursor = { ...this.heard };
      this.state = 'paused';
      this.#emit();
    }

    /** A different chat: its reading stops and it does not inherit the language of the one before. */
    newChat() {
      this.stop();
      this.chatLang = '';
      this.languages = new Set();
    }

    stop() {
      this.#halt();
      this.last = null;
      this.cursor = null;
      this.heard = null;
      this.sentence = null;
      this.word = null;
      this.notice = '';
      this.state = 'idle';
      this.#emit();
    }

    /** Moves by passage or by message. While playing it restarts there; while paused it only moves. */
    move(kind, dir) {
      const turns = this.transcript.turns;
      const here = this.cursor;
      if (kind === 'message') {
        const at = here ? turns.indexOf(here.turn) : -1;
        let index = dir > 0 ? at + 1 : Math.max(0, at - 1);
        while (index >= 0 && index < turns.length && !this.#turnSpeaks(turns[index])) index += dir;
        if (index < 0 || index >= turns.length) return;
        this.#goTo({ turn: turns[index], si: 0, ci: 0 });
        return;
      }
      const starts = this.#passageStarts();
      const position = here ? this.#positionOf(here) : [-1, -1];
      if (dir > 0) {
        const next = starts.find((s) => this.#before(position, this.#positionOf(s)));
        if (next) this.#goTo(next);
        return;
      }
      let index = -1;
      starts.forEach((s, i) => { if (!this.#before(position, this.#positionOf(s))) index = i; });
      if (index < 0) return;
      const current = starts[index];
      const inFirstSentence = here && here.turn === current.turn && here.si === current.si
        && here.ci < this.#firstSentenceEnd(current);
      const target = inFirstSentence && index > 0 ? starts[index - 1] : current;
      this.#goTo(target);
    }

    update(next) {
      const before = this.settings;
      this.settings = { ...this.settings, ...next };
      const changed = before.rate !== this.settings.rate || !sameJSON(before.chosen, this.settings.chosen);
      if (changed && this.state === 'playing') {
        const from = this.heard ?? this.cursor;
        if (from) this.#start({ ...from });
      }
      this.#emit();
    }

    /** Called after the transcript changed: continues a waiting reply, or starts a new one. */
    transcriptChanged() {
      const turns = this.transcript.turns;
      if (this.state === 'waiting' && this.cursor) {
        this.#start({ ...this.cursor });
      } else if (this.settings.autoRead && (this.state === 'idle' || this.state === 'done')) {
        // Only a reply that is being written now; the replies of an opened chat are not news.
        const last = turns.at(-1);
        if (last?.role === 'assistant' && last.streaming && turns.slice(this.seen).includes(last)) this.playFrom(last, 0);
      }
      this.seen = turns.length;
    }

    view() {
      const cursor = this.cursor;
      return {
        state: this.state,
        turn: cursor?.turn ?? null,
        turnIndex: cursor ? this.transcript.turns.indexOf(cursor.turn) : -1,
        turnCount: this.transcript.turns.length,
        segment: cursor?.turn.segments[cursor.si] ?? null,
        sentence: this.sentence,
        word: this.word,
        lang: this.lang,
        languages: [...this.languages],
        notice: this.notice,
      };
    }

    // ---- positions ----

    #positionOf(c) {
      return [this.transcript.turns.indexOf(c.turn), c.si];
    }

    // True when position a comes strictly before position b.
    #before(a, b) {
      return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
    }

    // Whether a segment says anything with the current settings (a user message may be left out).
    #speaks(segment) {
      return CR.renderSegment(segment, this.lang || 'en', this.settings).text !== '';
    }

    #turnSpeaks(turn) {
      return turn.segments.some((segment) => this.#speaks(segment));
    }

    // The first spoken segment of each passage in the whole chat. Table rows share their table's group.
    #passageStarts() {
      const starts = [];
      for (const turn of this.transcript.turns) {
        turn.segments.forEach((segment, si) => {
          if (!this.#speaks(segment)) return;
          const previous = turn.segments.slice(0, si).reverse().find((s) => this.#speaks(s));
          if (!previous || previous.group !== segment.group) starts.push({ turn, si, ci: 0 });
        });
      }
      return starts;
    }

    #firstSentenceEnd(start) {
      const text = CR.renderSegment(start.turn.segments[start.si], this.lang || 'en', this.settings).text;
      const first = CR.sentences(text, this.lang || 'en')[0];
      return first ? text.slice(0, first[1]).trimEnd().length : 0;
    }

    // ---- running ----

    #goTo(target) {
      if (this.state === 'paused') {
        this.#halt();
        this.cursor = { ...target };
        this.heard = null;
        this.sentence = null;
        this.word = null;
        this.#emit();
        return;
      }
      this.#start({ ...target });
    }

    #start(cursor) {
      this.#halt();
      this.cursor = cursor;
      this.turnAt = this.transcript.turns.indexOf(cursor.turn);
      this.heard = null;
      this.sentence = null;
      this.word = null;
      this.state = 'playing';
      this.#emit();
      this.#loop(this.run);
    }

    // Stops whatever is being spoken, and makes every callback still in flight stale.
    #halt() {
      this.run++;
      this.engine.cancel();
      const pending = this.pending;
      this.pending = null;
      pending?.({ cancelled: true });
    }

    #emit() {
      this.onChange(this.view());
    }

    async #loop(id) {
      const live = () => id === this.run;
      while (live()) {
        const cur = this.cursor;
        if (!cur) return;
        const turn = cur.turn;
        const at = this.transcript.turns.indexOf(turn);
        if (at < 0) {
          // The message being read was replaced. Carry on in the message now at its place, after the
          // passage that was being read, or with the message after it when there is nothing left of it.
          const replacement = this.transcript.turns[this.turnAt];
          if (!replacement) return this.#finish();
          this.cursor = { turn: replacement, si: this.#nextPassageAt(replacement, cur.si), ci: 0 };
          continue;
        }
        this.turnAt = at;

        // The last passage of a reply still being written is not read until the reply has ended.
        if (turn.streaming && cur.si >= turn.segments.length - 1) {
          this.state = 'waiting';
          this.#emit();
          return;
        }
        if (cur.si >= turn.segments.length) {
          const next = this.transcript.turns[at + 1];
          if (!next) return this.#finish();
          this.cursor = { turn: next, si: 0, ci: 0 };
          continue;
        }

        const segment = turn.segments[cur.si];
        const lang = await this.#turnLang(turn);
        if (!live()) return;
        const rendered = await this.#render(segment, lang);
        if (!live()) return;
        if (!rendered.text) {
          cur.si++;
          cur.ci = 0;
          continue;
        }
        if (cur.ci >= rendered.text.length) {
          cur.si++;
          cur.ci = 0;
          continue;
        }

        if (!this.voices?.length) this.voices = (await this.engine.voices()) ?? [];
        if (!live()) return;
        const picked = CR.pickVoice(this.voices, rendered.lang, { chosen: this.settings.chosen, region: this.region });
        if (!picked.voice) {
          this.#halt();
          this.cursor = null;
          this.state = 'idle';
          this.notice = 'no-voice';
          this.#emit();
          return;
        }

        if (cur.ci === 0) {
          const gap = this.isHidden() ? 0 : this.#gapBefore(turn, segment);
          this.last = { turn, group: segment.group };
          if (gap) {
            await this.wait(gap);
            if (!live()) return;
          }
        }

        const [from, to] = this.#pieces(rendered.text, rendered.lang, maxFor(picked.voice)).find(([, end]) => cur.ci < end);
        const start = Math.max(cur.ci, from);
        // Where reading is now: the start of the piece being spoken, so moving sees the right place.
        cur.ci = start;
        this.lang = rendered.lang;
        this.notice = !picked.matches ? 'no-match' : this.fellBack ? 'natural-failed' : '';
        this.sentence = { text: rendered.text, map: rendered.map, from, to };
        this.word = null;
        this.#emit();

        const speaking = this.#speakPiece(rendered, start, to, picked.voice, id);
        if (picked.voice.natural) this.#prepareAfter(turn, cur.si, to, id);
        const outcome = await speaking;
        if (!live()) return;
        if (outcome === 'natural-failed') {
          // The natural voice is gone from the list now; the same sentence is read by the next best.
          this.fellBack = true;
          this.voices = null;
          continue;
        }
        if (outcome === 'blocked' || outcome === 'silent' || outcome === 'taken') {
          this.state = 'paused';
          this.notice = outcome === 'taken' ? '' : outcome; // another tab reads now; that speaks for itself
          this.#emit();
          return;
        }
        // A piece that fails twice is skipped; reading goes on with the next one.
        this.heard = null;
        cur.ci = to;
      }
    }

    #finish() {
      this.cursor = null;
      this.heard = null;
      this.sentence = null;
      this.word = null;
      this.state = 'done';
      this.#emit();
    }

    // The segment index where the passage after the one at `si` starts; the segments count if none.
    #nextPassageAt(turn, si) {
      const segments = turn.segments;
      if (si >= segments.length) return segments.length;
      const group = segments[si].group;
      let next = si;
      while (next < segments.length && segments[next].group === group) next++;
      return next;
    }

    // Speaks one piece of text, trying again once after an error. Returns 'done', 'failed' or 'blocked'.
    async #speakPiece(rendered, from, to, voice, id) {
      for (let attempt = 0; attempt < TRIES; attempt++) {
        const result = await this.#say(rendered.text, from, to, voice, rendered.lang, id);
        if (id !== this.run) return 'cancelled';
        if (result.ok) return 'done';
        if (result.error === 'not-allowed') return 'blocked';
        if (['silent', 'taken', 'natural-failed'].includes(result.error)) return result.error;
      }
      return 'failed';
    }

    #say(text, from, to, voice, lang, id) {
      const chunk = text.slice(from, to);
      return new Promise((resolve) => {
        this.pending = resolve;
        this.engine.speak({ text: chunk, voice, rate: this.settings.rate, lang }, {
          loading: () => {
            if (id !== this.run) return;
            this.notice = 'loading';
            this.#emit();
          },
          start: () => {
            if (id !== this.run || this.notice !== 'loading') return;
            this.notice = '';
            this.#emit();
          },
          word: (index) => {
            if (id !== this.run) return;
            const at = from + index;
            this.word = { from: at, to: wordEnd(text, at, to) };
            this.heard = { turn: this.cursor.turn, si: this.cursor.si, ci: at };
            this.#emit();
          },
          end: () => {
            if (this.pending === resolve) this.pending = null;
            resolve({ ok: true });
          },
          error: (code) => {
            if (this.pending === resolve) this.pending = null;
            resolve({ ok: false, error: code });
          },
        });
      });
    }

    // Natural voices need a moment per sentence, so the next few are made while this one is spoken.
    async #prepareAfter(turn, si, ci, id) {
      let left = AHEAD;
      let at = this.transcript.turns.indexOf(turn);
      for (let t = turn; t && left > 0; t = this.transcript.turns[++at], si = 0, ci = 0) {
        // The last passage of a reply still being written can change.
        const count = t.segments.length - (t.streaming ? 1 : 0);
        for (; si < count && left > 0; si++, ci = 0) {
          const rendered = await this.#render(t.segments[si], await this.#turnLang(t));
          if (id !== this.run) return;
          if (!rendered.text) continue;
          const { voice } = CR.pickVoice(this.voices ?? [], rendered.lang, { chosen: this.settings.chosen, region: this.region });
          if (!voice?.natural) return;
          for (const [from, to] of this.#pieces(rendered.text, rendered.lang, maxFor(voice))) {
            if (from < ci || left === 0) continue;
            left--;
            this.engine.prepare?.({ text: rendered.text.slice(from, to), voice, rate: this.settings.rate });
          }
        }
        if (t.streaming) return;
      }
    }

    #gapBefore(turn, segment) {
      if (!this.last) return 0;
      if (this.last.turn !== turn) return MESSAGE_GAP;
      return this.last.group !== segment.group ? PASSAGE_GAP : 0;
    }

    // Sentences, each cut further where one is longer than an utterance may be.
    #pieces(text, lang, max) {
      const spans = [];
      for (const [start, end] of CR.sentences(text, lang)) {
        if (end - start <= max) spans.push([start, end]);
        else for (const [from, to] of CR.chunks(text.slice(start, end), max)) spans.push([start + from, start + to]);
      }
      // The spaces between sentences are not spoken, so they are left out of each piece.
      return spans
        .map(([start, end]) => {
          let from = start;
          let to = end;
          while (from < to && /\s/.test(text[from])) from++;
          while (to > from && /\s/.test(text[to - 1])) to--;
          return [from, to];
        })
        .filter(([from, to]) => to > from);
    }

    async #turnLang(turn) {
      const count = turn.segments.length;
      const known = this.turnLangs.get(turn);
      if (known && known.count === count) return known.lang;
      const text = turn.segments
        .filter((s) => !OWN_WORDS.has(s.kind))
        .map((s) => CR.renderSegment(s, 'en', this.settings).text)
        .join(' ');
      let lang = this.chatLang || 'en';
      if (letters(text)) {
        // Short replies are not sure enough for Chrome; they take the language of the chat so far.
        const found = await this.detect(text);
        if (found) this.chatLang = found;
        lang = found || this.chatLang || 'en';
        this.languages.add(lang);
      }
      this.turnLangs.set(turn, { count, lang });
      return lang;
    }

    // The passage in its own language when it is long enough to tell, else the message's language.
    async #render(segment, lang) {
      const first = CR.renderSegment(segment, lang, this.settings);
      if (OWN_WORDS.has(segment.kind) || letters(first.text) < DETECT_AT) return first;
      const known = this.segLangs.get(segment);
      let segLang;
      if (known && known.text === first.text) {
        segLang = known.lang;
      } else {
        const found = await this.detect(first.text);
        if (found) this.chatLang = found;
        segLang = found || lang;
        this.segLangs.set(segment, { text: first.text, lang: segLang });
        this.languages.add(segLang);
      }
      return segLang === lang ? first : CR.renderSegment(segment, segLang, this.settings);
    }
  }

  CR.Player = Player;
})((globalThis.ChatReader ??= {}));
