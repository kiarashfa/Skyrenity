import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Checklists } from '../../src/app/checklists.ts';
import { GpsUnit } from '../../src/app/gps-unit.ts';
import { Hands } from '../../src/app/hands.ts';
import { StartUp } from '../../src/app/start-up.ts';
import { AIRCRAFT, FUEL, LOAD } from '../../src/app/starts.ts';
import { Lean } from '../../src/camera/lean.ts';
import {
  CARDINAL_CHECKLISTS,
  type CheckState,
} from '../../src/data/aircraft/cessna-177b-checklists.ts';
import { CARDINAL_SYSTEMS } from '../../src/data/aircraft/cessna-177b-systems.ts';
import { CONTROL_PARTS, Picker } from '../../src/render/cockpit/controls.ts';
import { flatWorld } from '../../src/sim/flight/air.ts';
import { Assist, noWishes } from '../../src/sim/flight/assist.ts';
import { HELP, type HelpLevel } from '../../src/sim/flight/help.ts';
import { FlightModel } from '../../src/sim/flight/model.ts';
import { geoDeg } from '../../src/sim/math/geo.ts';
import { Avionics } from '../../src/sim/nav/avionics.ts';
import { Instruments } from '../../src/sim/systems/instruments.ts';
import { Systems } from '../../src/sim/systems/systems.ts';

/** A dark aircraft on a runway, with everything that the cockpit works on. */
function parked(level: HelpLevel = 'real') {
  const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
  const lowest = Math.max(...AIRCRAFT.wheels.map((w) => w.at.z)) - model.mass.cg.z;
  model.place(geoDeg(37.5, -122.3, lowest - 0.08), { heading: 1, pitch: 0, bank: 0 }, 0);
  const assist = new Assist();
  assist.help = HELP[level];
  const wish = noWishes();
  const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
  systems.coPilot = assist.help.engine;
  model.service.fire = false;
  for (let k = 0; k < 480; k++) model.step(assist.controls, 1 / 240);
  systems.reset(model, true);
  const instruments = new Instruments();
  instruments.update(model, systems, 0);
  const avionics = new Avionics();
  let landing = false;
  const hands = new Hands({
    systems,
    assist,
    wish,
    instruments,
    avionics,
    gps: new GpsUnit(avionics, () => 0, 'yoke'),
    sensed: () => avionics.sensed(model, systems, instruments.readings.altitudeFt),
    landingLight: { read: () => landing, write: (on) => (landing = on) },
    pressure: (pa) => (instruments.settingPa = pa),
  });
  const lists = new Checklists(CARDINAL_CHECKLISTS);
  const startUp = new StartUp();
  const state = (): CheckState => {
    const read = instruments.readings;
    return {
      panel: systems.panel,
      read,
      levers: {
        throttle: wish.throttle,
        propeller: assist.controls.propeller,
        cowlFlaps: assist.controls.cowlFlaps,
        flaps: wish.flaps,
        trim: assist.controls.trim,
      },
      running: systems.running,
      primed: systems.primed >= systems.wants - 0.8,
      onGround: model.wheels.some((w) => w.onGround),
      brake: wish.brake > 0.5,
      settingOff: 0,
      headingOff: ((read.heading - read.compass) * 180) / Math.PI,
      autopilot: avionics.autopilot.on,
      warning: systems.electrical.warns(systems.panel) > 0.2,
    };
  };
  const byHand = !assist.help.engine;
  const wait = (seconds: number) => {
    for (let t = 0; t < seconds; t += 1 / 60) {
      wish.brake = systems.panel.parkingBrake ? 1 : 0;
      for (let k = 0; k < 4; k++) {
        assist.update(model, wish, 1 / 240);
        model.step(assist.controls, 1 / 240);
      }
      hands.update(1 / 60);
      startUp.step(
        hands,
        {
          running: systems.running,
          strokes: systems.wants - 0.8 - systems.primed,
          oilPsi: systems.engine.oilPsi,
          dark: false,
        },
        1 / 60,
      );
      systems.step(model, 1 / 60);
      instruments.update(model, systems, 1 / 60);
      lists.update(state(), byHand, 1 / 60);
    }
  };
  const rpm = () => instruments.readings.rpm;
  const set = (part: keyof Hands['controls'], v: number) => hands.controls[part].write(v);
  return { model, systems, hands, wish, lists, startUp, state, wait, rpm, set, byHand };
}

