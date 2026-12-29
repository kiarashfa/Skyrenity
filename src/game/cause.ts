import type { Row } from '../sim/flight/recorder.ts';

/** Why a flight ended, in words, and when it began to go wrong. */
export interface Cause {
  /** What happened: "Stalled at 200 ft in a steep turn". */
  what: string;
  /** What helps the next time. */
  help: string;
  /** Second of the recorder at which it began. */
  began: number;
}

export interface Ending {
  /** Part of the aircraft that hit the ground, or null. */
  struck: string | null;
  water: boolean;
}

const FT = 0.3048;
const height = (r: Row) => Math.max(0, Math.round((r.aboveGroundM - 1.2) / FT / 10) * 10);
const nice = (v: number) => v.toLocaleString('en-US');
const fpm = (mps: number) => nice(Math.round((Math.abs(mps) / FT) * 6) * 10);

/** First row of the last unbroken stretch in which something was true, looking back from `from`. */
function stretch(rows: readonly Row[], from: number, is: (r: Row) => boolean): number | null {
  if (from < 0 || !is(rows[from]!)) return null;
  let k = from;
  while (k > 0 && is(rows[k - 1]!)) k--;
  return k;
}

/** The last time that something began and lasted for `seconds`, not longer than `within` before the end. */
function lastTime(
  rows: readonly Row[],
  seconds: number,
  within: number,
  is: (r: Row) => boolean,
): Row | null {
  const end = rows.at(-1)!.timeS;
  for (let k = rows.length - 1; k >= 0 && end - rows[k]!.timeS < within; k--) {
    const first = stretch(rows, k, is);
    if (first === null) continue;
    if (rows[k]!.timeS - rows[first]!.timeS >= seconds) return rows[first]!;
    k = first;
  }
  return null;
}

/**
 * Finds the real cause of an end from what the recorder knows, `rows` at an even pace up to the last
 * moment. The first thing that went wrong counts, not the last.
 */
