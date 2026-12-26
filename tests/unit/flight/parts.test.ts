import { describe, expect, it } from 'vitest';
import { cessna177b } from '../../../src/data/aircraft/cessna-177b.ts';
import type { SectionData, SurfaceData } from '../../../src/sim/flight/aircraft.ts';
import { density, flatWorld, soundSpeed, standardAir } from '../../../src/sim/flight/air.ts';
import { PistonEngine } from '../../../src/sim/flight/engine.ts';
import { FlightModel, weigh } from '../../../src/sim/flight/model.ts';
import { Sums } from '../../../src/sim/flight/sums.ts';
import { LiftingSurface } from '../../../src/sim/flight/surface.ts';
import {
  attitudeToQuat,
  bodyMatrix,
  bodyToLocal,
  quatToAttitude,
  turn,
} from '../../../src/sim/math/frames.ts';
import { DEG, geoDeg } from '../../../src/sim/math/geo.ts';
import { FULL, MIDDLE } from './measure.ts';
import { FT, parked, run, STEP } from './pilot.ts';

describe('air', () => {
  it('follows the standard atmosphere', () => {
    const a = { temperatureK: 0, pressurePa: 0 };
    for (const [ft, kelvin, hPa] of [
      [0, 288.15, 1013.25],
      [10000, 268.34, 696.8],
      [36089, 216.65, 226.3],
      [50000, 216.65, 116.0],
    ] as const) {
      standardAir(ft * FT, a);
      expect(a.temperatureK).toBeCloseTo(kelvin, 1);
      expect(a.pressurePa / 100 / hPa).toBeCloseTo(1, 2);
    }
    standardAir(0, a);
    expect(density(a)).toBeCloseTo(1.225, 3);
    expect(soundSpeed(a)).toBeCloseTo(340.3, 1);
  });
});

describe('attitude', () => {
  it('goes to a quaternion and back', () => {
    for (const heading of [0.1, 2, 4, 6]) {
      for (const pitch of [-1.2, 0, 0.7]) {
        for (const bank of [-3, -0.5, 0, 1.4]) {
          const b = quatToAttitude(attitudeToQuat({ heading, pitch, bank }));
          expect(b.heading).toBeCloseTo(heading, 9);
          expect(b.pitch).toBeCloseTo(pitch, 9);
          expect(b.bank).toBeCloseTo(bank, 9);
        }
      }
    }
  });

  it('turns the way the rates say', () => {
    const level = attitudeToQuat({ heading: 1, pitch: 0, bank: 0 });
    expect(quatToAttitude(turn(level, 0.2, 0, 0, 1)).bank).toBeCloseTo(0.2, 9);
    expect(quatToAttitude(turn(level, 0, 0.2, 0, 1)).pitch).toBeCloseTo(0.2, 9);
    expect(quatToAttitude(turn(level, 0, 0, 0.2, 1)).heading).toBeCloseTo(1.2, 9);
  });

  it('writes the same rotation as a matrix', () => {
    const q = attitudeToQuat({ heading: 2, pitch: 0.3, bank: -0.8 });
    const m = new Float64Array(9);
    bodyMatrix(q, m);
    const v = bodyToLocal(q, { x: 1, y: 2, z: 3 });
    expect(m[0]! + 2 * m[1]! + 3 * m[2]!).toBeCloseTo(v.x, 12);
    expect(m[3]! + 2 * m[4]! + 3 * m[5]!).toBeCloseTo(v.y, 12);
    expect(m[6]! + 2 * m[7]! + 3 * m[8]!).toBeCloseTo(v.z, 12);
  });
});

/** Lift slope per degree and span efficiency of a plain wing. */
function wing(ratio: number, taper: number, height = Infinity) {
  const section: SectionData = {
    liftSlope: 2 * Math.PI,
    zeroLift: 0,
    clMax: 5,
    clMin: 5,
    softness: 0.02,
    cd0: 0,
    cdLift: 0,
    cm0: 0,
  };
  const mean = 10 / ratio;
  const root = (2 * mean) / (1 + taper);
  const data: SurfaceData = {
    root: { x: 0, y: 0, z: 0 },
    halfSpan: 5,
    rootChord: root,
    tipChord: root * taper,
    sweepBack: 0,
    dihedral: 0,
    mirrored: true,
    endPlate: 0,
    rootIncidence: 0,
    tipIncidence: 0,
    rootSection: section,
    tipSection: section,
    flaps: [],
    strips: 12,
    flowShare: 1,
  };
  const s = new LiftingSurface(data);
  const alpha = 4 * DEG;
  s.u.fill(50 * Math.cos(alpha));
  s.w.fill(50 * Math.sin(alpha));
  const f = new Sums();
  for (let k = 0; k < 600; k++) {
    f.clear();
    s.step(f, { x: 0, y: 0, z: 0 }, 1.2, STEP, height);
  }
  const q = 0.5 * 1.2 * 2500 * 10 * mean;
  const lift = (f.fx * Math.sin(alpha) - f.fz * Math.cos(alpha)) / q;
  const drag = -(f.fx * Math.cos(alpha) + f.fz * Math.sin(alpha)) / q;
  return {
    slope: lift / alpha,
    efficiency: lift ** 2 / (Math.PI * ratio * drag),
    drag,
    roll: f.mx,
  };
}

