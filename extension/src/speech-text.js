// Turns written text into text that sounds right when spoken.
//
// The working unit is a "rich" string: { text, map }, where map[i] is the
// position in the original text that spoken character i came from. That link is
// what lets the page highlight the exact word being spoken, even after "e.g."
// has become "for example".
(function (CR) {
  'use strict';

  CR.rich = (text, start = 0) => ({ text, map: Array.from({ length: text.length }, (_, i) => start + i) });

  /** Words of our own, linked to one source position (or to none with -1). */
  CR.inserted = (text, at = -1) => ({ text, map: new Array(text.length).fill(at) });

  CR.joinRich = (parts) => ({
    text: parts.map((p) => p.text).join(''),
    map: parts.flatMap((p) => p.map),
  });

  CR.replaceRich = (rich, pattern, replacement) => {
    const { text, map } = rich;
    let out = '';
    const outMap = [];
    let last = 0;
    for (const match of text.matchAll(pattern)) {
      const found = match[0];
      const words = typeof replacement === 'string' ? replacement : replacement(match);
      if (words === undefined || words === found) continue;
      const from = match.index;
      for (let i = last; i < from; i++) outMap.push(map[i]);
      out += text.slice(last, from) + words;
      for (let i = 0; i < words.length; i++) {
        const source = found.length ? from + Math.floor((i * found.length) / words.length) : from;
        outMap.push(map[Math.min(source, map.length - 1)] ?? -1);
      }
      last = from + found.length;
    }
    if (last === 0 && out === '') return rich;
    for (let i = last; i < text.length; i++) outMap.push(map[i]);
    return { text: out + text.slice(last), map: outMap };
  };

  const applyAll = (rich, rules) => rules.reduce((r, [pattern, words]) => CR.replaceRich(r, pattern, words), rich);

  const tidy = (rich) => applyAll(rich, [
    [/\s+/g, ' '],
    [/ +(?=[,;.!?](?:\s|$))/g, ''],
    [/(?<=[,;:.!?]) ?,(?=\s)/g, ''],
    [/^[\s,;]+|[\s,;]+$/g, ''],
  ]);

  const siteOf = (address) => {
    try {
      return new URL(/^https?:/i.test(address) ? address : `https://${address}`).hostname.replace(/^www\./, '');
    } catch {
      return address;
    }
  };

  const sayAddress = (phrases) => ([found]) => {
    const tail = /[.,;:!?]+$/.exec(found)?.[0] ?? '';
    return phrases.link(siteOf(found.slice(0, found.length - tail.length))) + tail;
  };

  const WEEKDAY_OR_MONTH = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Mo|Di|Mi|Do|Fr|Sa|So)[a-z]{0,6}';

  CR.speakText = (rich, lang) => {
    const p = CR.inlinePhrases(lang);
    const comparison = (word) => word && ` ${word} `;
    const then = p.then ?? ', ';
    return tidy(applyAll(rich, [
      [/\s+/g, ' '],
      [/\b(?:https?:\/\/|www\.)[^\s<>"'“”)\]]+/gi, sayAddress(p)],
      ...p.abbreviations,

      // arrows, ranges, dashes
      [/(?<=\d)\s*(?:→|⇒|->|=>)\s*(?=[$€£]?\d)/g, p.to ?? ' – '],
      [/^\s*(?:→|⇒|➔|➜|➡\uFE0F?|►|▶\uFE0F?)\s*/g, ''],
      [/\s*(?:→|⇒|➔|➜|➡\uFE0F?|-->|->|=>)\s*/g, then],
      [/\s*[←↔⇔↑↓]\s*/g, ', '],
      [/(?<=\d\s?(?:am|pm|%|°|k|K|M)?)\s?–\s?(?=[$€£]?\d)/g, p.to],
      [/(?<=(?<![\d-])\d{1,3})-(?=\d{1,3}(?:\s?%|\s+\p{L}))/gu, p.to],
      [new RegExp(`(?<=\\b${WEEKDAY_OR_MONTH})–(?=${WEEKDAY_OR_MONTH}\\b)`, 'g'), p.to],
      [/\s*—\s*|\s+–\s+|\s+--?\s+|(?<=\p{L})–(?=\p{L})/gu, ', '],
      [/\s*[•▪◦‣∙]\s*|\s+[|·]\s+/g, ', '],

      // signs
      [/[~≈]\s?(?=[$€£]?\d)/g, p.about],
      [/≈/g, comparison(p.about?.trim())],
      [/≥/g, comparison(p.atLeast)],
      [/≤/g, comparison(p.atMost)],
      [/≠/g, comparison(p.notEqual)],
      [/±/g, comparison(p.plusMinus)],
      [/÷/g, comparison(p.dividedBy)],
      [/(?<=\d)×(?=\d)/g, p.by],
      [/(?<=\d)\s*×/g, p.times],

      // names of languages that voices usually get wrong
      [/\b([CF])#/g, ([, letter]) => `${letter} sharp`],
      [/\bC\+\+/g, 'C plus plus'],
      [/(?<![\p{L}\d])\.NET\b/gu, p.code.dot && `${p.code.dot} NET`],

      // emoji and other decoration
      [/\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*/gu, ' '],
      [/[\uFE0F\u20E3\u200B-\u200D\u2060\u00AD]/g, ''],
    ].filter(([, words]) => words !== undefined)));
  };

  const KEY_NAMES = {
    ctrl: 'ctrl', control: 'ctrl', cmd: 'cmd', command: 'cmd', meta: 'cmd', alt: 'alt', opt: 'opt', option: 'opt',
    shift: 'shift', enter: 'enter', return: 'enter', esc: 'esc', escape: 'esc', del: 'del', delete: 'del', win: 'win', windows: 'win',
  };
  const KEY_SIGNS = { '⌘': 'cmd', '⌥': 'opt', '⌃': 'ctrl', '⇧': 'shift', '↵': 'enter', '⏎': 'enter', '⎋': 'esc', '⌫': 'del' };
  const KEY_COMBO = /^(?:(?:ctrl|control|cmd|command|meta|alt|opt|option|shift|win|windows)\s*[+-]\s*)+\S+$/i;

  CR.speakInlineCode = (rich, lang) => {
    const p = CR.inlinePhrases(lang);
    const c = p.code;
    const word = (w) => w && ` ${w} `;
    const whole = rich.text.trim();

    if (whole === '[]' && c.emptyList) return CR.inserted(c.emptyList, rich.map[0]);
    if (whole === '{}' && c.emptyObject) return CR.inserted(c.emptyObject, rich.map[0]);

    if (KEY_COMBO.test(whole)) {
      return tidy(applyAll(rich, [
        [/[\p{L}]+(?=\s*[+-])|(?<=[+-]\s*)[\p{L}]{2,}/gu, ([key]) => p.keys[KEY_NAMES[key.toLowerCase()]]],
        [/\s*[+-]\s*/g, ' '],
      ]));
    }

    const tag = /^<(\/?)([a-z][\w-]*)[^>]*>$/i.exec(whole);
    if (tag && c.tag) return CR.inserted((tag[1] ? c.closingTag : c.tag)(tag[2]), rich.map[0]);

    return tidy(applyAll(rich, [
      [/[⌘⌥⌃⇧↵⏎⎋⌫]/g, ([sign]) => p.keys[KEY_SIGNS[sign]] && `${p.keys[KEY_SIGNS[sign]]} `],
      [/(?<=\.\w{1,5}):(?=\d+\b)/g, word(c.line)],

      // operators
      [/\s*!==?\s*/g, word(p.notEqual)],
      [/\s*(?:=>|->)\s*/g, word(c.arrow)],
      [/\s*>=\s*/g, word(p.atLeast)],
      [/\s*<=\s*/g, word(p.atMost)],
      [/\s*===?\s*|\s+=\s+/g, word(c.equals)],
      [/\s*&&\s*/g, word(c.and)],
      [/\s*\|\|\s*/g, word(c.or)],
      [/\s+\|\s+/g, word(c.pipe)],
      [/\s+\+\s+/g, word(c.plus)],
      [/\s+-\s+/g, word(c.minus)],
      [/\s+\*\s+/g, word(p.times?.trim())],
      [/\s+<\s+/g, word(c.less)],
      [/\s+>\s+/g, word(c.greater)],

      // flags, paths, file names
      [/(?<=^|\s)--(?=\p{L})/gu, c.dash && `${c.dash} ${c.dash} `],
      [/(?<=^|\s)-(?=\p{L})/gu, c.dash && `${c.dash} `],
      [/\.{2,}/g, ' '],
      [/(?<=[\p{L}\d_)\]])\.(?=\p{L})/gu, word(c.dot)],
      [/(?<=^|[\s/])\.(?=\p{L})/gu, c.dot && `${c.dot} `],
      [/\//g, word(c.slash)],
      [/\\/g, word(c.backslash)],
      [/@/g, word(c.at)],
      [/#/g, word(c.hash)],
      [/\*/g, word(c.star)],

      // names written together
      [/[()[\]{}<>"'`;$]+/g, ' '],
      [/_+/g, ' '],
      [/(?<=\p{L})-(?=\p{L})/gu, ' '],
      [/(?<=[\p{Ll}\d]{2})(?=\p{Lu})/gu, ' '],
      [/(?<=\p{Lu})(?=\p{Lu}\p{Ll})(?!\p{Lu}s\b)/gu, ' '],
    ].filter(([, words]) => words !== undefined)));
  };

  /** Removes typed markdown marks such as **bold** or "- item" but keeps the words. */
  CR.stripMarkdown = (rich) => applyAll(rich, [
    [/^\s*#{1,6}\s+/gm, ''],
    [/^\s*(?:[-*+]|>)\s+/gm, ''],
    [/\*\*(?=\S)|(?<=\S)\*\*/g, ''],
    [/(?<!\w)__(?=\S)|(?<=\S)__(?!\w)/g, ''],
    [/(?<![\w*])\*(?=[^\s*])|(?<=[^\s*])\*(?![\w*])/g, ''],
    [/`+/g, ''],
  ]);

  const NOT_AN_END = /(?:^|[\s(])(?:Dr|Mr|Mrs|Ms|Prof|St|No|Nr|Fig|Jr|Sr|Inc|Ltd|dr|mr|prof|str|br|Abs|Art|Bd|S)\.\s*$/;
  const ORDINAL_END = /(?:^|\s)\d{1,2}\.\s*$/; // "Der 3. Oktober", "3. oktobar"
  const ORDINAL_LANGS = new Set(['de', 'sr', 'hr', 'bs', 'sh', 'sl', 'cs', 'sk', 'da', 'nb', 'no', 'fi', 'hu']);

  /** Sentence boundaries as [start, end] pairs, ignoring false stops such as "Dr." or "1." */
  CR.sentences = (text, lang) => {
    let locale = 'en';
    try { locale = Intl.getCanonicalLocales(lang)[0] ?? 'en'; } catch { /* keep English rules */ }
    const pieces = [...new Intl.Segmenter(locale, { granularity: 'sentence' }).segment(text)]
      .map(({ index, segment }) => [index, index + segment.length]);
    const result = [];
    let start = null;
    pieces.forEach(([from, to], i) => {
      start ??= from;
      const soFar = text.slice(start, to);
      const next = pieces[i + 1] && text.slice(...pieces[i + 1]);
      const goesOn = next !== undefined && (
        (soFar.match(/\p{L}/gu) ?? []).length < 2
        || NOT_AN_END.test(soFar)
        || (ORDINAL_LANGS.has(CR.baseLang(lang)) && ORDINAL_END.test(soFar))
        || (/^\p{Ll}/u.test(next) && !/\n\s*$/.test(soFar))
      );
      if (goesOn) return;
      if (soFar.trim()) result.push([start, to]);
      start = null;
    });
    return result;
  };

  /** Cuts text into pieces of at most `max` characters, at a comma or space where possible. */
  CR.chunks = (text, max) => {
    const parts = [];
    let from = 0;
    while (text.length - from > max) {
      const room = text.slice(from, from + max);
      const pause = Math.max(...[', ', '; ', ': ', ') '].map((mark) => room.lastIndexOf(mark)));
      const space = room.lastIndexOf(' ');
      const cut = pause >= max * 0.4 ? pause + 2 : space > 0 ? space + 1 : max;
      parts.push([from, from + cut]);
      from += cut;
    }
    parts.push([from, text.length]);
    return parts;
  };
})((globalThis.ChatReader ??= {}));
