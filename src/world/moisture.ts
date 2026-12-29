import type { Weather } from './weather.ts';

const share = (v: number) => Math.max(0, Math.min(1, v));

/** Air at the ground cools by this much per meter until its water shows as cloud, K. */
const PER_METER = 1 / 125;

/**
 * Water in the air at a height above the sea, m. `heap` is the cloud above this place: zero is the
 * mean of the sky, one the middle of a cloud; null while it is not known.
 */
export function moistureAt(
  w: Pick<Weather, 'cover' | 'baseM' | 'tall' | 'fog' | 'fogTopM' | 'rain'>,
  height: number,
  heap: number | null,
  rainHere: number,
  /** Drops of cloud and rain, g/m3, and how far the air is from its dew point, K. */
  out: { liquid: number; spreadK: number },
): void {
  // A closed cover is thick everywhere.
  const thick = Math.max(heap ?? 0, (w.cover - 0.7) * 2.5);
  // The warmth of the rising air and its dew point meet at the foot of the clouds.
  let spread = Math.max(0, (w.baseM - height) * PER_METER);
  let liquid = 0;
  const top = w.baseM + 1.1 * w.tall * 2560 * Math.max(0.15, thick);
  if (height >= w.baseM) {
    const cloudy = w.cover > 0.95 ? 1 : w.cover < 0.02 ? 0 : share((thick - 0.1) / 0.3);
    const within = share((top - height) / 120);
    const inside = cloudy * within;
    // Between the clouds and above them the air is drier.
    spread = (1 - inside) * (3 + (height - w.baseM) / 400);
    // Water grows with the height above the foot.
    liquid = inside * (0.12 + 0.38 * share((height - w.baseM) / 900));
  }
  if (w.fog > 0.2 && height < w.fogTopM) {
    spread = 0;
    liquid = Math.max(liquid, 0.15 * w.fog);
  }
  const rain = Math.max(w.rain, rainHere);
  if (rain > 0.02 && height < top) {
    spread = Math.min(spread, 2.5 * (1 - rain));
    liquid = Math.max(liquid, 0.25 * rain);
  }
  out.liquid = liquid;
  out.spreadK = spread;
}
