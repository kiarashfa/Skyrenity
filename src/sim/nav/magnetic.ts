import { EARTH_A, EARTH_E2, type Geo } from '../math/geo.ts';
import { WMM, WMM_EPOCH } from './wmm.ts';

export interface MagneticField {
  /** How far the compass points to the right of true north, rad. */
  declination: number;
  /** How steeply the lines of the field go down, rad. */
  dip: number;
}

const DEGREE = 12;
/** Radius of the sphere that the model is written for, m. */
const SPHERE = 6371200;
const at = (n: number, m: number) => (n * (n + 1)) / 2 + m;

/** The field of the earth at a place, by the World Magnetic Model. `year` such as 2026.9. */
export function magneticField(p: Geo, year: number): MagneticField {
  // From the ellipsoid to the sphere of the model.
  const [sin, cos] = [Math.sin(p.lat), Math.cos(p.lat)];
  const wide = EARTH_A / Math.sqrt(1 - EARTH_E2 * sin * sin);
  const out = (wide + p.height) * cos;
  const up = (wide * (1 - EARTH_E2) + p.height) * sin;
  const r = Math.hypot(out, up);
  const [s, c] = [up / r, Math.max(1e-9, out / r)];

  // Legendre functions of the latitude, in the measure of Schmidt, and their slopes.
  const P = new Float64Array(at(DEGREE, DEGREE) + 1);
  const D = new Float64Array(P.length);
  P[0] = 1;
  for (let n = 1; n <= DEGREE; n++) {
    for (let m = 0; m <= n; m++) {
      const k = at(n, m);
      if (m === n) {
        const f = n === 1 ? 1 : Math.sqrt((2 * n - 1) / (2 * n));
        P[k] = f * c * P[at(n - 1, n - 1)]!;
        D[k] = f * (c * D[at(n - 1, n - 1)]! - s * P[at(n - 1, n - 1)]!);
        continue;
      }
      const f = (2 * n - 1) / Math.sqrt(n * n - m * m);
      const g = Math.sqrt((n - 1) ** 2 - m * m) / Math.sqrt(n * n - m * m);
      const [a, b] = [at(n - 1, m), m <= n - 2 ? at(n - 2, m) : -1];
      P[k] = f * s * P[a]! - (b < 0 ? 0 : g * P[b]!);
      D[k] = f * (s * D[a]! + c * P[a]!) - (b < 0 ? 0 : g * D[b]!);
    }
  }

  let [north, east, down] = [0, 0, 0];
  let k = 0;
  for (let n = 1; n <= DEGREE; n++) {
    const far = (SPHERE / r) ** (n + 2);
    for (let m = 0; m <= n; m++, k++) {
      const [g0, h0, g1, h1] = WMM[k]!;
      const g = g0 + g1 * (year - WMM_EPOCH);
      const h = h0 + h1 * (year - WMM_EPOCH);
      const [cm, sm] = [Math.cos(m * p.lon), Math.sin(m * p.lon)];
      const wave = g * cm + h * sm;
      north -= far * wave * D[at(n, m)]!;
      east += (far * m * (g * sm - h * cm) * P[at(n, m)]!) / c;
      down -= far * (n + 1) * wave * P[at(n, m)]!;
    }
  }
  // Back to the level of the place, which leans a little against that of the sphere.
  const lean = Math.atan2(s, c) - p.lat;
  const level = north * Math.cos(lean) - down * Math.sin(lean);
  const deep = north * Math.sin(lean) + down * Math.cos(lean);
  return {
    declination: Math.atan2(east, level),
    dip: Math.atan2(deep, Math.hypot(level, east)),
  };
}
