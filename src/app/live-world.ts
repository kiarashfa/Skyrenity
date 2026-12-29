import {
  type AirSample,
  dayAir,
  type FlightWorld,
  type Moisture,
  type Surface,
} from '../sim/flight/air.ts';
import { bumps } from '../sim/flight/bumps.ts';
import { EARTH_A, type Geo, type Vec3 } from '../sim/math/geo.ts';
import { latToV } from '../sim/math/mercator.ts';
import { AirFlow, type Overhead } from '../world/air-flow.ts';
import type { Airport } from '../world/airports.ts';
import { moistureAt } from '../world/moisture.ts';
import type { GroundHeights } from '../world/tiles.ts';
import type { Weather } from '../world/weather.ts';

/** Distance between the points that give the slope of the ground, m. */
const REACH = 3;

/** The sky as it is now. */
export interface SkyNow {
  readonly weather: Readonly<Weather>;
  overhead(p: Geo): Overhead | null;
  /** Sine of the height of the sun. */
  readonly sunHeight: number;
}

/**
 * The loaded map and the sky as the flight model meets them: heights, slopes, water and moving air.
 * Off the pavement of an airport all land counts as grass.
 */
export class LiveWorld implements FlightWorld {
  /** Difference between the ground that is felt and the ground of the map. */
  private step = 0;
  private seen = 0;
  readonly flow: AirFlow;

  constructor(
    private readonly ground: GroundHeights,
    private readonly airports: Airport[],
    private readonly sky: SkyNow,
  ) {
    this.flow = new AirFlow(() => sky.weather, {
      ground: (lat, lon) => ground.at(lon, latToV(lat)),
      water: (lat, lon) => ground.water(lon, latToV(lat)),
      over: (p) => sky.overhead(p),
      sun: () => sky.sunHeight,
    });
  }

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
    const { warmK, pressureHpa } = this.sky.weather;
    dayAir(p.height, out, warmK, pressureHpa * 100);
  }

  wind(p: Geo, time: number, out: Vec3): void {
    this.flow.at(p, time, out);
  }

  moisture(p: Geo, _time: number, out: Moisture): void {
    const over = this.sky.overhead(p);
    moistureAt(this.sky.weather, p.height, over?.heap ?? null, over?.rain ?? 0, out);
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