describe('lifting surface', () => {
  it('agrees with lifting line theory', () => {
    for (const [ratio, taper] of [
      [6, 1],
      [7.24, 0.7],
      [15, 0.5],
    ] as const) {
      const w = wing(ratio, taper);
      const theory = (2 * Math.PI) / (1 + 2 / ratio);
      expect(w.slope / theory).toBeGreaterThan(0.96);
      expect(w.slope / theory).toBeLessThan(1.02);
      expect(w.efficiency).toBeGreaterThan(0.94);
      expect(w.efficiency).toBeLessThan(1.04);
      expect(Math.abs(w.roll)).toBeLessThan(1e-6);
    }
  });

  it('drags less and lifts more close to the ground', () => {
    const free = wing(7.24, 0.7);
    const low = wing(7.24, 0.7, 1.5);
    expect(low.slope).toBeGreaterThan(free.slope * 1.04);
    expect(low.efficiency).toBeGreaterThan(free.efficiency * 1.3);
  });
});

describe('engine', () => {
  // Pressure height in ft, rpm, intake in inHg, power and fuel flow of the cruise tables.
  const table = [
    [4000, 2400, 23, 74, 9.9],
    [4000, 2100, 18, 47, 6.5],
    [6000, 2300, 21, 65, 8.6],
    [8000, 2600, 20, 68, 9.0],
    [10000, 2700, 20, 72, 9.6],
    [10000, 2300, 18, 56, 7.5],
  ] as const;

  it('gives the power and burns the fuel of the handbook', () => {
    const a = { temperatureK: 0, pressurePa: 0 };
    for (const [ft, rpm, intake, power, gallons] of table) {
      const e = new PistonEngine(cessna177b.engine!);
      standardAir(ft * FT, a);
      let [lo, hi] = [0, 1];
      for (let k = 0; k < 30; k++) {
        const mid = (lo + hi) / 2;
        e.step(mid, true, (rpm * Math.PI) / 30, a.pressurePa, a.temperatureK, 2000);
        if (e.intake < intake) lo = mid;
        else hi = mid;
      }
      expect(Math.abs((e.powerW / e.data.ratedPowerW) * 100 - power)).toBeLessThan(3);
      expect(Math.abs((e.fuelKgS * 3600) / 0.45359 / 6 - gallons)).toBeLessThan(0.6);
    }
  });

  it('holds back the propeller when it is off', () => {
    const e = new PistonEngine(cessna177b.engine!);
    e.step(0, false, 150, 101325, 288, 500);
    expect(e.torque).toBeLessThan(0);
    expect(e.fuelKgS).toBe(0);
  });
});

describe('on the ground', () => {
  it('weighs what it should and stands on all wheels', () => {
    const m = weigh(cessna177b, MIDDLE);
    expect(m.kg).toBeCloseTo(FULL, 6);
    expect(-m.cg.x / 0.0254).toBeCloseTo(111, 6);
    const { model } = parked({ data: cessna177b, load: MIDDLE });
    const loads = model.wheels.map((w) => w.load / (FULL * 9.80665));
    // Lever rule: 12.5 of 76.3 inches in front of the main wheels.
    expect(loads[0]!).toBeCloseTo(12.5 / 76.3, 1);
    expect(loads[0]! + loads[1]! + loads[2]!).toBeCloseTo(1, 1);
    expect(Math.abs(model.euler.pitch)).toBeLessThan(1 * DEG);
    expect(model.struck).toBeNull();
  });

  it('stays where it is parked, also on a slope', () => {
    for (const slope of [0, 0.05]) {
      const start = geoDeg(37.5, -122.2);
      const world = flatWorld({
        groundHeight: (p) => (p.lat - start.lat) * 6.378137e6 * slope,
        groundNormal: (_, n) => {
          const k = 1 / Math.hypot(1, slope);
          Object.assign(n, { x: 0, y: k, z: slope * k });
        },
      });
      const p = parked({ data: cessna177b, load: MIDDLE, world });
      p.pilot.controls.ignition = false;
      run(p, 3, null);
      const { lat, lon } = p.model.position;
      run(p, 15, null);
      const moved = Math.hypot(p.model.position.lat - lat, p.model.position.lon - lon) * 6.37e6;
      expect(moved).toBeLessThan(0.05);
    }
  });

  it('holds still against full power with the brakes on', () => {
    const p = parked({ data: cessna177b, load: MIDDLE });
    p.pilot.controls.throttle = 1;
    run(p, 6, null);
    expect(Math.hypot(p.model.velocity.x, p.model.velocity.z)).toBeLessThan(0.05);
    expect(p.model.struck).toBeNull();
  });

  it('turns toward the pressed pedal', () => {
    const p = parked({ data: cessna177b, load: MIDDLE });
    Object.assign(p.pilot.controls, { brakeLeft: 0, brakeRight: 0, throttle: 0.18, yaw: 1 });
    run(p, 8, null);
    const { heading } = p.model.euler;
    expect(heading).toBeGreaterThan(10 * DEG);
    expect(heading).toBeLessThan(180 * DEG);
    expect(new FlightModel(cessna177b, flatWorld()).struck).toBeNull();
  });
});
