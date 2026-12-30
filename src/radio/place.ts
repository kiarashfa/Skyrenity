import type { Craft } from '../traffic/craft.ts';
import { type End, LANE, LEAD, RUNWAY, type Step, TAXIWAY, type Ways } from '../traffic/ways.ts';

/** The stations of an airport, see scripts/pipeline/frequencies.py. Frequencies in kHz. */
export interface StationFacts {
  ident: string;
  name: string;
  call: string;
  towered: boolean;
  weather: number | null;
  /** By runways, where there are several: "12/30". */
  ground: Readonly<Record<string, number>>;
  tower: Readonly<Record<string, number>>;
  common: number | null;
  area: { call: string; khz: number };
}

/** The frequency that looks after a runway. */
export function frequencyFor(of: Readonly<Record<string, number>>, runway: string | null): number {
  const all = Object.entries(of);
  const fit = runway && all.find(([names]) => names.split(/[/, ]+/).includes(runway));
  return (fit || all[0])![1];
}

/** The player in the flat space of an airport. */
export interface Spot {
  x: number;
  y: number;
  /** Direction of the nose to the left of the x axis, rad. */
  turn: number;
  /** Over the ground, m, and speed, m/s. */
  up: number;
  speed: number;
}

export type Leg = 'upwind' | 'crosswind' | 'downwind' | 'base' | 'final';

const NM = 1852;
export const alongOf = (e: End, p: Pick<Spot, 'x' | 'y'>): number =>
  (p.x - e.from[0]) * e.way[0] + (p.y - e.from[1]) * e.way[1];
/** To the left of the runway positive, m. */
export const leftOf = (e: End, p: Pick<Spot, 'x' | 'y'>): number =>
  (p.y - e.from[1]) * e.way[0] - (p.x - e.from[0]) * e.way[1];

export const onRunway = (e: End, p: Pick<Spot, 'x' | 'y'>, more = 4): boolean => {
  const s = alongOf(e, p);
  return s > -15 && s < e.length + 15 && Math.abs(leftOf(e, p)) < e.width / 2 + more;
};

/** The runway that the player stands or rolls on, in the direction of the nose. */
export function runwayUnder(ways: Ways, p: Spot): End | null {
  if (p.up > 15) return null;
  const on = ways.ends.filter((e) => onRunway(e, p));
  const off = (e: End) => Math.cos(p.turn - e.turn);
  return on.toSorted((a, b) => off(b) - off(a))[0] ?? null;
}

/** Waits at a hold line, not on the strip: the runways behind that line, one bit each. */
export function holdingAt(ways: Ways, p: Spot): number {
  let best = 0;
  let least = 55;
  for (const [n, mask] of ways.holds) {
    const [x, y] = ways.nodes[n]!;
    const far = Math.hypot(x - p.x, y - p.y);
    // The nose points at the runway, whose middle is less than 200 m away.
    if (far >= least) continue;
    const toward = ways.ends.some((e) => {
      if (!((mask >> e.runway) & 1)) return false;
      const left = leftOf(e, p);
      const closing = -Math.sign(left) * Math.sin(p.turn - e.turn);
      return Math.abs(left) < 200 && Math.abs(left) > e.width / 2 + 6 && closing > 0.3;
    });
    if (toward) [best, least] = [mask, far];
  }
  return best;
}

/** Where the player is in the circuit of a runway, or null when not in it. */
export function legOf(e: End, p: Spot): { leg: Leg; hand: 'left' | 'right'; miles: number } | null {
  if (p.up < 12) return null;
  const [s, left] = [alongOf(e, p) - e.displaced, leftOf(e, p)];
  const [ahead, across] = [Math.cos(p.turn - e.turn), Math.sin(p.turn - e.turn)];
  const hand = left > 0 ? 'left' : 'right';
  const far = Math.abs(left);
  const miles = Math.max(0, -s) / NM;
  if (ahead > 0.8 && s < 200 && s > -7 * NM && far < 250 + 0.09 * Math.max(0, -s)) {
    return { leg: 'final', hand, miles };
  }
  if (ahead > 0.8 && s >= 200 && s < e.length + 3 * NM && far < 700)
    return { leg: 'upwind', hand, miles: 0 };
  if (far > 500 && far < 2.6 * NM && ahead < -0.8 && s > -2.2 * NM && s < e.length + 1.5 * NM) {
    return { leg: 'downwind', hand, miles: 0 };
  }
  // Toward the line of the runway behind it, or away from it beyond its end.
  const closing = -Math.sign(left) * across;
  if (closing > 0.7 && s < 0 && s > -4 * NM && far < 2.6 * NM) return { leg: 'base', hand, miles };
  if (closing < -0.7 && s > e.length * 0.6 && s < e.length + 2.5 * NM && far < 2.2 * NM) {
    return { leg: 'crosswind', hand, miles: 0 };
  }
  return null;
}

