import { describe, expect, it } from 'vitest';
import { AIRCRAFT, FUEL, LOAD } from '../../src/app/starts.ts';
import { CARDINAL_SYSTEMS } from '../../src/data/aircraft/cessna-177b-systems.ts';
import { dayAir, flatWorld, type Moisture } from '../../src/sim/flight/air.ts';
import { neutralControls } from '../../src/sim/flight/aircraft.ts';
import { FlightModel } from '../../src/sim/flight/model.ts';
import { DEG, geoDeg } from '../../src/sim/math/geo.ts';
import { BEST_POWER, leverFor, richness, strength } from '../../src/sim/systems/engine-care.ts';
import { Instruments } from '../../src/sim/systems/instruments.ts';
import { Systems } from '../../src/sim/systems/systems.ts';
import { moistureAt } from '../../src/world/moisture.ts';
import { SKIES } from '../../src/world/weather.ts';

interface Day {
  heightM?: number;
  warmK?: number;
  moisture?: Moisture;
  throttle?: number;
  speed?: number;
}

/** An aircraft held in cruise: its engine runs, its systems work, and it stays where it is. */
function aloft(day: Day = {}) {
  const { heightM = 1000, warmK = 0, throttle = 0.7, speed = 58 } = day;
  const wet = day.moisture ?? { liquid: 0, spreadK: 15 };
  const world = flatWorld({
    air: (p, out) => dayAir(p.height, out, warmK, 101_325),
    moisture: (_, _t, out) => void Object.assign(out, wet),
  });
  const model = new FlightModel(AIRCRAFT, world, LOAD);
  const at = geoDeg(37.5, -122.3, heightM);
  model.place(at, { heading: 1, pitch: 0.03, bank: 0 }, speed, 0, 2400);
  const controls = { ...neutralControls(), throttle, propeller: 0.7 };
  model.settle(controls, 1);
  model.controls = controls;
  const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
  systems.reset(model);
  const instruments = new Instruments();
  instruments.update(model, systems, 0);
  /** Time goes on for the systems, while the aircraft keeps its height and speed. */
  const wait = (seconds: number, dt = 0.05) => {
    for (let t = 0; t < seconds; t += dt) {
      model.settle(controls, 1 / 240);
      systems.step(model, dt);
      instruments.update(model, systems, dt);
    }
  };
  const read = instruments.readings;
  return { model, systems, controls, wait, read, panel: systems.panel, wet };
}

describe('fuel', () => {
  it('goes from both tanks at the rate of the handbook, and the aircraft gets lighter', () => {
    const f = aloft({ throttle: 0.75 });
    const before = f.model.mass.kg;
    f.wait(360, 0.1);
    const burned = 100 - f.systems.fuel.leftKg - f.systems.fuel.rightKg;
    const gallonsPerHour = (burned * 10) / (6 * 0.45359237);
    expect(gallonsPerHour).toBeGreaterThan(7);
    expect(gallonsPerHour).toBeLessThan(13);
    expect(before - f.model.mass.kg).toBeCloseTo(burned, 1);
    expect(Math.abs(f.systems.fuel.leftKg - f.systems.fuel.rightKg)).toBeLessThan(0.3);
  });

  it('one tank alone runs dry, the engine stops and starts again on the other', () => {
    const f = aloft();
    f.systems.fuel.fill(CARDINAL_SYSTEMS.fuel.unusableKg + 0.02, 50);
    f.panel.selector = 'left';
    f.wait(10);
    expect(f.model.service.fire).toBe(true);
    f.wait(70);
    expect(f.model.service.fire).toBe(false);
    expect(f.read.fuelPsi).toBeLessThan(0.5);
    f.panel.selector = 'both';
    f.wait(5);
    expect(f.model.service.fire).toBe(true);
    // The heavier right wing is felt.
    expect(f.model.mass.cg.y).toBeGreaterThan(0.05);
  });

  it('the shutoff valve stops the engine after what is left in the lines', () => {
    const f = aloft();
    f.panel.fuelOpen = false;
    f.wait(5);
    expect(f.model.service.fire).toBe(true);
    f.wait(70);
    expect(f.model.service.fire).toBe(false);
  });
});

