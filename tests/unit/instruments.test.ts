import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AIRCRAFT, FUEL, LOAD } from '../../src/app/starts.ts';
import { CARDINAL_SYSTEMS } from '../../src/data/aircraft/cessna-177b-systems.ts';
import { CARDINAL_PANEL } from '../../src/data/aircraft/cessna-177b-panel.ts';
import { placeParts, restingCockpit } from '../../src/render/cockpit/cockpit.ts';
import { type Dial, pointerAngle } from '../../src/render/cockpit/dials.ts';
import { flatWorld } from '../../src/sim/flight/air.ts';
import { neutralControls } from '../../src/sim/flight/aircraft.ts';
import { FlightModel } from '../../src/sim/flight/model.ts';
import { DEG, geoDeg } from '../../src/sim/math/geo.ts';
import { Instruments, pressureAltitudeFt } from '../../src/sim/systems/instruments.ts';
import { Systems } from '../../src/sim/systems/systems.ts';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe('what the instruments read', () => {
  const flying = () => {
    const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
    model.place(geoDeg(37.5, -122.3, 914.4), { heading: 1, pitch: 0.05, bank: 0.2 }, 55, 0, 2400);
    const controls = { ...neutralControls(), throttle: 0.6 };
    for (let k = 0; k < 24; k++) model.step(controls, 1 / 240);
    const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
    systems.reset(model);
    return { model, controls, systems };
  };

  it('height follows from the pressure of the standard atmosphere', () => {
    expect(pressureAltitudeFt(101_325)).toBeCloseTo(0, 5);
    expect(pressureAltitudeFt(69_682)).toBeGreaterThan(9_990);
    expect(pressureAltitudeFt(69_682)).toBeLessThan(10_010);
  });

  it('agrees with the flight', () => {
    const { model, systems } = flying();
    const instruments = new Instruments();
    instruments.update(model, systems, 0);
    const r = instruments.readings;
    expect(r.altitudeFt).toBeCloseTo(3000, -1.5);
    expect(r.airspeedKt).toBeGreaterThan(95);
    expect(r.airspeedKt).toBeLessThan(115);
    expect(r.rpm).toBeCloseTo((model.propeller!.speed * 30) / Math.PI, 5);
    expect(r.bank).toBeCloseTo(model.euler.bank, 9);
  });

  it('the engine gauges stand in the green in cruise', () => {
    const { model, systems } = flying();
    const instruments = new Instruments();
    instruments.update(model, systems, 0);
    const r = instruments.readings;
    expect(r.suctionInHg).toBeGreaterThan(4.6);
    expect(r.suctionInHg).toBeLessThan(5.4);
    expect(r.oilPsi).toBeGreaterThan(60);
    expect(r.oilPsi).toBeLessThan(90);
    expect(r.headF).toBeGreaterThan(200);
    expect(r.headF).toBeLessThan(500);
  });

  it('the climb pointer lags behind and then settles', () => {
    const { model, controls, systems } = flying();
    const instruments = new Instruments();
    instruments.update(model, systems, 0);
    const start = instruments.readings.climbFpm;
    model.velocity.y += 5;
    instruments.update(model, systems, 1 / 60);
    // Five meters a second more are 984 feet a minute; hardly any of it shows at first.
    expect(Math.abs(instruments.readings.climbFpm - start)).toBeLessThan(120);
    for (let k = 0; k < 600; k++) {
      for (let n = 0; n < 4; n++) model.step(controls, 1 / 240);
      model.velocity.y = 5;
      systems.step(model, 1 / 60);
      instruments.update(model, systems, 1 / 60);
    }
    expect(instruments.readings.climbFpm).toBeGreaterThan(850);
    expect(instruments.readings.climbFpm).toBeLessThan(1100);
  });

  it('the ball falls to the side of the lower wing without rudder force', () => {
    const { model, systems } = flying();
    const instruments = new Instruments();
    // The air pushes the aircraft to the left: the ball stays behind, on the right.
    model.sums.clear();
    model.sums.force(0, 0, 0, 0, -1000, -10_000);
    instruments.update(model, systems, 0);
    expect(instruments.readings.slip).toBeCloseTo(0.1, 2);
  });
});

