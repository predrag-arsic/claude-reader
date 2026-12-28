// Chooses a voice for a language from the ones the computer offers.
(function (CR) {
  'use strict';

  // Joke voices that ship with macOS and come first alphabetically.
  const NOVELTY = /^(?:Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Deranged|Fred|Good News|Hysterical|Jester|Junior|Kathy|Organ|Pipe Organ|Princess|Ralph|Superstar|Trinoids|Whisper|Wobble|Zarvox)\b/;
  const ROBOTIC = /^(?:Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley|Jacques)\b|espeak/i;

  // Languages close enough that one voice reads the other understandably.
  const RELATED = {
    sr: ['hr', 'bs', 'sh'], hr: ['sr', 'bs', 'sh'], bs: ['hr', 'sr', 'sh'], sh: ['hr', 'sr', 'bs'],
    no: ['nb', 'nn', 'da'], nb: ['no', 'nn', 'da'], nn: ['nb', 'no', 'da'],
    iw: ['he'], he: ['iw'], tl: ['fil'], fil: ['tl'], in: ['id'], zh: ['cmn'], cmn: ['zh'],
  };

  const score = (voice, region) =>
    (NOVELTY.test(voice.name) ? -100 : 0)
    + (ROBOTIC.test(voice.name) ? -50 : 0)
    + (/premium|natural|neural/i.test(voice.name) ? 40 : /enhanced|siri/i.test(voice.name) ? 30 : 0)
    + (voice.natural ? 60 : 0) // the voices that come with the extension
    + (voice.default ? 15 : 0)
    + (region && voice.lang.replace('_', '-').toLowerCase() === region.toLowerCase() ? 10 : 0)
    + (voice.localService ? 0 : -20);

  const best = (voices, region) =>
    voices.reduce((top, v) => (top === null || score(v, region) > score(top, region) ? v : top), null);

  const speaks = (voice, base) => CR.baseLang(voice.lang) === base;

  const family = (lang) => {
    const base = CR.baseLang(lang);
    return [base, ...(RELATED[base] ?? [])];
  };

  /**
   * The voice to use for a language. A voice that works online is used only
   * when the person picked it, because the text then leaves the computer.
   */
  CR.pickVoice = (voices, lang, { chosen = {}, region } = {}) => {
    const languages = family(lang);
    const wanted = voices.find((v) => v.voiceURI === chosen[languages[0]]);
    if (wanted) return { voice: wanted, matches: languages.some((base) => speaks(wanted, base)) };

    const local = voices.filter((v) => v.localService);
    for (const base of languages) {
      const found = best(local.filter((v) => speaks(v, base)), region);
      if (found) return { voice: found, matches: true };
    }
    return { voice: best(local, region), matches: false };
  };

  // Chrome's language guess is used only when it is reliable, the text has enough letters, and for
  // a script language most of the letters are of that script (a numbered list is often called Japanese).
  const MIN_LETTERS = 20;
  const OTHER_SCRIPTS = new Set(['ja', 'zh', 'ko', 'ru', 'uk', 'bg', 'mk', 'el', 'ar', 'fa', 'ur', 'he', 'iw',
    'hi', 'bn', 'ta', 'te', 'th', 'ka', 'hy']);
  const LATIN = /\p{Script=Latin}/u;

  /** The language Chrome detected for a text, or null when it is not sure of it. */
  CR.sureLanguage = (text, result) => {
    if (!result?.isReliable) return null;
    const language = result.languages?.[0]?.language;
    if (!language || language === 'und') return null;
    const letters = [...text].filter((ch) => /\p{L}/u.test(ch));
    if (letters.length < MIN_LETTERS) return null;
    if (OTHER_SCRIPTS.has(CR.baseLang(language))) {
      const outside = letters.filter((ch) => !LATIN.test(ch)).length;
      if (outside * 2 < letters.length) return null;
    }
    return language;
  };

  /** Every voice for a language, best first. */
  CR.voicesFor = (voices, lang, region) => {
    const languages = family(lang);
    return voices
      .filter((v) => languages.some((base) => speaks(v, base)))
      .sort((a, b) => score(b, region) - score(a, region) || a.name.localeCompare(b.name));
  };
})((globalThis.ChatReader ??= {}));
