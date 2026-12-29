import { density, type Moisture } from '../flight/air.ts';
import { magneticField } from '../nav/magnetic.ts';
import type { FlightModel } from '../flight/model.ts';
import type { Consumer, SystemsData } from './data.ts';
import { Electrical } from './electrical.ts';
import { BEST_POWER, EngineCare, leverFor, richness, strength } from './engine-care.ts';
import { Fuel } from './fuel.ts';
import { Gyros } from './gyros.ts';
import { Ice } from './ice.ts';
import { darkPanel, flyingPanel, type PanelState } from './panel.ts';
import { Pressures } from './pressure.ts';

/** Slower than this an engine does not go on by itself, rpm. */
const LEAST_RPM = 250;
/** Strokes of the primer beyond the right number that flood the engine. */
const TOO_MUCH = 5;
/** Seconds after which the magnetic field is looked up again. */
const FIELD = 5;
/** Seconds that carburetor heat stays on after the last ice is gone. */
const LINGER = 20;

/**
 * Everything on board that feeds, warms, measures and lights. It reads the flight model and hands
 * back what the engine and the wing get to feel of it.
 */
export class Systems {
  panel: PanelState = flyingPanel();
  readonly fuel: Fuel;
  readonly electrical: Electrical;
  readonly gyros: Gyros;
  readonly pressures: Pressures;
  readonly engine: EngineCare;
  readonly ice: Ice;
  /** The co-pilot looks after mixture, carburetor heat, pitot heat, windows and the direction gyro. */
  coPilot = true;
  /** What the pilot has set by hand: the co-pilot leaves it alone. */
  readonly mine = new Set<keyof PanelState>();
  /** Strokes of the primer that wait in the cylinders. */
  primed = 0;
  /** What the co-pilot has just done, to be shown. */
  readonly news: string[] = [];
  private readonly air: Moisture = { liquid: 0, spreadK: 15 };
  private clear = 0;
  private burning = true;
  /** Seconds that the starter has been turning a ready engine, and since the engine caught. */
  private cranked = 0;
  private caught = 99;
  private weighed = 0;
  private felt = 0;
  /** The magnetic field moves slowly over the years. */
  year = 2027;

  constructor(
    readonly data: SystemsData,
    private readonly start: { leftKg: number; rightKg: number },
  ) {
    this.fuel = new Fuel(data.fuel);
    this.electrical = new Electrical(data.electrical);
    this.gyros = new Gyros(data.gyros);
    this.pressures = new Pressures(data.cabinSuction);
    this.engine = new EngineCare(data.oil);
    this.ice = new Ice(data.ice);
  }

  /** Everything as it settles in a flight that is already going on. */
  reset(model: FlightModel, dark = false): void {
    const { torque, freeRpm } = this.data.starter;
    model.starter = { torque, free: (freeRpm * Math.PI) / 30 };
    this.panel = dark ? darkPanel() : flyingPanel();
    this.news.length = 0;
    this.mine.clear();
    this.primed = this.cranked = 0;
    this.caught = 99;
    this.fuel.fill(this.start.leftKg, this.start.rightKg);
    this.electrical.reset();
    this.gyros.field = magneticField(model.position, this.year);
    this.gyros.reset(model.euler);
    this.pressures.reset(model.air.pressurePa, model.calibrated);
    this.ice.mm = this.ice.frost = this.engine.carbIce = 0;
    this.burning = (model.engine?.fuelKgS ?? 0) > 0;
    if (dark) {
      this.gyros.sleep(model.euler);
      this.electrical.volts = 0;
      this.burning = false;
      this.fuel.psi = 0;
    } else if (this.coPilot) this.panel.mixture = leverFor(BEST_POWER, density(model.air));
    this.care(model, 0);
    this.hand(model);
    this.weigh(model);
  }

