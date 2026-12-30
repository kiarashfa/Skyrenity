/**
 * Lists all that can be said on the radio, for the voices to be recorded:
 *   node scripts/pipeline/radio-words.ts <out.json>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { MARK } from '../../src/data/aircraft/cessna-177b-paint.ts';
import { AIRLINES } from '../../src/data/airlines.ts';
import { vocabulary } from '../../src/radio/vocabulary.ts';

const read = (file: string) =>
  JSON.parse(readFileSync(new URL(`../../src/data/${file}`, import.meta.url), 'utf8'));
const { fields } = read('radio/bay.json');
const ways = read('ways/bay.json') as {
  runways: (string | number)[][];
  edges: [number, number, number, string, number[]][];
}[];
const places = {
  facts: fields,
  runways: [...new Set(ways.flatMap((w) => w.runways.flatMap((r) => [`${r[5]}`, `${r[6]}`])))],
  taxiways: [...new Set(ways.flatMap((w) => w.edges.map((e) => e[3]).filter(Boolean)))],
  companies: AIRLINES,
  mark: MARK,
};
const words = { us: vocabulary(places, false), uk: vocabulary(places, true) };
writeFileSync(process.argv[2]!, JSON.stringify(words, null, 1));
console.log(`${words.us.length} pieces, ${words.uk.length} for European pilots`);
