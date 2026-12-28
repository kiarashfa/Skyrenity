/** Shape of a flash from the cloud to the ground: pieces between two points, in units of its height. */
export interface Channel {
  /** Six numbers a piece: from x, y, z to x, y, z. The ground lies at y = 0 below the start at y = 1. */
  pieces: Float32Array;
  /** Two numbers a piece: how strong it is, 1 for the way to the ground; when the leader gets there, 0 to 1. */
  looks: Float32Array;
  count: number;
}

/** Cells from the cloud to the ground, and how far the search may spread to the sides. */
const TALL = 30;
const WIDE = 14;
/** The larger, the straighter: how much stronger places in the electric field are preferred. */
const EAGER = 5;
/** Pull toward the ground. */
const DOWN = 1.15;
/** Branches shorter than this are left out. */
const SHORTEST = 3;

/**
 * Lets a channel grow the way lightning does. Each new piece starts at the edge of what is there, by
 * chance, but more likely where the electric field is strong: at the tips, which reach out farthest. True
 * branches come out of that alone. Works in small steps, so that it can be spread over many pictures.
 */
export function* growChannel(random: () => number): Generator<void, Channel> {
  const side = 2 * WIDE + 1;
  const key = (x: number, y: number, z: number) => ((y * side + z + WIDE) * side + x + WIDE) | 0;
  const place: number[] = [];
  const parent: number[] = [];
  const taken = new Set<number>();
  // Places next to the channel: where, from which piece, and the potential there.
  const edge: { x: number; y: number; z: number; from: number; field: number }[] = [];
  const known = new Set<number>();
  const field = (x: number, y: number, z: number, k: number) =>
    1 - 0.5 / Math.hypot(x - place[3 * k]!, y - place[3 * k + 1]!, z - place[3 * k + 2]!);
  const add = (x: number, y: number, z: number, from: number) => {
    const n = parent.length;
    place.push(x, y, z);
    parent.push(from);
    taken.add(key(x, y, z));
    for (const e of edge) e.field += field(e.x, e.y, e.z, n);
    for (let d = 0; d < 27; d++) {
      const [a, b, c] = [
        x + (d % 3) - 1,
        y + (Math.floor(d / 3) % 3) - 1,
        z + Math.floor(d / 9) - 1,
      ];
      const at = key(a, b, c);
      const out = b > TALL || b < 0 || Math.abs(a) > WIDE || Math.abs(c) > WIDE;
      if (out || taken.has(at) || known.has(at)) continue;
      let sum = 0;
      for (let k = 0; k <= n; k++) sum += field(a, b, c, k);
      known.add(at);
      edge.push({ x: a, y: b, z: c, from: n, field: sum });
    }
  };
  add(0, TALL, 0, -1);
  let last = 0;
  while (place[3 * last + 1]! > 0 && parent.length < 900) {
    let [low, high] = [Infinity, -Infinity];
    for (const e of edge) {
      if (e.field < low) low = e.field;
      if (e.field > high) high = e.field;
    }
    const span = Math.max(1e-9, high - low);
    const chance = (e: (typeof edge)[number]) =>
      ((e.field - low) / span) ** EAGER * Math.exp(DOWN * (place[3 * e.from + 1]! - e.y));
    let sum = 0;
    for (const e of edge) sum += chance(e);
    let pick = random() * sum;
    let k = 0;
    while (k < edge.length - 1 && (pick -= chance(edge[k]!)) > 0) k++;
    const e = edge[k]!;
    edge[k] = edge[edge.length - 1]!;
    edge.pop();
    add(e.x, e.y, e.z, e.from);
    last = parent.length - 1;
    yield;
  }
  return drawn(place, parent, last, random);
}

/** Makes lines of the cells: the way to the ground, and all branches that are long enough. */
function drawn(place: number[], parent: number[], last: number, random: () => number): Channel {
  const n = parent.length;
  const main = new Uint8Array(n);
  for (let k = last; k >= 0; k = parent[k]!) main[k] = 1;
  // How far each cell reaches on, and how far it lies from the start.
  const reach = new Float32Array(n);
  const way = new Float32Array(n);
  for (let k = n - 1; k > 0; k--) reach[parent[k]!] = Math.max(reach[parent[k]!]!, reach[k]! + 1);
  for (let k = 1; k < n; k++) way[k] = way[parent[k]!]! + 1;
  const total = way[last]!;
  // Off the lattice, or its directions would show.
  const at = place.map((v, k) => {
    const loose = k % 3 === 1 ? 0.5 : 0.85;
    return k < 3 ? v : v + (random() - 0.5) * loose;
  });
  const [pieces, looks]: [number[], number[]] = [[], []];
  // Where a branch leaves the way to the ground, its whole length decides whether it is shown.
  const shown = new Uint8Array(n);
  const root = new Float32Array(n);
  for (let k = 1; k < n; k++) {
    const p = parent[k]!;
    root[k] = main[k] ? 0 : main[p] ? reach[k]! + 1 : root[p]!;
    shown[k] = main[k] || root[k]! >= SHORTEST ? 1 : 0;
    if (!shown[k]) continue;
    const [a, b] = [p, k].map((c) => [at[3 * c]!, at[3 * c + 1]!, at[3 * c + 2]!]) as [
      number[],
      number[],
    ];
    // The path is crooked on every scale: each half is bent again.
    const middle = (p: number[], q: number[], bend: number) =>
      p.map((v, c) => (v + q[c]!) / 2 + (random() - 0.5) * bend);
    const mid = middle(a, b, 0.55);
    const path = [a, middle(a, mid, 0.3), mid, middle(mid, b, 0.3), b];
    const when = way[k]! / total;
    const rest = main[k] ? 1 : 0.12 + 0.4 * Math.min(1, (reach[k]! + 1) / 12);
    for (let c = 0; c < 4; c++) {
      for (const q of [path[c]!, path[c + 1]!]) for (const v of q) pieces.push(v / TALL);
      looks.push(rest, Math.min(1, when - (3 - c) / 4 / total));
    }
  }
  return {
    pieces: Float32Array.from(pieces),
    looks: Float32Array.from(looks),
    count: looks.length / 2,
  };
}