describe('a dark aircraft', () => {
  it('stands still and shows nothing', () => {
    const a = parked();
    a.wait(2);
    expect(a.rpm()).toBeLessThan(1);
    expect(a.systems.electrical.volts).toBe(0);
    expect(a.state().read.fuelLeft).toBeLessThan(0.02);
  });

  it.each(['relaxed', 'assisted', 'real'] as const)('starts by one key, %s', (level) => {
    const a = parked(level);
    a.startUp.begin();
    a.wait(30);
    expect(a.startUp.busy).toBe(false);
    expect(a.systems.running).toBe(true);
    expect(a.rpm()).toBeGreaterThan(550);
    expect(a.rpm()).toBeLessThan(1500);
    expect(a.systems.engine.oilPsi).toBeGreaterThan(25);
    expect(a.systems.panel.starter).toBe(false);
    expect(a.systems.electrical.volts).toBeGreaterThan(13);
  });

  it('starts by hand when one follows the lists, and they tick by themselves', () => {
    const a = parked();
    const open = () => a.lists.update(a.state(), a.byHand, 0).lines.filter((l) => !l.done).length;
    expect(a.lists.index).toBe(0);
    a.set('fuelSelector', 1);
    a.set('cowlLever', 1);
    a.wait(6);
    // The first list is complete and gives way to the second.
    expect(a.lists.index).toBe(1);
    a.set('mixtureLever', 1);
    a.set('battery', 1);
    a.set('alternator', 1);
    for (let k = 0; k < 3; k++) {
      a.hands.click('primer');
      a.wait(1);
    }
    a.set('throttle', 0.14);
    a.wait(0.5);
    expect(open()).toBe(2);
    a.set('ignition', 4);
    a.wait(2.6);
    a.set('ignition', 3);
    a.wait(6);
    expect(a.systems.running).toBe(true);
    expect(a.lists.index).toBe(2);
  });
});

describe('starting', () => {
  const ready = () => {
    const a = parked();
    for (const [part, v] of [
      ['mixtureLever', 1],
      ['battery', 1],
      ['alternator', 1],
      ['throttle', 0.14],
      ['ignition', 3],
    ] as const) {
      a.set(part, v);
    }
    return a;
  };
  const crank = (a: ReturnType<typeof parked>, seconds: number) => {
    a.set('ignition', 4);
    a.wait(seconds);
    a.set('ignition', 3);
  };

  it('does not work without priming a cold engine, but the propeller turns', () => {
    const a = ready();
    a.set('ignition', 4);
    a.wait(4);
    expect(a.systems.running).toBe(false);
    expect(a.rpm()).toBeGreaterThan(80);
    expect(a.rpm()).toBeLessThan(250);
    // The starter pulls the voltage down.
    expect(a.systems.electrical.volts).toBeLessThan(11);
    a.set('ignition', 3);
    a.wait(8);
    expect(a.rpm()).toBeLessThan(5);
  });

  it('a flooded engine has to be blown free first', () => {
    const a = ready();
    a.systems.primed = 11;
    crank(a, 4);
    expect(a.systems.running).toBe(false);
    a.set('mixtureLever', 0);
    a.set('throttle', 1);
    crank(a, 6);
    a.set('mixtureLever', 1);
    a.set('throttle', 0.14);
    crank(a, 3);
    expect(a.systems.running).toBe(true);
  });

  it('nothing turns without the battery', () => {
    const a = ready();
    a.set('battery', 0);
    crank(a, 2);
    expect(a.rpm()).toBeLessThan(5);
  });

  it('the mixture stops the engine, and the propeller comes to rest', () => {
    const a = ready();
    a.systems.primed = 3;
    crank(a, 3);
    a.wait(3);
    expect(a.systems.running).toBe(true);
    a.set('mixtureLever', 0);
    a.wait(12);
    expect(a.systems.running).toBe(false);
    expect(a.rpm()).toBeLessThan(5);
  });
});

