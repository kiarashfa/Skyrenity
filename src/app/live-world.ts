import { type AirSample, type FlightWorld, standardAir, type Surface } from '../sim/flight/air.ts';
import { bumps } from '../sim/flight/bumps.ts';
import { EARTH_A, type Geo, type Vec3 } from '../sim/math/geo.ts';
import { latToV } from '../sim/math/mercator.ts';
import type { Airport } from '../world/airports.ts';
import type { GroundHeights } from '../world/tiles.ts';

/** Distance between the points that give the slope of the ground, m. */
const REACH = 3;

/**
 * The loaded map as the flight model meets it: heights, slopes and water. The air is still and
 * standard. Off the pavement of an airport all land counts as grass.
 */
export class LiveWorld implements FlightWorld {
  /** Difference between the ground that is felt and the ground of the map. */
  private step = 0;
  private seen = 0;

  constructor(
    private readonly ground: GroundHeights,
    private readonly airports: Airport[],
  ) {}

  groundHeight(p: Geo): number {
    return this.ground.at(p.lon, latToV(p.lat)) + this.step;
  }

  groundNormal(p: Geo, out: Vec3): void {
    const v = latToV(p.lat);
    const [across, up] = [REACH / (EARTH_A * Math.cos(p.lat)), REACH / EARTH_A];
    const here = this.ground.at(p.lon, v);
    const x = (here - this.ground.at(p.lon + across, v)) / REACH;
    const z = (this.ground.at(p.lon, latToV(p.lat + up)) - here) / REACH;
    const k = 1 / Math.hypot(x, 1, z);
    out.x = x * k;
    out.y = k;
    out.z = z * k;
  }

  surface(p: Geo): Surface {
    for (const a of this.airports) if ((a.pavement(p) ?? -1) > 0) return 'asphalt';
    return this.ground.water(p.lon, latToV(p.lat)) ? 'water' : 'grass';
  }

  bumps(p: Geo, surface: Surface): number {
    return bumps(p, surface);
  }

  air(p: Geo, out: AirSample): void {
    standardAir(p.height, out);
  }

  wind(_: Geo, _time: number, out: Vec3): void {
    out.x = out.y = out.z = 0;
  }

  /** Call before and after new map tiles arrive, with the place of the aircraft. */
  beforeTiles(p: Geo): void {
    this.seen = this.groundHeight(p);
  }

  /**
   * A finer tile can lie a little higher or lower than the one before it. The wheels must not be
   * kicked by that, so near the ground the difference fades out slowly.
   */
  afterTiles(p: Geo, dt: number): void {
    this.step += this.seen - this.groundHeight(p);
    if (p.height - this.groundHeight(p) > 30) this.step = 0;
    const most = 0.15 * dt;
    this.step -= Math.max(-most, Math.min(most, this.step));
  }
}
