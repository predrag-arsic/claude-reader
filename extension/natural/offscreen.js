// The hidden page that owns the natural voices. A Claude tab connects to it, asks for sentences,
// and is told when each one starts and ends. Text goes from the tab to this page and no further.
const RATE = 24000;
const KEEP = 12; // finished sentences kept, so going back or pausing does not make them again
const SLOW_MS = 600; // a longer wait than this is worth a message

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const audio = new AudioContext({ sampleRate: RATE });

const made = new Map(); // key -> {promise, resolve, reject, request, state: 'queued'|'working'|'done'}
let working = null;
let playing = null; // {port, id, source}

const keyOf = ({ text, voice, rate }) => JSON.stringify([text, voice, rate]);

function pump() {
  if (working) return;
  const next = [...made.values()].filter((j) => j.state === 'queued').sort((a, b) => b.urgent - a.urgent)[0];
  if (!next) return;
  working = next;
  next.state = 'working';
  worker.postMessage({ job: next.key, ...next.request });
}

function get(request, urgent) {
  const key = keyOf(request);
  let job = made.get(key);
  if (!job) {
    job = { key, request: { text: request.text, voice: request.voice, rate: request.rate }, state: 'queued', urgent };
    job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
    job.promise.catch(() => {}); // a prepared sentence nobody asked for may fail quietly
    made.set(key, job);
    for (const [old, { state }] of made) {
      if (made.size <= KEEP) break;
      if (state === 'done') made.delete(old);
    }
  }
  job.urgent ||= urgent;
  pump();
  return job.promise;
}

worker.onmessage = ({ data }) => {
  const job = working;
  working = null;
  if (data.error) {
    made.delete(job.key);
    job.reject(new Error(data.error));
  } else {
    job.state = 'done';
    job.resolve(data);
  }
  pump();
};
worker.onerror = (event) => {
  for (const job of made.values()) if (job.state !== 'done') job.reject(new Error(event.message || 'worker failed'));
  made.clear();
  working = null;
};

function silence() {
  const old = playing;
  playing = null;
  if (old?.source) {
    old.source.onended = null;
    old.source.stop();
  }
  // Sentences that were only queued for the old position are no longer wanted.
  for (const [key, job] of made) if (job.state === 'queued') made.delete(key);
}

async function speak(port, message) {
  // Another tab that was reading is told, so it does not wait for an end that never comes.
  if (playing && playing.port !== port) playing.port.postMessage({ type: 'taken', id: playing.id });
  silence();
  const me = { port, id: message.id, source: null };
  playing = me;
  const slow = setTimeout(() => { if (playing === me) port.postMessage({ type: 'loading', id: me.id }); }, SLOW_MS);
  try {
    const { pcm, words } = await get(message, true);
    if (playing !== me) return;
    if (audio.state !== 'running') await audio.resume();
    if (playing !== me) return;
    const buffer = audio.createBuffer(1, pcm.length, RATE);
    buffer.copyToChannel(pcm, 0);
    me.source = audio.createBufferSource();
    me.source.buffer = buffer;
    me.source.connect(audio.destination);
    me.source.onended = () => {
      if (playing !== me) return;
      playing = null;
      port.postMessage({ type: 'end', id: me.id });
    };
    me.source.start();
    port.postMessage({ type: 'start', id: me.id, words });
  } catch (error) {
    if (playing === me) {
      playing = null;
      port.postMessage({ type: 'error', id: me.id, message: error.message });
    }
  } finally {
    clearTimeout(slow);
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'natural-voice') return;
  port.onMessage.addListener((message) => {
    if (message.type === 'speak') speak(port, message);
    else if (message.type === 'prepare') get(message, false).catch(() => {});
    else if (message.type === 'cancel' && playing?.port === port) silence();
  });
  port.onDisconnect.addListener(() => { if (playing?.port === port) silence(); });
});