/** Seconds until the player could touch down when it goes on in the usual way. */
export function arrivalIn(e: End, p: Spot): number {
  const [s, left] = [alongOf(e, p) - e.displaced, Math.abs(leftOf(e, p))];
  const leg = legOf(e, p)?.leg;
  const speed = Math.max(30, p.speed);
  const turn = 1300;
  const way =
    leg === 'downwind' || leg === 'crosswind' || leg === 'upwind'
      ? Math.max(0, s + turn) + left + turn
      : leg === 'base'
        ? left + Math.max(0, -s)
        : Math.hypot(s, left);
  return way / speed;
}

export interface TaxiWay {
  /** Names of the taxiways. */
  names: string[];
  /** Runways on the way that have to be crossed. */
  cross: number;
  steps: Step[];
}

/** From where the player stands to some nodes; the nose may have to turn around first. */
function find(ways: Ways, p: Spot, goals: Map<number, number>, small: boolean): TaxiWay | null {
  // The ends of the ways nearby.
  const near = new Map<number, number>();
  for (const e of ways.edges) {
    if (e.kind === RUNWAY || (small && e.kind === LEAD)) continue;
    for (let k = 1; k < e.points.length; k++) {
      const [a, b] = [e.points[k - 1]!, e.points[k]!];
      const [ux, uy] = [b[0] - a[0], b[1] - a[1]];
      const f = ((p.x - a[0]) * ux + (p.y - a[1]) * uy) / Math.max(1e-6, ux * ux + uy * uy);
      const at = Math.min(1, Math.max(0, f));
      const far = Math.hypot(a[0] + ux * at - p.x, a[1] + uy * at - p.y);
      if (far > 260) continue;
      for (const n of [e.a, e.b]) {
        const [x, y] = ways.nodes[n]!;
        const cost = 3 * far + Math.hypot(x - p.x, y - p.y);
        if (cost < (near.get(n) ?? Infinity)) near.set(n, cost);
      }
    }
  }
  const first = [...near].toSorted((a, b) => a[1] - b[1]).slice(0, 6);
  let best: Step[] | null = null;
  let least = Infinity;
  for (const [n, cost] of first) {
    const steps = ways.route(n, goals);
    if (!steps?.length) continue;
    const all = cost + steps.reduce((sum, s) => sum + ways.edges[s.edge]!.length, 0);
    if (all < least) [best, least] = [steps, all];
  }
  if (!best) return null;
  const names: string[] = [];
  let cross = 0;
  for (const s of best) {
    const e = ways.edges[s.edge]!;
    if (e.name && (e.kind === TAXIWAY || e.kind === LANE) && names.at(-1) !== e.name)
      names.push(e.name);
    cross |= e.strip;
  }
  // Nobody can remember more; the last ones lead to the goal.
  return { names: names.filter((n, k) => names.indexOf(n) === k).slice(-4), cross, steps: best };
}

/** To the beginning of a runway. */
export function wayToRunway(ways: Ways, p: Spot, end: End, craft: Craft): TaxiWay | null {
  const goals = new Map<number, number>();
  for (const e of ways.edges) {
    if (e.kind !== RUNWAY) continue;
    for (const n of [e.a, e.b]) {
      const s = ways.along(end, n);
      if (s !== null && end.length - s >= craft.runway && s < 700)
        goals.set(n, 1.6 * Math.max(0, s));
    }
  }
  const way = find(ways, p, goals, true);
  return way && { ...way, cross: way.cross & ~(1 << end.runway) };
}

/** To the closest free place for small aircraft. */
export function wayToParking(ways: Ways, p: Spot, taken: ReadonlySet<number>): TaxiWay | null {
  const goals = new Map<number, number>();
  ways.stands.forEach((s, k) => {
    if (s.place < 3 && !taken.has(k)) goals.set(s.node, 0);
  });
  // Where all are taken any of them shows the way to the ramp.
  if (!goals.size) for (const s of ways.stands) goals.set(s.node, 0);
  return find(ways, p, goals, false);
}

/** The exit from a runway that lies ahead, as far as it has a name. */
export function exitAhead(ways: Ways, e: End, p: Spot): string | null {
  const s = alongOf(e, p);
  const need = s + Math.max(60, (p.speed ** 2 - 25) / 3);
  const exits = ways.nodes.flatMap((_, n) => {
    const at = ways.along(e, n);
    if (at === null || at < need) return [];
    const name = ways.links[n]!.map((l) => ways.edges[l.edge]!).find(
      (q) => q.kind !== RUNWAY && q.name,
    )?.name;
    return name ? [{ at, name }] : [];
  });
  return exits.toSorted((a, b) => a.at - b.at)[0]?.name ?? null;
}
