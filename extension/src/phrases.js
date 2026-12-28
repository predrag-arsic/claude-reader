// Everything the reader says in its own words ("Claude said", "table with 3
// rows"…) in each language it can say it in. Chats in any other language are
// still read with a matching voice; only these announcements are then in English.
(function (CR) {
  'use strict';

  const list = (items, and) =>
    items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${and} ${items.at(-1)}`;

  // Serbian, Croatian and Bosnian count in three forms: 1 red, 2 reda, 5 redova.
  const slavicCount = (n, one, few, many) => {
    const tens = n % 100;
    const unit = n % 10;
    if (unit === 1 && tens !== 11) return `${n} ${one}`;
    if (unit >= 2 && unit <= 4 && (tens < 12 || tens > 14)) return `${n} ${few}`;
    return `${n} ${many}`;
  };

  const en = {
    speaker: { user: 'You said:', assistant: 'Claude said:' },
    link: (site) => `link to ${site}`,
    then: ', then ',
    to: ' to ',
    about: 'about ',
    by: ' by ',
    times: ' times ',
    atLeast: 'greater than or equal to',
    atMost: 'less than or equal to',
    notEqual: 'not equal to',
    plusMinus: 'plus or minus',
    dividedBy: 'divided by',
    code: {
      dot: 'dot', slash: 'slash', backslash: 'backslash', dash: 'dash', at: 'at', hash: 'hash',
      star: 'star', pipe: 'pipe', arrow: 'arrow', line: 'line', tag: (name) => `${name} tag`,
      closingTag: (name) => `closing ${name} tag`, equals: 'equals', plus: 'plus', minus: 'minus',
      and: 'and', or: 'or', less: 'less than', greater: 'greater than',
      emptyList: 'empty list', emptyObject: 'empty object',
    },
    keys: { ctrl: 'Control', cmd: 'Command', alt: 'Alt', opt: 'Option', shift: 'Shift', enter: 'Enter', esc: 'Escape', del: 'Delete', win: 'Windows' },
    abbreviations: [
      [/\be\.\s?g\.(,?)/gi, 'for example'],
      [/\bi\.\s?e\.(,?)/gi, 'that is'],
      [/\betc\.(?=\s+\p{Lu})/gu, 'et cetera.'],
      [/\betc\.?(?![\p{L}])/gu, 'et cetera'],
      [/\bvs\.?(?![\p{L}])/gu, 'versus'],
      [/\bapprox\.(?=\s)/gi, 'approximately'],
      [/\bw\/o(?=\s)/g, 'without'],
      [/\bw\/(?=\s)/g, 'with'],
      [/\band\/or\b/gi, 'and or'],
    ],
    codeBlock: ({ language, lines }) => `${language ? `${language} code` : 'Code'}, ${lines} ${lines === 1 ? 'line' : 'lines'}.`,
    terminal: ({ lines }) => `Terminal commands, ${lines} lines.`,
    command: (text) => `Command: ${text}`,
    commands: (items) => `Commands: ${items.join('; ')}`,
    defines: (names) => `It defines ${list(names, 'and')}.`,
    hasKeys: (names) => `It contains ${list(names, 'and')}.`,
    more: (n) => `${n} more`,
    comment: (text) => `It says: ${text}`,
    table: ({ rows, columns }) =>
      `Table with ${rows} ${rows === 1 ? 'row' : 'rows'}.${columns.length ? ` Columns: ${list(columns, 'and')}.` : ''}`,
    none: 'none',
    yes: 'yes',
    no: 'no',
    done: 'Done:',
    todo: 'To do:',
    quote: 'Quote:',
    image: (alt) => `Image: ${alt}`,
    visual: (title) => (title ? `Interactive view: ${title}` : 'There is an interactive view here.'),
    attached: (names) => `Attached: ${list(names, 'and')}.`,
    file: (name) => `File: ${name}`,
  };

  const de = {
    speaker: { user: 'Du hast geschrieben:', assistant: 'Claude antwortet:' },
    link: (site) => `Link zu ${site}`,
    then: ', dann ',
    to: ' bis ',
    about: 'etwa ',
    by: ' mal ',
    times: ' mal ',
    atLeast: 'größer oder gleich',
    atMost: 'kleiner oder gleich',
    notEqual: 'ungleich',
    plusMinus: 'plus minus',
    dividedBy: 'geteilt durch',
    code: {
      dot: 'Punkt', slash: 'Schrägstrich', backslash: 'Backslash', dash: 'Minus', at: 'at', hash: 'Raute',
      star: 'Stern', pipe: 'Pipe', arrow: 'Pfeil', line: 'Zeile', tag: (name) => `${name} Tag`,
      closingTag: (name) => `schließendes ${name} Tag`, equals: 'gleich', plus: 'plus', minus: 'minus',
      and: 'und', or: 'oder', less: 'kleiner als', greater: 'größer als',
      emptyList: 'leere Liste', emptyObject: 'leeres Objekt',
    },
    keys: { ctrl: 'Steuerung', cmd: 'Command', alt: 'Alt', opt: 'Option', shift: 'Umschalt', enter: 'Enter', esc: 'Escape', del: 'Entfernen', win: 'Windows' },
    abbreviations: [
      [/\bz\.\s?B\./g, 'zum Beispiel'],
      [/\bd\.\s?h\./g, 'das heißt'],
      [/\bu\.\s?a\./g, 'unter anderem'],
      [/\bbzw\./g, 'beziehungsweise'],
      [/\busw\.(?=\s+\p{Lu})/gu, 'und so weiter.'],
      [/\busw\.?(?![\p{L}])/gu, 'und so weiter'],
      [/\bca\.(?=\s)/g, 'circa'],
      [/\binkl\.(?=\s)/g, 'inklusive'],
      [/\bggf\.(?=\s)/g, 'gegebenenfalls'],
      [/\bevtl\.(?=\s)/g, 'eventuell'],
      [/\bvs\.?(?![\p{L}])/gu, 'gegen'],
    ],
    codeBlock: ({ language, lines }) => `${language ? `${language}-Code` : 'Code'}, ${lines} ${lines === 1 ? 'Zeile' : 'Zeilen'}.`,
    terminal: ({ lines }) => `Terminal-Befehle, ${lines} Zeilen.`,
    command: (text) => `Befehl: ${text}`,
    commands: (items) => `Befehle: ${items.join('; ')}`,
    defines: (names) => `Darin definiert: ${list(names, 'und')}.`,
    hasKeys: (names) => `Darin enthalten: ${list(names, 'und')}.`,
    more: (n) => `${n} weitere`,
    comment: (text) => `Der Kommentar dazu: ${text}`,
    table: ({ rows, columns }) =>
      `Tabelle mit ${rows} ${rows === 1 ? 'Zeile' : 'Zeilen'}.${columns.length ? ` Spalten: ${list(columns, 'und')}.` : ''}`,
    none: 'keine Angabe',
    yes: 'ja',
    no: 'nein',
    done: 'Erledigt:',
    todo: 'Offen:',
    quote: 'Zitat:',
    image: (alt) => `Bild: ${alt}`,
    visual: (title) => (title ? `Interaktive Ansicht: ${title}` : 'Hier ist eine interaktive Ansicht.'),
    attached: (names) => `Angehängt: ${list(names, 'und')}.`,
    file: (name) => `Datei: ${name}`,
  };

  const sr = {
    speaker: { user: 'Vi ste napisali:', assistant: 'Claude kaže:' },
    link: (site) => `link ka ${site}`,
    then: ', zatim ',
    to: ' do ',
    about: 'oko ',
    by: ' puta ',
    times: ' puta ',
    atLeast: 'veće ili jednako',
    atMost: 'manje ili jednako',
    notEqual: 'različito od',
    plusMinus: 'plus minus',
    dividedBy: 'podeljeno sa',
    code: {
      dot: 'tačka', slash: 'kosa crta', backslash: 'obrnuta kosa crta', dash: 'crtica', at: 'et', hash: 'taraba',
      star: 'zvezdica', pipe: 'uspravna crta', arrow: 'strelica', line: 'linija', tag: (name) => `tag ${name}`,
      closingTag: (name) => `završni tag ${name}`, equals: 'jednako', plus: 'plus', minus: 'minus',
      and: 'i', or: 'ili', less: 'manje od', greater: 'veće od',
      emptyList: 'prazna lista', emptyObject: 'prazan objekat',
    },
    keys: { ctrl: 'Control', cmd: 'Command', alt: 'Alt', opt: 'Option', shift: 'Shift', enter: 'Enter', esc: 'Escape', del: 'Delete', win: 'Windows' },
    abbreviations: [
      [/(?<!\p{L})npr\.(?=\s)/gu, 'na primer'],
      [/(?<!\p{L})tj\.(?=\s)/gu, 'to jest'],
      [/(?<!\p{L})itd\.(?=\s+\p{Lu})/gu, 'i tako dalje.'],
      [/(?<!\p{L})itd\.?(?!\p{L})/gu, 'i tako dalje'],
      [/(?<!\p{L})tzv\.(?=\s)/gu, 'takozvani'],
      [/(?<!\p{L})cca\.?(?=\s)/gu, 'oko'],
    ],
    codeBlock: ({ language, lines }) => `Kod${language ? `, ${language}` : ''}, ${slavicCount(lines, 'linija', 'linije', 'linija')}.`,
    terminal: ({ lines }) => `Komande za terminal, ${slavicCount(lines, 'linija', 'linije', 'linija')}.`,
    command: (text) => `Komanda: ${text}`,
    commands: (items) => `Komande: ${items.join('; ')}`,
    defines: (names) => `Definiše ${list(names, 'i')}.`,
    hasKeys: (names) => `Sadrži ${list(names, 'i')}.`,
    more: (n) => `još ${n}`,
    comment: (text) => `Komentar glasi: ${text}`,
    table: ({ rows, columns }) =>
      `Tabela, ${slavicCount(rows, 'red', 'reda', 'redova')}.${columns.length ? ` Kolone: ${list(columns, 'i')}.` : ''}`,
    none: 'nema',
    yes: 'da',
    no: 'ne',
    done: 'Gotovo:',
    todo: 'Za uraditi:',
    quote: 'Citat:',
    image: (alt) => `Slika: ${alt}`,
    visual: (title) => (title ? `Interaktivni prikaz: ${title}` : 'Ovde je interaktivni prikaz.'),
    attached: (names) => `Prilog: ${list(names, 'i')}.`,
    file: (name) => `Fajl: ${name}`,
  };

  const PHRASES = { en, de, sr, hr: sr, bs: sr, sh: sr };

  CR.baseLang = (tag) => String(tag || 'en').toLowerCase().split(/[-_]/)[0];

  /** Full announcement phrases; English when the language has none of its own. */
  CR.phrases = (tag) => PHRASES[CR.baseLang(tag)] ?? en;

  /** Which language those announcements will be spoken in. */
  CR.phraseLang = (tag) => (PHRASES[CR.baseLang(tag)] ? CR.baseLang(tag) : 'en');

  /** Phrases used in the middle of someone's sentence; empty when unsupported, so nothing foreign is mixed in. */
  CR.inlinePhrases = (tag) => PHRASES[CR.baseLang(tag)] ?? { link: (site) => site, code: {}, keys: {}, abbreviations: [] };
})((globalThis.ChatReader ??= {}));