describe('hands', () => {
  it('leave to the co-pilot what is his, and say so', () => {
    const a = parked('assisted');
    expect(a.hands.click('propeller')).toBe(Hands.TAKEN);
    expect(a.hands.roll('trimWheel', 1)).toBe(Hands.TAKEN);
    const b = parked('real');
    expect(b.hands.click('cowlLever')).toBeNull();
    expect(b.wish.cowlFlaps).toBe(1);
  });

  it('every control has a name and says how it stands', () => {
    const { hands } = parked();
    for (const part of CONTROL_PARTS) {
      const { name, state } = hands.says(part);
      expect(name.length, part).toBeGreaterThan(2);
      expect(state.length, part).toBeGreaterThan(0);
    }
  });

  it('turn the altimeter by hundredths and pull the throttle the right way', () => {
    const a = parked();
    const before = a.hands.says('altimeterKnob').state;
    a.hands.roll('altimeterKnob', 3);
    const after = a.hands.says('altimeterKnob').state;
    expect(parseFloat(after) - parseFloat(before)).toBeCloseTo(0.03, 3);
    a.hands.drag('throttle', 0, 0.1);
    expect(a.wish.throttle).toBeGreaterThan(0.2);
    a.hands.click('flapLever');
    expect(a.hands.says('flapLever').state).toBe('10°');
  });
});

describe('finding a control', () => {
  // Two switches side by side, one part behind the panel, and a yoke in front of the left one.
  const names = ['cabin', 'battery', 'alternator', 'yokeLeft'];
  const middles = { battery: [0, 0, 1.94], alternator: [0.02, 0, 1.94], yokeLeft: [0, 0, 2.1] };
  const points: number[] = [];
  const info: number[] = [];
  for (const [name, [x, y, z]] of Object.entries(middles) as [string, number[]][]) {
    for (const [dx, dy, dz] of [
      [-0.006, -0.01, -0.005],
      [0.006, 0.01, 0.005],
    ] as const) {
      points.push(x! + dx, y! + dy, z! + dz);
      info.push(names.indexOf(name), 1, 0, 0);
    }
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.BufferAttribute(new Float32Array(points), 3));
  shape.setAttribute('aInfo', new THREE.BufferAttribute(new Uint8Array(info), 4));
  const places = { gauges: { rpm: [0.2, 0, 0.03] as [number, number, number] }, boxes: {} };
  const hinge = { at: new THREE.Vector3(), axis: new THREE.Vector3(1, 0, 0) };
  const picker = new Picker(shape, names, { battery: hinge, alternator: hinge }, places);
  const parts = names.map(() => new THREE.Matrix4());
  const eye = new THREE.Vector3(0, 0.1, 2.6);
  const at = (x: number, y: number, z = 1.94, yokes = true) =>
    picker.find(eye, new THREE.Vector3(x, y, z).sub(eye).normalize(), parts, yokes);

  it('takes the right one of two, even through the yoke', () => {
    expect(at(0, 0)).toEqual({ kind: 'control', part: 'battery' });
    expect(at(0.02, 0)).toEqual({ kind: 'control', part: 'alternator' });
  });

  it('finds the yoke, a gauge, and nothing', () => {
    expect(at(0, 0.008, 2.1)?.kind).toBe('yoke');
    expect(at(0.2, 0.01, 1.925)).toMatchObject({ kind: 'gauge', name: 'rpm' });
    expect(at(-0.4, 0.1)).toBeNull();
  });
});

describe('leaning in', () => {
  it('goes to the instrument and comes back exactly', () => {
    const lean = new Lean();
    const [seat, look] = [
      { x: 1, y: 0, z: -1 },
      { x: 0.2, y: 0.1 },
    ];
    lean.toward('rpm', { x: 0.65, y: 0.17, z: 0.5 }, 0.0335, 1, 0.24);
    for (let t = 0; t < 1; t += 0.05) lean.step(0.05);
    const close = lean.apply(seat, look).seat;
    expect(close.x - seat.x).toBeLessThan(0.65);
    expect(close.x - seat.x).toBeGreaterThan(0.4);
    lean.back();
    for (let t = 0; t < 1; t += 0.05) lean.step(0.05);
    expect(lean.apply(seat, look)).toEqual({ seat, look });
  });
});