export function causeOf(rows: readonly Row[], { struck, water }: Ending): Cause {
  const last = rows.at(-1);
  if (!last) return { what: 'The flight is over', help: '', began: 0 };
  const where = water ? 'came down in the water' : 'hit the ground';
  const air = rows.filter((r) => r.wheelsDown === 0);
  const aloft = air.at(-1);

  // On its wheels: braked over, run into something, or a wing that touched.
  const rolling = stretch(rows, rows.length - 1, (r) => r.wheelsDown > 0);
  if (rolling !== null && last.timeS - rows[rolling]!.timeS > 1.5) {
    const row = rows[rolling]!;
    if (water) {
      return {
        what: 'Rolled into the water',
        help: 'Take the power away and brake as soon as all wheels are down.',
        began: Math.max(row.timeS, last.timeS - 8),
      };
    }
    const wing = struck?.includes('wing');
    return {
      what: wing
        ? 'A wing touched the ground while rolling'
        : `The ${struck ?? 'aircraft'} hit the ground while rolling`,
      help: wing
        ? 'It was too fast for the turn. Slow down first, then steer.'
        : 'Brake gently, and keep the yoke back so that the nose stays light.',
      began: Math.max(row.timeS, last.timeS - 6),
    };
  }
  if (!aloft) {
    return { what: `The ${struck ?? 'aircraft'} hit the ground`, help: '', began: last.timeS - 5 };
  }

  const stall = lastTime(rows, 0.35, 14, (r) => r.wheelsDown === 0 && r.stallMarginDeg < 0.3);
  if (stall && stall.aboveGroundM > 6) {
    const bank = Math.abs(stall.bankDeg);
    const high = nice(height(stall));
    if (stall.aboveGroundM < 14) {
      return {
        what: `Too slow at ${high} ft, and it dropped`,
        help: 'Keep the speed until you are close above the runway, then raise the nose only once.',
        began: stall.timeS - 2,
      };
    }
    return {
      what:
        bank > 28
          ? `Stalled at ${high} ft in a steep turn`
          : `Stalled at ${high} ft, ${Math.round(stall.indicatedKt)} knots`,
      help:
        bank > 28
          ? 'In a steep turn the wing stalls at a higher speed. Turn more gently close to the ground, and mind the speed.'
          : 'Lower the nose at once when the horn sounds, and give full power.',
      began: stall.timeS - 2,
    };
  }

  const steep = lastTime(rows, 0.5, 14, (r) => r.wheelsDown === 0 && Math.abs(r.bankDeg) > 55);
  if (steep && steep.aboveGroundM > 15) {
    return {
      what: `Turned over in a steep bank at ${nice(height(steep))} ft`,
      help: 'Beyond 45 degrees of bank the nose falls by itself. Bring the wings level first, then raise it.',
      began: steep.timeS - 1,
    };
  }

  const lean = stretch(air, air.length - 1, (r) => Math.abs(r.bankDeg) > 32);
  if (lean !== null && aloft.timeS - air[lean]!.timeS > 2.5 && air[lean]!.aboveGroundM > 15) {
    return {
      what: `Lost height in a steep turn from ${nice(height(air[lean]!))} ft on`,
      help: 'A steep turn needs more lift: turn more gently, or give power and hold the nose up.',
      began: air[lean]!.timeS,
    };
  }

  // Without an engine for a while before the end.
  const quiet = stretch(air, air.length - 1, (r) => r.rpm < 1100 && r.throttle > 0.3);
  if (quiet !== null && aloft.timeS - air[quiet]!.timeS > 3) {
    return {
      what: `No power from ${nice(height(air[quiet]!))} ft on, and it ${where}`,
      help: 'Without an engine, glide at 75 knots, choose a field early, and lower the flaps late.',
      began: air[quiet]!.timeS,
    };
  }

  const dive = lastTime(rows, 0.5, 14, (r) => r.wheelsDown === 0 && r.pitchDeg < -14);
  if (dive && dive.aboveGroundM > 25) {
    return {
      what: `Dived from ${nice(height(dive))} ft, and it ${where}`,
      help: 'Less power, wings level, and raise the nose gently while there is still height.',
      began: dive.timeS - 1,
    };
  }

  const sink = -aloft.climbMps;
  if (sink > 5.5 && !water) {
    const fell = stretch(air, air.length - 1, (r) => r.climbMps < -4.5);
    const from = fell === null ? aloft : air[fell]!;
    return {
      what: `Flew into the ground at ${fpm(sink)} ft/min`,
      help: `It had been sinking fast since ${nice(height(from))} ft. Raise the nose and give power as soon as the ground comes closer.`,
      began: from.timeS,
    };
  }
  if (aloft.aboveGroundM < 8 && sink > 2.2 && !water) {
    // The touch itself was too hard. It began where the sinking should have ended.
    const low = air.findLast((r) => r.aboveGroundM > 12) ?? air[0]!;
    const flat = aloft.pitchDeg < 0.5;
    return {
      what: flat
        ? `Touched the nose down at ${fpm(sink)} ft/min`
        : `Came down hard, at ${fpm(sink)} ft/min`,
      help: flat
        ? 'Raise the nose just above the horizon before the wheels touch.'
        : 'Raise the nose at about 15 ft, and leave a little power until then.',
      began: low.timeS,
    };
  }

  // The ground came up while the aircraft hardly sank.
  const before = air.findLast((r) => aloft.timeS - r.timeS > 8) ?? air[0]!;
  const lost = before.heightM - aloft.heightM;
  const closer = before.aboveGroundM - aloft.aboveGroundM;
  if (!water && closer > 20 && lost < closer * 0.4) {
    return {
      what: 'Flew into rising ground',
      help: 'A hill needs height before you reach it. Turn away early, and climb where the land is low.',
      began: before.timeS,
    };
  }

  const began = air.findLast((r) => r.aboveGroundM > 60) ?? air[0]!;
  return {
    what: water
      ? `Came down in the water at ${fpm(sink)} ft/min`
      : `Hit the ground at ${fpm(sink)} ft/min`,
    help: 'Watch the height, and give power before the ground is close.',
    began: began.timeS,
  };
}
