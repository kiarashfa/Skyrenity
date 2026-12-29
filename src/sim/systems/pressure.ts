import { RHO0 } from '../flight/air.ts';
import type { SystemsData } from './data.ts';
import type { Failures } from './failures.ts';

const near = (dt: number, seconds: number) => 1 - Math.exp(-dt / seconds);

/**
 * The two pressures behind airspeed, height and climb. When a hole is closed its line keeps what it
 * had, so the instruments mislead by themselves.
 */
export class Pressures {
  pitotPa = 101_325;
  staticPa = 101_325;
  /** Ice over the opening of the pitot tube and over the static ports, 1 closes it. */
  pitotIce = 0;
  staticIce = 0;

  constructor(
    readonly cabinSuction: SystemsData['cabinSuction'],
    private readonly failures: Failures,
  ) {}

  reset(outsidePa: number, calibrated: number): void {
    this.pitotIce = this.staticIce = 0;
    this.staticPa = outsidePa;
    this.pitotPa = outsidePa + 0.5 * RHO0 * calibrated ** 2;
  }

  step(outsidePa: number, calibrated: number, alternateStatic: boolean, dt: number): void {
    const onrush = 0.5 * RHO0 * calibrated ** 2;
    if (alternateStatic) {
      const cabin = outsidePa - onrush * this.cabinSuction;
      this.staticPa += (cabin - this.staticPa) * near(dt, 0.3);
    } else if (this.staticIce < 1 && !this.failures.has('static')) {
      this.staticPa += (outsidePa - this.staticPa) * near(dt, 0.05);
    }
    // Dirt closes the tube and its drain: the pressure of that moment stays in there.
    if (this.failures.has('pitot')) return;
    // With ice its drain stays open: with the front closed the tube empties to the pressure outside.
    const goal = this.pitotIce < 1 ? outsidePa + onrush : outsidePa;
    this.pitotPa += (goal - this.pitotPa) * near(dt, this.pitotIce < 1 ? 0.05 : 2.5);
  }

  /** Calibrated airspeed that these pressures amount to, m/s. */
  get calibrated(): number {
    return Math.sqrt((2 * Math.max(0, this.pitotPa - this.staticPa)) / RHO0);
  }
}
