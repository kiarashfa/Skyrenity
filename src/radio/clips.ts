import { clipOf, type Line, REST } from './line.ts';

/** One recording, and the rest after it, s. */
export interface Take {
  clip: string;
  rest: number;
}

/** Words that nobody recorded together are put together from the longest parts that exist. */
function parts(say: string, has: (clip: string) => boolean): string[] | null {
  const words = say.split(' ');
  const out: string[] = [];
  for (let at = 0; at < words.length;) {
    let n = words.length - at;
    while (n && !has(words.slice(at, at + n).join(' '))) n--;
    if (!n) return null;
    out.push(words.slice(at, at + n).join(' '));
    at += n;
  }
  return out;
}

/** The recordings for a line, or null where something is missing. */
export function takesOf(l: Line, has: (clip: string) => boolean): Take[] | null {
  const out: Take[] = [];
  for (const p of l.pieces) {
    const best = [clipOf(p), p.say].find(has);
    const clips = best ? [best] : parts(p.say, has);
    if (!clips) return null;
    clips.forEach((clip, k) => out.push({ clip, rest: REST[k < clips.length - 1 ? '' : p.end] }));
  }
  if (out.length) out.at(-1)!.rest = 0;
  return out;
}

/** All recordings of one reader in one file: a list of what is where, then the sounds. */
export class Library {
  private readonly at: Record<string, [from: number, bytes: number]>;
  private readonly start: number;

  constructor(private readonly data: ArrayBuffer) {
    const size = new DataView(data).getUint32(0, true);
    this.at = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size)));
    this.start = 4 + size;
  }

  readonly has = (clip: string): boolean => Object.hasOwn(this.at, clip);

  /** A copy, because decoding takes the bytes away. */
  bytes(clip: string): ArrayBuffer {
    const [from, bytes] = this.at[clip]!;
    return this.data.slice(this.start + from, this.start + from + bytes);
  }
}
