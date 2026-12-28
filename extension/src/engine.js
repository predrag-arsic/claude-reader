// The browser's speech: lists the voices and speaks one utterance at a time. Chrome drops an
// utterance that nothing refers to, so the current one is kept here until it ends.
(function (CR) {
  'use strict';

  const VOICES_WAIT_MS = 1500;
  // Chrome needs a moment after cancel() before it accepts new speech.
  const AFTER_CANCEL_MS = 60;

  // A voice that has not started by now will not start; the person is told instead of left waiting.
  const START_LIMIT_MS = 8000;

  let current = null;
  let cancelledAt = 0;

  const synth = () => globalThis.speechSynthesis;

  // Only the voices the computer itself offers; the natural ones are added in voices().
  const system = {
    voices() {
      const s = synth();
      if (!s) return Promise.resolve([]);
      const found = s.getVoices();
      if (found.length) return Promise.resolve(found);
      // Chrome fills the list late; either the change event or a timeout ends the wait.
      return new Promise((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          s.removeEventListener('voiceschanged', finish);
          resolve(s.getVoices());
        };
        const timer = setTimeout(finish, VOICES_WAIT_MS);
        s.addEventListener('voiceschanged', finish);
      });
    },

    speak({ text, voice, rate, lang }, handlers) {
      const s = synth();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice?.lang ?? lang ?? '';
      utterance.rate = rate;
      current = utterance;
      utterance.onboundary = (event) => {
        if (current === utterance && event.name === 'word') handlers.word(event.charIndex);
      };
      let limit = null;
      utterance.onstart = () => clearTimeout(limit);
      utterance.onend = () => {
        clearTimeout(limit);
        if (current !== utterance) return;
        current = null;
        handlers.end();
      };
      utterance.onerror = (event) => {
        clearTimeout(limit);
        if (current !== utterance) return;
        current = null;
        // Cancelling on purpose is not a failure; the player knows it asked for that.
        if (event.error === 'interrupted' || event.error === 'canceled') return;
        handlers.error(event.error);
      };
      const go = () => {
        // A cancel during the wait makes this utterance stale; it must not start.
        if (current !== utterance) return;
        s.resume();
        s.speak(utterance);
        limit = setTimeout(() => {
          if (current !== utterance) return;
          current = null;
          s.cancel();
          handlers.error('silent');
        }, START_LIMIT_MS);
      };
      const wait = AFTER_CANCEL_MS - (Date.now() - cancelledAt);
      if (wait > 0) setTimeout(go, wait);
      else go();
    },

    cancel() {
      const s = synth();
      // The pause after a cancel is only needed when something was actually speaking.
      if (s?.speaking || s?.pending) cancelledAt = Date.now();
      current = null;
      s?.cancel();
    },
  };

  const natural = () => CR.natural; // absent when that file is not loaded

  CR.engine = {
    async voices() {
      return [...(natural()?.voices() ?? []), ...await system.voices()];
    },
    speak(request, handlers) {
      if (request.voice?.natural) natural().speak(request, handlers);
      else system.speak(request, handlers);
    },
    prepare(request) {
      if (request.voice?.natural) natural().prepare(request);
    },
    cancel() {
      natural()?.cancel();
      system.cancel();
    },
  };
})((globalThis.ChatReader ??= {}));