  step(model: FlightModel, dt: number): void {
    if (dt <= 0) return;
    const { panel, fuel, air } = this;
    model.world.moisture(model.position, model.time, air);
    const { euler, sums, controls } = model;
    const rpm = this.rpm(model);
    if (this.coPilot) this.lookAfter(model, dt);

    const burned = (model.engine?.fuelKgS ?? 0) * this.thirst(model) * dt;
    const { power } = this.electrical;
    const slip = Math.atan2(sums.fy, Math.max(1, -sums.fz));
    const { flaps } = model;
    fuel.step(panel, burned, { rpm, power, slip, pitch: euler.pitch, flaps }, dt);
    this.ignite(model, rpm, dt);

    const flapsMove = Math.abs(controls.flaps * model.data.controls.flapsMax - flaps) > 0.005;
    this.electrical.step(panel, rpm, this.consumers(flapsMove), dt);
    this.felt += dt;
    if (this.felt > FIELD) {
      this.felt = 0;
      this.gyros.field = magneticField(model.position, this.year);
    }
    const push = { x: sums.fx, y: sums.fy, z: sums.fz };
    this.gyros.step(rpm, euler, push, model.position.lat, dt);

    const heat = panel.pitotHeat ? power : 0;
    const flight = { airK: model.air.temperatureK, speed: model.airspeed, pitotHeat: heat };
    const more = this.ice.step({ ...flight, defrost: panel.defrost }, air, dt);
    const { pressures } = this;
    pressures.pitotIce = Math.max(0, Math.min(1.2, pressures.pitotIce + more));
    // The ports lie flat on the body: only heavy ice covers them.
    pressures.staticIce = this.ice.mm > 14 ? 1 : 0;
    pressures.step(model.air.pressurePa, model.calibrated, panel.alternateStatic, dt);

    this.care(model, dt);
    this.hand(model);
    this.weighed += dt;
    if (this.weighed > 1) this.weigh(model);
  }

  /** Strokes of the primer that the engine wants: none when it is warm, six on a very cold day. */
  get wants(): number {
    return this.engine.headF > 120
      ? 0
      : Math.max(1, Math.min(6, 1 + (75 - this.engine.headF) / 14));
  }

  get running(): boolean {
    return this.burning;
  }

  /** The engine catches when starter, sparks, fuel and mixture come together. */
  private ignite(model: FlightModel, rpm: number, dt: number): void {
    const { panel, fuel } = this;
    const ready = panel.magnetos !== 'off' && fuel.reachesEngine && this.strength(model) > 0;
    const turning = panel.starter && rpm > 60;
    // Full throttle and no fuel blow a flooded engine free.
    if (turning && panel.mixture < 0.05) this.primed = Math.max(0, this.primed - 1.2 * dt);
    this.caught += dt;
    if (this.burning) {
      this.burning = ready && (rpm > LEAST_RPM || this.caught < 2);
      return;
    }
    // A windmilling propeller starts it as well.
    if (ready && rpm > LEAST_RPM * 2) {
      this.burning = true;
      return;
    }
    const mixed = this.primed >= this.wants - 0.8 && this.primed < this.wants + TOO_MUCH;
    this.cranked = ready && turning && mixed ? this.cranked + dt : 0;
    if (this.cranked > 1.1) {
      this.burning = true;
      this.caught = this.cranked = this.primed = 0;
    }
  }

  private rpm(model: FlightModel): number {
    return ((model.propeller?.speed ?? 0) * 30) / Math.PI;
  }

  private rich(model: FlightModel): number {
    return richness(this.panel.mixture, density(model.air));
  }

  private strength(model: FlightModel): number {
    // Hot air is thin, and half of the ignition burns a little slower.
    const one = this.panel.magnetos === 'both' ? 1 : 0.95;
    return strength(this.rich(model)) * (1 - 0.13 * this.panel.carbHeat) * one;
  }

  /** Fuel taken against that of the handbook, which is flown at best power. */
  private thirst(model: FlightModel): number {
    return Math.max(0, this.rich(model) / BEST_POWER);
  }

