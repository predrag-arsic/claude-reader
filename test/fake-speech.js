// Test double for the browser's speech. The test copies the extension to a temporary folder and
// puts this file first among its content scripts, so it replaces speechSynthesis in the same
// isolated world the reader runs in. Every utterance that is spoken is appended to
// document.documentElement.dataset.spoken as a JSON array, where the test can read it.
(function () {
  'use strict';

  const WORD_MS = 8;
  const VOICES = [
    { name: 'Samantha', lang: 'en-US', voiceURI: 'samantha', default: true, localService: true },
    { name: 'Anna', lang: 'de-DE', voiceURI: 'anna', default: false, localService: true },
    { name: 'Lana', lang: 'hr-HR', voiceURI: 'lana', default: false, localService: true },
    { name: 'Google US English', lang: 'en-US', voiceURI: 'google', default: false, localService: false },
  ];

  const spokenSoFar = () => {
    try {
      return JSON.parse(document.documentElement.dataset.spoken || '[]');
    } catch {
      return [];
    }
  };

  class FakeUtterance {
    constructor(text) {
      this.text = text;
      this.voice = null;
      this.lang = '';
      this.rate = 1;
      this.onend = null;
      this.onerror = null;
      this.onboundary = null;
    }
  }

  const listeners = {};
  let timers = [];
  let current = null;

  const synth = {
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => VOICES.slice(),
    addEventListener(type, fn) {
      (listeners[type] ??= []).push(fn);
    },
    removeEventListener(type, fn) {
      listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn);
    },
    speak(utterance) {
      current = utterance;
      synth.speaking = true;
      document.documentElement.dataset.spoken = JSON.stringify([...spokenSoFar(), utterance.text]);
      const words = [...utterance.text.matchAll(/\S+/g)];
      words.forEach((match, i) => {
        timers.push(setTimeout(() => {
          if (current === utterance) utterance.onboundary?.({ name: 'word', charIndex: match.index });
        }, WORD_MS * (i + 1)));
      });
      timers.push(setTimeout(() => {
        if (current !== utterance) return;
        current = null;
        synth.speaking = false;
        utterance.onend?.({});
      }, WORD_MS * (words.length + 1)));
    },
    cancel() {
      timers.forEach(clearTimeout);
      timers = [];
      const utterance = current;
      current = null;
      synth.speaking = false;
      if (utterance) utterance.onerror?.({ error: 'interrupted' });
    },
    pause() {},
    resume() {},
  };

  Object.defineProperty(globalThis, 'speechSynthesis', { value: synth, configurable: true });
  globalThis.SpeechSynthesisUtterance = FakeUtterance;
})();