describe('electricity', () => {
  it('the alternator carries the load, the battery takes a little', () => {
    const f = aloft();
    f.wait(3);
    expect(f.systems.electrical.volts).toBeCloseTo(14, 1);
    expect(f.read.amps).toBeGreaterThan(0);
    expect(f.read.amps).toBeLessThan(5);
  });

  it('without the alternator the battery lasts between half an hour and two hours', () => {
    const f = aloft();
    f.panel.alternator = false;
    f.wait(5);
    expect(f.read.amps).toBeLessThan(-10);
    let minutes = 0;
    while (f.systems.electrical.power > 0.5 && minutes < 300) {
      f.wait(60, 1);
      minutes++;
    }
    expect(minutes).toBeGreaterThan(30);
    expect(minutes).toBeLessThan(120);
    // The engine has its own sparks; gauges and flaps have nothing.
    expect(f.model.service.fire).toBe(true);
    f.wait(900, 1);
    expect(f.read.fuelLeft).toBeLessThan(0.1);
    expect(f.model.service.flapPower).toBeLessThan(0.1);
  });
});

describe('gyros and compass', () => {
  it('the horizon falls over some minutes after the suction is gone', () => {
    const f = aloft();
    f.systems.coPilot = false;
    f.model.propeller!.spin(0);
    const push = { x: 0, y: 0, z: -9.8 };
    const level = { heading: 1, pitch: 0, bank: 0 };
    const { gyros } = f.systems;
    gyros.reset(level);
    const run = (s: number) => {
      for (let t = 0; t < s; t += 0.1) gyros.step(0, level, push, 0.65, 0.1);
    };
    run(20);
    expect(gyros.suction).toBeLessThan(0.1);
    expect(Math.abs(gyros.error.bank)).toBeLessThan(2 * DEG);
    run(400);
    expect(Math.abs(gyros.error.bank)).toBeGreaterThan(15 * DEG);
  });

  it('the direction drifts by ten to twenty degrees an hour until it is set', () => {
    const { gyros } = aloft().systems;
    const level = { heading: 1, pitch: 0, bank: 0 };
    gyros.reset(level);
    for (let t = 0; t < 3600; t++) gyros.step(2400, level, { x: 0, y: 0, z: -9.8 }, 0.65, 1);
    // The panel counts from magnetic north.
    const north = -gyros.field.declination;
    const drift = Math.abs(gyros.error.heading - north) / DEG;
    expect(drift).toBeGreaterThan(9);
    expect(drift).toBeLessThan(20);
    gyros.align();
    expect(gyros.error.heading).toBeCloseTo(north, 9);
  });

  it('the compass is right in level flight and lags in a turn through north', () => {
    const { gyros } = aloft().systems;
    const settle = (magnetic: number, bank: number) => {
      const heading = magnetic + gyros.field.declination;
      const push = { x: 0, y: 0, z: -9.8 / Math.cos(bank) };
      gyros.reset({ heading, pitch: 0, bank });
      for (let t = 0; t < 8; t += 0.05) {
        gyros.step(2400, { heading, pitch: 0, bank }, push, 0.65, 0.05);
      }
      const off = gyros.compass - magnetic;
      return Math.atan2(Math.sin(off), Math.cos(off)) / DEG;
    };
    for (const h of [0, 1, 2.5, 4]) expect(settle(h, 0)).toBeCloseTo(0, 1);
    // Turning right through north it shows too little, through south too much.
    expect(settle(0, 18 * DEG)).toBeLessThan(-15);
    expect(settle(180 * DEG, 18 * DEG)).toBeGreaterThan(15);
  });
});

describe('pressures', () => {
  it('a closed pitot tube takes the airspeed away and leaves the height alone', () => {
    const f = aloft();
    const height = f.read.altitudeFt;
    f.wait(2);
    expect(f.read.airspeedKt).toBeGreaterThan(90);
    f.systems.coPilot = false;
    f.wet.liquid = 0.5;
    f.systems.pressures.pitotIce = 1.2;
    f.model.world.air = (p, out) => dayAir(p.height, out, -25, 101_325);
    f.wait(15);
    expect(f.read.airspeedKt).toBeLessThan(35);
    expect(f.read.altitudeFt).toBeCloseTo(height, -2);
  });

  it('the alternate source reads four to five knots high in the middle range', () => {
    const f = aloft({ speed: 51 });
    f.wait(2);
    const before = f.read.airspeedKt;
    f.panel.alternateStatic = true;
    f.wait(3);
    expect(f.read.airspeedKt - before).toBeGreaterThan(2.5);
    expect(f.read.airspeedKt - before).toBeLessThan(6);
    expect(f.read.altitudeFt).toBeGreaterThan(3290);
  });
});

