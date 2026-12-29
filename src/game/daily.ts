import type { Challenge } from './challenge.ts';

/** One challenge of a day or a week, with its own weather and hour. Everybody gets the same one. */
export interface Due {
  /** `2026-12-29` for a day, `2026-W53` for a week. */
  key: string;
  challenge: Challenge;
}

const two = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date): string =>
  `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** Days since 1970 on the calendar of the player, not on the clock of Greenwich. */
const dayNumber = (d: Date): number =>
  Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
/** Weeks begin on Monday; 1970 began on a Thursday. */
const weekNumber = (d: Date): number => Math.floor((dayNumber(d) + 3) / 7);

/** The week as the calendar counts it: the first one of a year has its first Thursday. */
export function weekKey(d: Date): string {
  const thursday = new Date((weekNumber(d) * 7 - 3 + 3) * 86_400_000);
  const year = thursday.getUTCFullYear();
  const first = Date.UTC(year, 0, 1) / 86_400_000;
  const week = Math.floor((thursday.getTime() / 86_400_000 - first) / 7) + 1;
  return `${year}-W${two(week)}`;
}

/** Numbers from 0 to 1 that follow from a seed, the same in every browser. */
export function dice(seed: number): () => number {
  let s = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** All of them once in an order of chance before one comes again. */
function drawn<T>(list: readonly T[], n: number, seed: number): T {
  const order = (round: number) => {
    const roll = dice(seed + round);
    const all = [...list];
    for (let k = all.length - 1; k > 0; k--) {
      const j = Math.floor(roll() * (k + 1));
      [all[k], all[j]] = [all[j]!, all[k]!];
    }
    return all;
  };
  const round = Math.floor(n / list.length);
  const all = order(round);
  // The last one of a round is not the first one of the next.
  if (order(round - 1).at(-1) === all[0]) [all[0], all[1]] = [all[1]!, all[0]!];
  return all[n - round * list.length]!;
}

/** The challenge with weather and hour drawn from what it allows. */
export function varied(c: Challenge, roll: () => number): Challenge {
  const own: Record<string, number> = { ...c.own };
  for (const [key, [from, to]] of Object.entries(c.vary.own))
    own[key] = from + roll() * (to - from);
  const { hours } = c.vary;
  return { ...c, own, hour: hours[Math.floor(roll() * hours.length)] ?? c.hour };
}

export function dayOf(list: readonly Challenge[], now: Date): Due {
  const n = dayNumber(now);
  return { key: dayKey(now), challenge: varied(drawn(list, n, 7001), dice(n)) };
}

export function weekOf(list: readonly Challenge[], now: Date): Due {
  const n = weekNumber(now);
  return { key: weekKey(now), challenge: varied(drawn(list, n, 9001), dice(n + 500_000)) };
}

/** How long it is still there, in words. */
export function leftOf(kind: 'day' | 'week', now: Date): string {
  if (kind === 'week') {
    const days = 6 - ((dayNumber(now) + 3) % 7);
    return days ? 'until Sunday' : 'until tonight';
  }
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const hours = Math.ceil((end.getTime() - now.getTime()) / 3_600_000);
  return hours > 1 ? `a new one in ${hours} hours` : 'a new one within the hour';
}
