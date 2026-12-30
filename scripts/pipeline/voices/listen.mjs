// Writes down what it understands in recordings, one after the other:
//   node listen.mjs <folder of tinyasr>
// Each line of the input is the path of a file with 32-bit samples at 16 kHz; each line of the output is a text,
// after 2: where the recording had to be played twice.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { gunzipSync } from 'node:zlib';

const folder = process.argv[2];
const code = new WebAssembly.Module(readFileSync(`${folder}/web/tinyasr.wasm`));
const x = new WebAssembly.Instance(code, { env: { now: () => performance.now() / 1000 } }).exports;
const bytes = () => new Uint8Array(x.memory.buffer);
const put = (data) => {
  const at = x.tinyasr_alloc(data.length);
  bytes().set(data, at);
  return at;
};
const read = (at) => {
  const all = bytes();
  let end = at;
  while (all[end]) end++;
  return new TextDecoder().decode(all.slice(at, end));
};
const model = gunzipSync(readFileSync(`${folder}/models/en-ru-uk.tzf.gz`));
const speech = gunzipSync(readFileSync(`${folder}/models/silero_vad.onnx.gz`));
const fault = x.tinyasr_alloc(512);
const m = x.tinyasr_load(put(model), model.length, put(speech), speech.length, fault, 256);
if (!m) throw new Error(read(fault));
const english = put(new TextEncoder().encode('en\0'));
const REST = 8000;

function understand(sound) {
  const f = x.tinyasr_file_new(m, english, 4, fault, 512);
  const at = x.tinyasr_alloc(4 * sound.length);
  new Float32Array(x.memory.buffer, at, sound.length).set(sound);
  x.tinyasr_file_push(f, at, sound.length);
  x.tinyasr_file_finish(f);
  const words = [];
  for (let r; (r = x.tinyasr_file_next(f));) {
    words.push(...JSON.parse(read(r)).map((w) => w.w ?? w.word ?? w.text));
  }
  x.tinyasr_file_free(f);
  x.tinyasr_dealloc(at, 4 * sound.length);
  return words.join(' ').replaceAll('\n', ' ');
}

for await (const file of createInterface({ input: process.stdin })) {
  const raw = readFileSync(file);
  const said = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const once = new Float32Array(said.length + 2 * REST);
  once.set(said, REST);
  const text = understand(once);
  if (text) {
    console.log(text);
    continue;
  }
  // Too short to be noticed: twice in a row it is.
  const twice = new Float32Array(2 * said.length + 2.5 * REST);
  twice.set(said, REST);
  twice.set(said, said.length + 1.5 * REST);
  console.log(`2:${understand(twice)}`);
}