describe('mixture and warmth', () => {
  it('has its best power a little on the rich side and quits when too lean', () => {
    expect(strength(BEST_POWER)).toBeCloseTo(1, 6);
    expect(strength(1.35)).toBeGreaterThan(0.9);
    expect(strength(0.55)).toBe(0);
    // Full rich at 10,000 ft costs power that leaning brings back.
    const thin = 0.905;
    expect(strength(richness(1, thin))).toBeLessThan(0.86);
    expect(strength(richness(leverFor(BEST_POWER, thin), thin))).toBeCloseTo(1, 3);
  });

  it('pulling the mixture stops the engine', () => {
    const f = aloft();
    f.systems.coPilot = false;
    f.panel.mixture = 0;
    f.wait(1);
    expect(f.model.service.fire).toBe(false);
  });

  it('gauges stand in the green in cruise and at idle on the ground the oil keeps its pressure', () => {
    const f = aloft();
    f.wait(600, 0.5);
    expect(f.read.headF).toBeGreaterThan(200);
    expect(f.read.headF).toBeLessThan(500);
    expect(f.read.oilF).toBeGreaterThan(100);
    expect(f.read.oilF).toBeLessThan(245);
    expect(f.read.oilPsi).toBeGreaterThan(60);
    expect(f.read.oilPsi).toBeLessThan(90);
    f.model.propeller!.spin(700);
    f.systems.step(f.model, 5);
    expect(f.systems.engine.oilPsi).toBeGreaterThan(25);
  });
});

describe('ice', () => {
  const damp = { liquid: 0.3, spreadK: 0 };

  it('forms in the carburetor on a mild damp day, and heat takes it away', () => {
    const f = aloft({ heightM: 900, warmK: 2, moisture: { ...damp }, throttle: 0.35 });
    f.systems.coPilot = false;
    f.wait(150, 0.1);
    expect(f.systems.engine.carbIce).toBeGreaterThan(0.3);
    expect(f.model.service.breath).toBeLessThan(0.9);
    f.panel.carbHeat = 1;
    f.wait(60, 0.1);
    expect(f.systems.engine.carbIce).toBeLessThan(0.02);
  });

  it('the co-pilot does not let it come that far', () => {
    const f = aloft({ heightM: 900, warmK: 2, moisture: { ...damp }, throttle: 0.35 });
    f.wait(300, 0.1);
    expect(f.systems.engine.carbIce).toBeLessThan(0.1);
    expect(f.systems.news[0]).toMatch(/carburetor heat on/);
  });

  it('does not form in dry or in warm air', () => {
    const dry = aloft({ throttle: 0.35 });
    dry.wait(300, 0.1);
    expect(dry.systems.engine.carbIce).toBe(0);
    expect(dry.systems.ice.mm).toBe(0);
    expect(dry.systems.ice.frost).toBe(0);
  });

  it('grows on wing and windows in a cold cloud, costs lift, and melts below', () => {
    const f = aloft({ heightM: 2500, warmK: -5, moisture: { ...damp } });
    f.wait(600, 0.1);
    const { ice } = f.systems;
    // About a third of a millimeter to one a minute.
    expect(ice.mm).toBeGreaterThan(2);
    expect(ice.mm).toBeLessThan(10);
    expect(f.model.wing.ice).toBeGreaterThan(0.15);
    // The windows are kept free enough, the pitot tube is warm.
    expect(ice.frost).toBeLessThan(0.6);
    expect(f.read.airspeedKt).toBeGreaterThan(80);
    f.model.world.air = (p, out) => dayAir(p.height, out, 12, 101_325);
    f.wait(120, 0.1);
    expect(ice.mm).toBe(0);
    expect(ice.frost).toBeLessThan(0.02);
  });
});

describe('water in the air', () => {
  const at = (sky: keyof typeof SKIES, height: number, heap: number | null) => {
    const out = { liquid: 0, spreadK: 0 };
    moistureAt(SKIES[sky], height, heap, 0, out);
    return out;
  };

  it('is dry below a high cloud and saturated inside of it', () => {
    expect(at('fair', 0, 1).spreadK).toBeCloseTo(9.2, 1);
    expect(at('fair', 1300, 0.9)).toMatchObject({ spreadK: 0 });
    expect(at('fair', 1300, 0.9).liquid).toBeGreaterThan(0.1);
    expect(at('fair', 1300, -0.5).liquid).toBe(0);
    expect(at('clear', 2000, 0).liquid).toBe(0);
  });

  it('is saturated in fog and wet in rain', () => {
    expect(at('fog', 50, 0).liquid).toBeGreaterThan(0.05);
    expect(at('rain', 200, 0).liquid).toBeGreaterThan(0.05);
  });
});
