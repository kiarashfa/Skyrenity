import { gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { EAR_FILES, unpack } from '../../src/audio/listening/listener.ts';

it('joins the two pieces of the model again', async () => {
  const model = Uint8Array.from({ length: 5000 }, (_, k) => (k * k) % 251);
  const packed = gzipSync(model);
  const half = Math.floor(packed.length / 2);
  const pieces = [packed.subarray(0, half), packed.subarray(half)].map((p) =>
    Promise.resolve(new Response(Uint8Array.from(p))),
  );
  expect(new Uint8Array(await unpack(pieces))).toEqual(model);
  expect(EAR_FILES.filter((f) => f.startsWith('english'))).toEqual([
    'english-1.bin',
    'english-2.bin',
  ]);
});
