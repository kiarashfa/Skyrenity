/**
 * Chooses where vehicles wait at the gates of large airports:
 *   npx rolldown scripts/pipeline/yards.ts --platform node --file <yards.mjs>
 *   node <yards.mjs> <around.json> <parked/index.json> <out.json> <airport> <part/parts> <airport.lamps>
 *   node <yards.mjs> <around.json> <parked/index.json> src/data/terminals/yards.json join <out.json>...
 * `around.json` has the outlines of all buildings close to gates, see terminals.py. A place is good when the
 * vehicle gets from there to every usual type of aircraft and back without touching anything.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { Ways } from '../../src/traffic/ways.ts';
import type { ParkedKind } from '../../src/world/airfields.ts';
import {
  lightAt,
  type Lights,
  mastPools,
  noLights,
  terminalLights,
} from '../../src/world/apron-light.ts';
import { planBridges, ROOM } from '../../src/world/bridges.ts';
import {
  fromStand,
  inTheWay,
  type Job,
  luck,
  mayWait,
  planJobs,
  type Slot,
  STANDS,
  Surroundings,
  type Unit,
  UNITS,
  type Yard,
  type YardFile,
} from '../../src/world/service.ts';
import { readFieldLamps } from '../../src/world/lamps.ts';
import { corners, type Gate, type TerminalField } from '../../src/world/terminals.ts';

const [around, parked, out, ident, share, lamps] = process.argv.slice(2) as [
  string,
  string,
  string,
  string,
  string?,
  string?,
];
const [part, parts] = (share ?? '1/1').split('/').map(Number) as [number, number];
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
if (ident === 'join') {
  const all: Record<string, YardFile> = {};
  for (const file of process.argv.slice(6)) {
    const { ident: name, gates, tugs } = read(file) as { ident: string } & YardFile;
    // Buildings that are no terminals, tenths of a meter.
    const yard = (all[name] ??= { rings: read(around)[name], gates: {}, tugs: [] });
    yard.tugs.push(...tugs);
    Object.assign(yard.gates, gates);
  }
  writeFileSync(out, `${JSON.stringify(all).replaceAll('],"', '],\n"')}\n`);
  console.log(
    Object.entries(all)
      .map(([k, v]) => `${k} ${Object.keys(v.gates).length}, tugs ${v.tugs.length}`)
      .join(', '),
  );
  process.exit();
}
const data = (file: string) => read(`src/data/${file}`);
const ways = new Ways(data('ways/bay.json').find((w: { ident: string }) => w.ident === ident));
const field = (data('terminals/bay.json') as TerminalField[]).find((f) => f.ident === ident)!;
const kinds = (read(parked).kinds as ParkedKind[]).filter((k) => k.skin);
const gates: Gate[] = ways.stands.map((s, stand) => ({ ...s, stand })).filter((s) => s.place > 2);
const yard: Yard = {
  gates,
  bridges: planBridges(field.bridges, gates),
  rings: [...field.halls.map((h) => h.ring), ...(read(around)[ident] as number[][])].map(corners),
  lanes: ways.lanes(),
};

/** Types that have to be served from every place. */
const USUAL: Record<number, string[]> = {
  3: ['b738', 'a320', 'e175'],
  4: ['b77w', 'b789', 'b763'],
};
/** What a gate gets, and how likely it is. */
const WISHES: [Unit, number][] = [
  // Without a tug nobody leaves.
  ['tug', 1],
  ['fuel', 0.38],
  ['belt', 0.95],
  ['food', 0.3],
  ['train', 0.95],
  ['power', 0.85],
  ['train', 0.6],
  ['belt', 0.45],
];

/** Light of masts and terminals; towers stand where there is less than some. */
const DARK = 0.32;
const own: Lights = noLights();
terminalLights(field, gates, own);
const file = readFileSync(lamps!);
own.pools.push(
  ...mastPools(
    await readFieldLamps(
      file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer,
    ),
  ),
);
const heading = (field.at[2] * Math.PI) / 180;
const lightOn = (x: number, y: number) =>
  lightAt(
    own.pools,
    x * Math.sin(heading) - y * Math.cos(heading),
    -(x * Math.cos(heading) + y * Math.sin(heading)),
  );
/** Where the lane lies ahead aircraft roll out over the place before their nose: nobody waits there. */
const forward = ways.ahead();
const inFront = (gate: Gate, s: Slot): boolean =>
  [...forward].some(([stand, line]) => {
    const g = gates.find((q) => q.stand === stand);
    if (!g || Math.hypot(g.x - gate.x, g.y - gate.y) > 120) return false;
    const wide = g.place === 4 ? 36 : 22;
    return line.slice(1).some((b, k) => {
      const a = line[k]!;
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const f = ((s.x - a[0]) * dx + (s.y - a[1]) * dy) / (dx * dx + dy * dy || 1);
      const t = Math.min(1, Math.max(0, f));
      return Math.hypot(s.x - a[0] - dx * t, s.y - a[1] - dy * t) < wide;
    });
  });
