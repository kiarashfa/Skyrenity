/** A place on or above the WGS84 ellipsoid. Angles in radians, height in meters. */
export interface Geo {
  lat: number;
  lon: number;
  height: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Equatorial radius and squared eccentricity of WGS84. */
export const EARTH_A = 6378137;
export const EARTH_E2 = 6.69437999014e-3;
export const DEG = Math.PI / 180;

export const geoDeg = (latDeg: number, lonDeg: number, height = 0): Geo => ({
  lat: latDeg * DEG,
  lon: lonDeg * DEG,
  height,
});

/** Distance from the axis and along the axis of a point on the ellipsoid. */
export function meridian(lat: number, height = 0): { q: number; p: number } {
  const s = Math.sin(lat);
  const n = EARTH_A / Math.sqrt(1 - EARTH_E2 * s * s);
  return { q: (n + height) * Math.cos(lat), p: (n * (1 - EARTH_E2) + height) * s };
}

/**
 * Flat working space around an anchor on the ellipsoid: +X east, +Y up, -Z north, in meters.
 * Conversions are exact, so distant ground drops away with the curve of the earth.
 */
export class LocalFrame {
  readonly q0: number;
  readonly p0: number;
  readonly sin: number;
  readonly cos: number;

  constructor(readonly anchor: Geo) {
    const m = meridian(anchor.lat);
    this.q0 = m.q;
    this.p0 = m.p;
    this.sin = Math.sin(anchor.lat);
    this.cos = Math.cos(anchor.lat);
  }

  toLocal(g: Geo): Vec3 {
    const { q, p } = meridian(g.lat, g.height);
    const u = g.lon - this.anchor.lon;
    // 1 - cos(u), written so that small angles keep their precision.
    const c1 = 2 * Math.sin(u / 2) ** 2;
    const out = q - this.q0 - q * c1;
    const dp = p - this.p0;
    return {
      x: q * Math.sin(u),
      y: this.cos * out + this.sin * dp,
      z: this.sin * out - this.cos * dp,
    };
  }

  toGeo(v: Vec3): Geo {
    const north = -v.z;
    const out = this.q0 + this.cos * v.y - this.sin * north;
    const p = this.p0 + this.sin * v.y + this.cos * north;
    const lon = this.anchor.lon + Math.atan2(v.x, out);
    const q = Math.hypot(out, v.x);
    let lat = Math.atan2(p, q * (1 - EARTH_E2));
    let height = 0;
    for (let i = 0; i < 6; i++) {
      const s = Math.sin(lat);
      const n = EARTH_A / Math.sqrt(1 - EARTH_E2 * s * s);
      height = q / Math.cos(lat) - n;
      lat = Math.atan2(p, q * (1 - (EARTH_E2 * n) / (n + height)));
    }
    return { lat, lon, height };
  }
}