describe('scales', () => {
  const round: [string, Dial][] = Object.entries(CARDINAL_PANEL);

  it.each(round)('%s runs in one direction, without overlap', (_, dial) => {
    const { scale } = dial;
    for (let k = 1; k < scale.length; k++) {
      expect(scale[k]![0]).toBeGreaterThan(scale[k - 1]![0]);
      expect(scale[k]![1]).toBeGreaterThan(scale[k - 1]![1]);
    }
    expect(scale.at(-1)![1] - scale[0]![1]).toBeLessThan(360);
  });

  it('shows the speed limits of the handbook', () => {
    const { arcs, limits } = CARDINAL_PANEL.airspeed;
    expect(arcs.map((a) => [a.from, a.to])).toEqual([
      [45, 90],
      [54, 138],
      [138, 167],
    ]);
    expect(limits).toEqual([167]);
  });

  it('a pointer stops at the ends', () => {
    const { scale } = CARDINAL_PANEL.manifold;
    expect(pointerAngle(scale, 0)).toBeCloseTo(-140 * DEG, 6);
    expect(pointerAngle(scale, 99)).toBeCloseTo(140 * DEG, 6);
    expect(pointerAngle(scale, 22.5)).toBeCloseTo(0, 6);
  });
});

describe('moving parts of the panel', () => {
  const names = [
    'yokeLeft',
    'airspeed',
    'altitude100',
    'altitude1000',
    'headingCard',
    'horizonBall',
    'horizonRing',
    'turn',
    'slip',
    'throttle',
    'flapNeedle',
    'compass',
  ];
  const out = v(0, 0, 1);
  const pivots = Object.fromEntries(names.map((n) => [n, { at: v(1, 2, 3), axis: out }]));
  const place = (part: string, change: Partial<ReturnType<typeof restingCockpit>>) => {
    const parts = names.map(() => new THREE.Matrix4());
    placeParts({ parts: names, pivots }, CARDINAL_PANEL, { ...restingCockpit(), ...change }, parts);
    return (x: number, y: number, z = 0) =>
      v(1 + x, 2 + y, 3 + z)
        .applyMatrix4(parts[names.indexOf(part)]!)
        .sub(v(1, 2, 3));
  };

  it('pointers turn clockwise', () => {
    // 80 knots lie at 124 degrees: right and below.
    const tip = place('airspeed', { airspeedKt: 80 })(0, 1);
    expect(tip.x).toBeCloseTo(Math.sin(124 * DEG), 5);
    expect(tip.y).toBeCloseTo(Math.cos(124 * DEG), 5);
    expect(place('altitude100', { altitudeFt: 3250 })(0, 1).x).toBeCloseTo(1, 5);
    expect(place('altitude1000', { altitudeFt: 2500 })(0, 1).x).toBeCloseTo(1, 5);
  });

  it('the heading card brings the heading to the top', () => {
    // East is drawn on the right of the card.
    const east = place('headingCard', { heading: 90 * DEG })(1, 0);
    expect(east.x).toBeCloseTo(0, 5);
    expect(east.y).toBeCloseTo(1, 5);
  });

  it('the horizon sinks when the nose rises and leans against the bank', () => {
    expect(place('horizonBall', { pitch: 0.1 })(0, 0, 1).y).toBeLessThan(-0.09);
    // Banked to the right, the right end of the horizon goes up.
    expect(place('horizonBall', { bank: 0.3 })(1, 0).y).toBeGreaterThan(0.2);
    expect(place('horizonRing', { bank: 0.3 })(1, 0).y).toBeGreaterThan(0.2);
  });

  it('turn and slip go to the right side', () => {
    expect(place('turn', { turn: 3 * DEG })(1, 0).y).toBeCloseTo(-Math.sin(20 * DEG), 3);
    expect(place('slip', { slip: 0.1 })(0, -1).x).toBeCloseTo(Math.sin(0.1), 5);
  });

  it('levers slide out with less, and the flap pointer goes down', () => {
    expect(place('throttle', { throttle: 1 })(0, 0).length()).toBeCloseTo(0, 6);
    expect(place('throttle', { throttle: 0 })(0, 0).z).toBeCloseTo(0.068, 5);
    // Its axis points up in the real panel; here it is the common test axis.
    expect(place('flapNeedle', { flaps: 1 })(0, 0).z).toBeLessThan(-0.05);
  });

  it('the yoke turns with the bank and comes toward the pilot', () => {
    const horn = place('yokeLeft', { yoke: { roll: 1, pitch: 1 } })(1, 0);
    expect(horn.y).toBeLessThan(-0.9);
    expect(horn.z).toBeCloseTo(0.085, 5);
  });
});
