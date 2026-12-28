// Runs the voice model. It has a worker of its own so that sound keeps playing while it works.
import * as ort from './vendor/ort.wasm.min.mjs';
import { phonemize } from './vendor/phonemizer.js';
import { pronounce } from './pronounce.js';

const RATE = 24000;
const FRAME = 600; // samples per step of the model's timing
const MAX_SYMBOLS = 509;
const VOICES = ['heart', 'michael'];

const read = async (path) => (await fetch(new URL(path, import.meta.url))).arrayBuffer();

async function load() {
  ort.env.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href;
  // More than one thread needs an isolated page; the rest of the computer keeps half its cores.
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(6, Math.max(1, Math.ceil(navigator.hardwareConcurrency / 2))) : 1;
  // The model is stored in two files because GitHub warns about files over 50 MB.
  const [one, two, symbols, ...voices] = await Promise.all([
    read('model/kokoro-1.bin'), read('model/kokoro-2.bin'),
    fetch(new URL('model/symbols.json', import.meta.url)).then((r) => r.json()),
    ...VOICES.map((name) => read(`voices/${name}.bin`)),
  ]);
  const model = new Uint8Array(one.byteLength + two.byteLength);
  model.set(new Uint8Array(one));
  model.set(new Uint8Array(two), one.byteLength);
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
  return { session, symbols, voices: Object.fromEntries(VOICES.map((name, i) => [name, new Float32Array(voices[i])])) };
}

const ready = load();

async function make({ text, voice, rate }) {
  const { session, symbols, voices } = await ready;
  const said = await pronounce(text, phonemize);
  const tokens = [0];
  const tokenAt = []; // symbol position -> token position
  for (const symbol of said.symbols) {
    // Symbols are single UTF-16 units, so counting them matches the positions in `words`.
    tokenAt.push(tokens.length);
    if (symbols[symbol] !== undefined && tokens.length <= MAX_SYMBOLS) tokens.push(symbols[symbol]);
  }
  tokens.push(0);
  const count = Math.max(0, tokens.length - 2);
  if (!count) return { pcm: new Float32Array(RATE / 20), words: [] };

  const row = Math.min(count, 509) * 256;
  const result = await session.run({
    tokens: new ort.Tensor('int64', BigInt64Array.from(tokens, BigInt), [1, tokens.length]),
    style: new ort.Tensor('float32', voices[voice].slice(row, row + 256), [1, 256]),
    speed: new ort.Tensor('float32', Float32Array.of(rate), [1]),
  });
  const pcm = result[session.outputNames[0]].data;
  const lengths = result[session.outputNames[1]].data;
  const starts = [0];
  for (const length of lengths) starts.push(starts.at(-1) + (length * FRAME) / RATE);
  const words = said.words.map(({ index, symbol }) => ({ index, at: starts[Math.min(tokenAt[symbol] ?? 0, tokens.length - 1)] }));
  return { pcm: new Float32Array(pcm), words };
}

self.onmessage = async ({ data }) => {
  try {
    const { pcm, words } = await make(data);
    self.postMessage({ job: data.job, pcm, words }, [pcm.buffer]);
  } catch (error) {
    self.postMessage({ job: data.job, error: String(error?.message ?? error) });
  }
};
