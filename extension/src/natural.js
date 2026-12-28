// The two natural voices that come with the extension, offered to the engine like any other voice.
// The voice model lives in a hidden page of the extension; this file only talks to that page.
(function (CR) {
  'use strict';

  // The first sentence waits for the model to load; after this long it is not coming.
  const LIMIT_MS = 45000;
  const VOICES = [
    { name: 'Heart (natural, American woman)', id: 'heart' },
    { name: 'Michael (natural, American man)', id: 'michael' },
  ].map(({ name, id }) => ({ name, voiceURI: `natural:${id}`, lang: 'en-US', localService: true, default: false, natural: id }));

  let port = null;
  let connecting = null;
  let current = null; // {id, handlers, timers}
  let lastId = 0;
  let broken = false;

  const clear = (speech) => {
    clearTimeout(speech?.limit);
    speech?.timers.forEach(clearTimeout);
  };

  function fail(speech) {
    if (current !== speech) return;
    clear(speech);
    current = null;
    broken = true;
    speech.handlers.error('natural-failed');
  }

  function receive(message) {
    const speech = current;
    if (!speech || message.id !== speech.id) return;
    if (message.type === 'loading') return void speech.handlers.loading?.();
    if (message.type === 'start') {
      clearTimeout(speech.limit);
      speech.handlers.start?.();
      speech.timers = message.words.map(({ index, at }) => setTimeout(() => {
        if (current === speech) speech.handlers.word(index);
      }, at * 1000));
      return;
    }
    if (message.type === 'error') return void fail(speech);
    clear(speech);
    current = null;
    if (message.type === 'end') speech.handlers.end();
    if (message.type === 'taken') speech.handlers.error('taken');
  }

  async function connect() {
    if (port) return port;
    connecting ??= (async () => {
      try {
        const answer = await chrome.runtime.sendMessage({ type: 'natural-voice' });
        if (!answer?.ok) throw new Error('no voice page');
        port = chrome.runtime.connect({ name: 'natural-voice' });
        port.onMessage.addListener(receive);
        port.onDisconnect.addListener(() => {
          port = null;
          if (current) fail(current);
        });
        return port;
      } finally {
        connecting = null;
      }
    })();
    return connecting;
  }

  CR.natural = {
    voices: () => (broken ? [] : VOICES),

    speak({ text, voice, rate }, handlers) {
      CR.natural.cancel();
      const speech = { id: ++lastId, handlers, timers: [] };
      current = speech;
      speech.limit = setTimeout(() => fail(speech), LIMIT_MS);
      connect().then((p) => {
        if (current === speech) p.postMessage({ type: 'speak', id: speech.id, text, voice: voice.natural, rate });
      }).catch(() => fail(speech));
    },

    /** Makes a sentence ahead of time, so there is no gap before it. */
    prepare({ text, voice, rate }) {
      connect().then((p) => p.postMessage({ type: 'prepare', text, voice: voice.natural, rate })).catch(() => {});
    },

    cancel() {
      if (!current) return;
      clear(current);
      current = null;
      port?.postMessage({ type: 'cancel' });
    },
  };
})((globalThis.ChatReader ??= {}));
