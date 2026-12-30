import { packOf, packPlace } from './packs.ts';
import { keepFile, storedFile, sweep } from './data-store.ts';

/** Bytes that have arrived, all and over the network; files that have arrived, and that did not. */
export const traffic = { all: 0, network: 0, files: 0, failed: 0 };

/** Message of a worker about what it has loaded. */
interface Loaded {
  traffic: typeof traffic;
}

const inWorker = typeof document === 'undefined';
/** Pauses before another try, ms. */
const AGAIN = [400, 1500];
let telling = 0;

function count(all: number, network: number, files: number, failed = 0): void {
  traffic.all += all;
  traffic.network += network;
  traffic.files += files;
  traffic.failed += failed;
  if (!inWorker || telling) return;
  // Not for every little piece: a message costs more than the sum.
  telling = self.setTimeout(() => {
    telling = 0;
    self.postMessage({ traffic: { ...traffic } } satisfies Loaded);
    traffic.all = traffic.network = traffic.files = traffic.failed = 0;
  }, 60);
}

/** Adds what a worker loads to the count of the page. Call it before the worker gets its listener. */
export function counted(worker: Worker): Worker {
  worker.addEventListener('message', (e: MessageEvent<Partial<Loaded>>) => {
    const t = e.data?.traffic;
    if (!t) return;
    count(t.all, t.network, t.files, t.failed);
    e.stopImmediatePropagation();
  });
  return worker;
}

async function ask(url: string, fresh: boolean): Promise<Response> {
  for (let k = 0; ; k++) {
    try {
      // What goes into our own store need not lie in the browser's cache as well.
      const reply = await fetch(url, fresh ? { cache: 'no-store' } : {});
      if (reply.ok || reply.status < 500 || k >= AGAIN.length) return reply;
    } catch (e) {
      if (k >= AGAIN.length) throw e;
    }
    await new Promise((r) => setTimeout(r, AGAIN[k]));
  }
}

/** Reads a reply piece by piece, so that large files show how far they are. */
async function whole(reply: Response): Promise<Blob> {
  const type = reply.headers.get('Content-Type') ?? '';
  if (!reply.body) return reply.blob();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const reader = reply.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    count(value.length, value.length, 0);
  }
  return new Blob(parts, { type });
}

/**
 * Loads a file of the world, from the store on this computer when it is there. All data of the
 * simulator comes through here, in the page as well as in its workers.
 */
export async function getData(url: string): Promise<Response> {
  const pack = packOf(url);
  const kept = pack && (await storedFile(pack, url));
  if (kept) {
    const blob = await kept.blob();
    count(blob.size, 0, 1);
    return new Response(blob);
  }
  let blob: Blob;
  try {
    const reply = await ask(url, pack !== null);
    if (!reply.ok) throw new Error(`${reply.status} for ${url}`);
    blob = await whole(reply);
  } catch (e) {
    count(0, 0, 0, 1);
    throw e;
  }
  count(0, 0, 1);
  if (pack) keepFile(pack, url, blob);
  return new Response(blob);
}

/** Address of a file by its plain name. */
export type Files = (name: string) => string;

/** Opens the shared files; the answer gives the files of one of their folders. */
export async function openAssets(name: string): Promise<(folder: string) => Files> {
  const { address, index } = packPlace(name);
  const plain = (folder: string) => (file: string) => `${address}${folder}/${file}`;
  if (index === 'index.json') return plain;
  const { files } = (await (await getData(address + index)).json()) as {
    files: Record<string, string>;
  };
  const valid = new Set([index, ...Object.values(files)].map((f) => address + f));
  void sweep(name, valid).catch(() => {});
  return (folder) => (file) => address + (files[`${folder}/${file}`] ?? `${folder}/${file}`);
}

/** Published files carry a mark in their names; one without it is not in the table of its pack. */
export const isMissing = (pack: string, url: string): boolean =>
  packPlace(pack).index !== 'index.json' && !/\.[0-9a-f]{10}\.\w+$/.test(url);
