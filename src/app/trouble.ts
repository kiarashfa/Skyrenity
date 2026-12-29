import {
  FAILURE_GROUPS,
  FAILURE_RATES,
  FAILURE_WORDS,
  type FailureRate,
} from '../data/aircraft/cessna-177b-failures.ts';
import type { FailureName } from '../sim/systems/failures.ts';
import type { Systems } from '../sim/systems/systems.ts';

export interface FailureView {
  rate: FailureRate;
  /** Something may be broken that the pilot has not been told about. */
  secret: boolean;
  groups: {
    name: string;
    items: { id: FailureName; name: string; sign: string; on: boolean }[];
  }[];
}

/** Seconds that a sign must be there before the co-pilot speaks of it. */
const NOTICE = 4;

/** Failures as the player sets them, and the co-pilot who notices them. */
export class Trouble {
  /** The panel shows what has come by chance as well. */
  shown = false;
  private rate: FailureRate = 'off';
  private readonly seen = new Map<FailureName, number>();

  constructor(private readonly systems: Systems) {}

  reset(): void {
    this.seen.clear();
    this.shown = false;
  }

  choose(rate: FailureRate): void {
    const { minutes } = FAILURE_RATES.find((r) => r.id === rate)!;
    this.rate = rate;
    this.shown = false;
    this.systems.failures.every = minutes === null ? null : minutes * 60;
  }

  /** Gives a line for the co-pilot to say, once for each failure. */
  update(now: { satellites: number; rolls: boolean }, dt: number): string | null {
    const { systems, seen } = this;
    const { active } = systems.failures;
    for (const name of seen.keys()) if (!systems.failures.has(name)) seen.delete(name);
    for (const name of active) {
      const before = seen.get(name) ?? 0;
      if (before > NOTICE || !FAILURE_WORDS[name].shows(systems, now)) continue;
      seen.set(name, before + dt);
      if (before + dt > NOTICE && systems.coPilot) return `Co-pilot: ${FAILURE_WORDS[name].says}.`;
    }
    return null;
  }

  view(): FailureView {
    const { failures } = this.systems;
    const secret = failures.every !== null && !this.shown;
    return {
      rate: this.rate,
      secret,
      groups: FAILURE_GROUPS.map(({ name, items }) => ({
        name,
        items: items.map((id) => ({
          id,
          name: FAILURE_WORDS[id].name,
          sign: FAILURE_WORDS[id].sign,
          on: failures.has(id) && !(secret && failures.byChance.has(id)),
        })),
      })),
    };
  }
}