const result: YardFile['gates'] = {};
const tugs: number[] = [];
const count: Record<string, [number, number, number]> = {};
for (const [place, gate] of gates.entries()) {
  if (place % parts !== part - 1) continue;
  const near = new Surroundings(yard, gate);
  const types = USUAL[gate.place]!.map((n) => kinds.find((k) => k.name === n)!);
  const room = ROOM[gate.place]!;
  const slots: Slot[] = [];
  const idle: Slot[] = [];
  let plans = types.map((): (Job | null)[] => []);
  // Nobody has to push those that roll out by themselves.
  const wishes = WISHES.filter(([unit]) => unit !== 'tug' || !forward.has(gate.stand));
  // Stairs come where no bridge does.
  if (!near.own.length) wishes.unshift(['stairs', 1]);
  const nose = fromStand(gate, 6, 0);
  if (lightOn(nose.x, nose.y) < DARK) wishes.unshift(['tower', 1]);
  wishes.forEach(([unit, likely], w) => {
    if (luck(gate.stand, w + 300) > likely) return;
    const carts = unit === 'train' ? 2 + Math.floor(luck(gate.stand, w + 320) * 2.6) : 0;
    const wide = gate.place === 4 ? 32 : 20;
    const options: { s: Slot; cost: number }[] = [];
    let n = 0;
    for (let u = -2; u <= room.nose + 26; u += 1.5) {
      for (let v = -wide; v <= wide; v += 1.5) {
        if (Math.abs(v) < room.half + 1.5 && u < room.nose) continue;
        for (const turn of [0, 0.5, -0.5, 1]) {
          n++;
          const lean = (luck(gate.stand * 97 + w, n) - 0.5) * 0.12;
          const s: Slot = { unit, carts, ...fromStand(gate, u, v, turn * Math.PI + lean) };
          // Its lamps look at the aircraft.
          if (unit === 'tower') s.turn = Math.atan2(gate.y - s.y, gate.x - s.x);
          const cost =
            unit === 'tower'
              ? Math.abs(u - room.nose - 2) + Math.abs(Math.abs(v) - room.span * 0.75) * 0.5
              : unit === 'power'
                ? Math.abs(u - room.nose + 5) + Math.abs(v + room.half + 3.5)
                : unit === 'stairs'
                  ? (v < 0 ? 30 : 0) + Math.abs(u - room.nose)
                  : unit === 'tug'
                    ? Math.abs(u - room.nose - 4) + Math.abs(v) * 0.6
                    : Math.abs(u - room.nose + 4) * 0.6 + Math.abs(v + 11) * 0.5;
          options.push({ s, cost: cost + luck(gate.stand * 131 + w, n + 9e4) * 9 });
        }
      }
    }
    options.sort((a, b) => a.cost - b.cost);
    let best: { s: Slot; many: number; plans: typeof plans } | null = null;
    let tried = 0;
    for (const { s } of options) {
      if (!near.open(s.x, s.y) || inFront(gate, s) || !mayWait(near, s, slots)) continue;
      if (STANDS.has(unit)) {
        best = { s, many: 3, plans: plans.map((p) => [...p, null]) };
        break;
      }
      // The others must not lose their way because of it.
      if (plans.some((p) => inTheWay(s, p))) continue;
      const next = types.map((kind, k) => planJobs(near, [...slots, s], kind, plans[k]));
      const many = next.filter((p) => p.at(-1)).length;
      if (many > (best?.many ?? -1)) best = { s, many, plans: next };
      if (best?.many === types.length || ++tried > 50) break;
    }
    const c = (count[unit] ??= [0, 0, 0]);
    c[0]++;
    if (!best) return;
    c[1]++;
    c[2] += best.many / types.length;
    if (!STANDS.has(unit) && !best.many) {
      // Somebody who can never work here only stands around, at some gates, when all others have a place.
      if (luck(gate.stand, w + 340) < 0.45) idle.push(best.s);
      return;
    }
    slots.push(best.s);
    plans = best.plans;
  });
  for (const s of idle)
    if (mayWait(near, s, slots) && !plans.some((p) => inTheWay(s, p))) slots.push(s);
  const at = slots.findIndex((q) => q.unit === 'tug');
  if (at >= 0 && plans.filter((p) => p[at]).length > 1) tugs.push(gate.stand);
  result[gate.stand] = slots.flatMap(({ unit, carts, x, y, turn }) => [
    UNITS.indexOf(unit),
    carts,
    Math.round(x * 10),
    Math.round(y * 10),
    Math.round((turn * 180) / Math.PI),
  ]);
}
writeFileSync(out, JSON.stringify({ ident, gates: result, tugs }));
console.log(
  ident,
  gates.length,
  'gates;',
  Object.entries(count)
    .map(([u, [a, b, c]]) => `${u} ${a} wanted ${b} placed ${c.toFixed(1)} at work`)
    .join(', '),
);
