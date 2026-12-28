// Turns a sentence into the sound symbols the voice model reads, and remembers which symbols
// belong to which word, so the word being spoken can be marked on the page.

// Punctuation gives the voice its pauses. A point or comma inside "3.5" or "Node.js" is not one.
const PAUSE = /([;:.,!?](?=[\s"'”’)\]]|$)|[!?—…"“”()])/;

const plain = (text) => text
  .replace(/[‘’]/g, "'")
  .replace(/(?<=\d),(?=\d{3})/g, '')
  .replace(/(\d)\.(\d+)/g, (_, whole, part) => `${whole} point ${[...part].join(' ')}`);

// Corrections the voice was trained with, on top of what espeak gives.
const adjust = (sounds) => sounds
  .replace(/ʲ/g, 'j').replace(/r/g, 'ɹ').replace(/x/g, 'k').replace(/ɬ/g, 'l')
  .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ')
  .replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di');

const lettersIn = (word) => Math.max(1, word.replace(/[^\p{L}\p{N}]/gu, '').length);

/** Returns the symbols, and for each word its place in the text and its first symbol. */
export async function pronounce(text, phonemize) {
  let symbols = '';
  const words = [];
  let at = 0;
  for (const part of text.split(PAUSE)) {
    const start = at;
    at += part.length;
    if (!part) continue;
    if (!/[\p{L}\p{N}]/u.test(part)) {
      symbols += part.replace(/[^;:.,!?—…"“”() ]/g, '');
      continue;
    }
    if (/^\s/.test(part) && symbols) symbols += ' ';
    const from = symbols.length;
    const sounds = adjust((await phonemize(plain(part.trim()), 'en-us')).join(' ').trim());
    symbols += sounds;
    if (/\s$/.test(part)) symbols += ' ';

    const written = [...part.matchAll(/\S+/g)].filter(([w]) => /[\p{L}\p{N}]/u.test(w));
    const spoken = [...sounds.matchAll(/\S+/g)].map((m) => from + m.index);
    const total = written.reduce((sum, [w]) => sum + lettersIn(w), 0);
    let before = 0;
    written.forEach((match, i) => {
      // "2026" is one written word and several spoken ones; then the place is estimated by length.
      const symbol = spoken.length === written.length ? spoken[i] : from + Math.floor((before / total) * sounds.length);
      words.push({ index: start + match.index, symbol });
      before += lettersIn(match[0]);
    });
  }
  return { symbols, words };
}
