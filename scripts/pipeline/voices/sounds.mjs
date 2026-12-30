// The sounds of words: reads a list of { text, lang } as JSON, writes the sounds.
//   node sounds.mjs <folder with node_modules/phonemizer>
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const from = createRequire(path.resolve(process.argv[2], 'package.json'));
const { phonemize } = await import(pathToFileURL(from.resolve('phonemizer')).href);
let text = '';
for await (const part of process.stdin) text += part;
const out = [];
for (const { text: words, lang } of JSON.parse(text)) {
  out.push((await phonemize(words, lang)).join(' '));
}
process.stdout.write(JSON.stringify(out));