  private consumers(flapsMove: boolean): Set<Consumer> {
    const p = this.panel;
    const on = new Set<Consumer>(['instruments', 'radios']);
    for (const name of ['navLights', 'beacon', 'strobes', 'taxiLight', 'landingLight'] as const) {
      if (p[name]) on.add(name);
    }
    if (p.panelLights > 0) on.add('panelLights');
    if (p.pitotHeat) on.add('pitotHeat');
    if (p.fuelPump) on.add('fuelPump');
    if (flapsMove) on.add('flaps');
    if (p.starter) on.add('starter');
    return on;
  }

  private care(model: FlightModel, dt: number): void {
    const { data } = model;
    const now = {
      rpm: this.rpm(model),
      share: (model.engine?.powerW ?? 0) / (data.engine?.ratedPowerW ?? 1),
      burning: this.burning,
      rich: this.rich(model),
      throttle: model.controls.throttle,
      airK: model.air.temperatureK,
      calibrated: model.calibrated,
      cowlFlaps: model.controls.cowlFlaps,
      carbHeat: this.panel.carbHeat,
    };
    this.engine.step(now, this.air, dt);
  }

  /** Tells the flight model what the systems leave of engine, wing and flap motor. */
  private hand(model: FlightModel): void {
    const { service } = model;
    service.fire = this.burning;
    service.work = this.strength(model);
    service.breath = 1 - 0.8 * this.engine.carbIce ** 1.3;
    service.flapPower = this.electrical.power;
    service.ice = this.ice.share;
    service.starter = this.panel.starter ? this.electrical.power : 0;
  }

  private weigh(model: FlightModel): void {
    this.weighed = 0;
    const { fuel, start } = this;
    const { fuelLeft, fuelRight } = model.data.mass.places;
    if (!fuelLeft || !fuelRight) return;
    model.carry([
      { kg: fuel.leftKg - start.leftKg, at: fuelLeft.at },
      { kg: fuel.rightKg - start.rightKg, at: fuelRight.at },
      { kg: this.ice.kg, at: model.mass.cg },
    ]);
  }

  private lookAfter(model: FlightModel, dt: number): void {
    const { panel, engine, ice, air, pressures, mine } = this;
    // Before the engine runs, everything belongs to the one who starts it.
    if (!this.burning) return;
    // What stands where it usually stands is taken back.
    if (panel.mixture > 0.97) mine.delete('mixture');
    if (panel.carbHeat < 0.03) mine.delete('carbHeat');
    if (!panel.pitotHeat) mine.delete('pitotHeat');
    if (panel.defrost < 0.03) mine.delete('defrost');
    const celsius = model.air.temperatureK - 273.15;
    if (!mine.has('mixture')) panel.mixture = leverFor(BEST_POWER, density(model.air));
    this.clear = engine.carbIce > 0.002 ? 0 : this.clear + dt;
    if (mine.has('carbHeat')) this.clear = 0;
    else if (engine.carbIce > 0.05 && panel.carbHeat < 1) {
      panel.carbHeat = 1;
      this.news.push('Co-pilot: carburetor heat on');
    } else if (panel.carbHeat > 0 && this.clear > LINGER) {
      panel.carbHeat = 0;
      this.news.push('Co-pilot: carburetor heat off');
    }
    const risk = celsius < 3 && (air.liquid > 0.01 || air.spreadK < 1);
    if (!panel.pitotHeat && risk) {
      panel.pitotHeat = true;
      this.news.push('Co-pilot: pitot heat on');
    } else if (
      panel.pitotHeat &&
      !mine.has('pitotHeat') &&
      !risk &&
      celsius > 5 &&
      pressures.pitotIce <= 0
    ) {
      panel.pitotHeat = false;
    }
    // The direction is set by the compass whenever the aircraft flies straight.
    if (Math.abs(model.euler.bank) < 0.05) this.gyros.align(1 - Math.exp(-dt / 20));
    if (mine.has('defrost')) return;
    if (ice.frost > 0.35) panel.defrost = 1;
    else if (ice.frost < 0.02) panel.defrost = 0;
  }
}
