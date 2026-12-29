import { describe, expect, it } from 'vitest';
import { Checklists } from '../../src/app/checklists.ts';
import { AIRCRAFT, FUEL, LOAD } from '../../src/app/starts.ts';
import { Trouble } from '../../src/app/trouble.ts';
import { CARDINAL_CHECKLISTS } from '../../src/data/aircraft/cessna-177b-checklists.ts';
import { FAILURE_GROUPS } from '../../src/data/aircraft/cessna-177b-failures.ts';
import { CARDINAL_SYSTEMS } from '../../src/data/aircraft/cessna-177b-systems.ts';
import { flatWorld } from '../../src/sim/flight/air.ts';
import { neutralControls } from '../../src/sim/flight/aircraft.ts';
import { FlightModel } from '../../src/sim/flight/model.ts';
import { DEG, geoDeg } from '../../src/sim/math/geo.ts';
import { Avionics } from '../../src/sim/nav/avionics.ts';
import { CIRCUITS } from '../../src/sim/systems/data.ts';
import { FAILURES, type FailureName, Failures } from '../../src/sim/systems/failures.ts';
import { Instruments } from '../../src/sim/systems/instruments.ts';
import { Systems } from '../../src/sim/systems/systems.ts';

/** An aircraft held in cruise with everything on board at work. */
function aloft() {
  const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
  const height = 1000;
  model.place(geoDeg(37.5, -122.3, height), { heading: 1, pitch: 0.03, bank: 0 }, 58, 0, 2400);
  const controls = { ...neutralControls(), throttle: 0.7, propeller: 0.7 };
  model.settle(controls, 1);
  model.controls = controls;
  const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
  systems.coPilot = false;
  systems.reset(model);
  const instruments = new Instruments();
  instruments.update(model, systems, 0);
  const avionics = new Avionics();
  avionics.step(model, systems, 0);
  const wait = (seconds: number, dt = 0.05) => {
    for (let t = 0; t < seconds; t += dt) {
      model.settle(controls, 1 / 240);
      systems.step(model, dt);
      avionics.step(model, systems, dt);
      instruments.update(model, systems, dt);
    }
  };
  const { failures, electrical, panel } = systems;
  const read = instruments.readings;
  const fail = (name: FailureName) => failures.set(name, true);
  return { model, systems, avionics, controls, wait, read, failures, electrical, panel, fail };
}

describe('chance', () => {
  const chance = (random: () => number) => {
    const f = new Failures(CARDINAL_SYSTEMS.failures);
    f.random = random;
    return f;
  };
  /** Numbers that look random and are the same every time. */
  const dice = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  it('breaks nothing while it is off', () => {
    const f = chance(() => 0);
    for (let k = 0; k < 1000; k++) f.step(1, 1);
    expect(f.count).toBe(0);
  });

  it('comes as often as asked, reaches everything, and never more than two at a time', () => {
    const f = chance(dice(7));
    f.every = 600;
    const seen = new Set<FailureName>();
    let count = 0;
    const seconds = 600 * 1500;
    for (let t = 0; t < seconds; t++) {
      f.step(1, 1);
      if (!f.count) continue;
      count++;
      seen.add(f.active[0]!);
      f.repair();
    }
    expect(seconds / count / 600).toBeGreaterThan(0.9);
    expect(seconds / count / 600).toBeLessThan(1.1);
    expect(seen.size).toBe(FAILURES.length);
    for (let t = 0; t < 60_000; t++) f.step(1, 1);
    expect(f.count).toBe(2);
  });

  it('an engine that is too hot fails sooner', () => {
    const until = (strain: number) => {
      const f = chance(dice(3));
      f.every = 600;
      let engine = 0;
      for (let t = 0; t < 400_000; t++) {
        f.step(strain, 1);
        if (f.has('engine') || f.has('oilLeak')) engine++;
        f.repair();
      }
      return engine;
    };
    expect(until(40)).toBeGreaterThan(15 * until(1));
  });
});

describe('circuit breakers', () => {
  it('stay in while everything is on', () => {
    const a = aloft();
    Object.assign(a.panel, {
      taxiLight: true,
      landingLight: true,
      pitotHeat: true,
      fuelPump: true,
    });
    a.avionics.autopilot.on = true;
    for (let k = 0; k < 8; k++) {
      a.controls.flaps = k % 2;
      a.wait(20);
    }
    expect(CIRCUITS.filter((c) => !a.electrical.breakers[c])).toEqual([]);
    expect(a.electrical.volts).toBeCloseTo(14, 0);
  });

  it('feed what is written on them', () => {
    const a = aloft();
    const { breakers } = a.electrical;
    const tune = a.read;
    a.wait(2);
    expect(tune.oilPsi).toBeGreaterThan(55);
    breakers.instruments = false;
    a.wait(8);
    expect(tune.oilPsi).toBeLessThan(2);
    expect(tune.fuelRight).toBeLessThan(0.1);
    breakers.radio5 = false;
    a.wait(0.2);
    expect(a.avionics.gpsOn).toBe(false);
    breakers.flaps = false;
    a.wait(0.2);
    expect(a.model.service.flapPower).toBe(0);
    expect(a.electrical.amps).toBeGreaterThanOrEqual(0);
    breakers.field = false;
    a.wait(3);
    expect(a.electrical.amps).toBeLessThan(-5);
  });

  it('the key gets no current without the one of the fuel pump', () => {
    const a = aloft();
    a.panel.starter = true;
    a.wait(0.2);
    expect(a.model.service.starter).toBeGreaterThan(0.4);
    a.electrical.breakers.fuelPump = false;
    a.wait(0.2);
    expect(a.model.service.starter).toBe(0);
  });

  it('pop out in a short circuit, again when pushed in, and stay in once it is repaired', () => {
    const a = aloft();
    a.fail('radio1Short');
    a.wait(1.5);
    expect(a.electrical.breakers.radio1).toBe(false);
    expect(a.electrical.breakers.radio2).toBe(true);
    a.electrical.breakers.radio1 = true;
    a.wait(1.5);
    expect(a.electrical.breakers.radio1).toBe(false);
    a.systems.mend(a.model, 'radio1Short');
    a.wait(5);
    expect(a.electrical.breakers.radio1).toBe(true);
    // A short in something that is switched off does nothing yet.
    a.fail('pitotShort');
    a.wait(5);
    expect(a.electrical.breakers.pitotHeat).toBe(true);
    a.panel.pitotHeat = true;
    a.wait(1.5);
    expect(a.electrical.breakers.pitotHeat).toBe(false);
  });
});

describe('engine and fuel', () => {
  it('a stopped engine stays off until it is repaired', () => {
    const a = aloft();
    a.fail('engine');
    a.wait(3);
    expect(a.systems.running).toBe(false);
    a.systems.mend(a.model, 'engine');
    a.wait(1);
    expect(a.systems.running).toBe(true);
  });

  it('a bad magneto shakes the engine until the key stands on the good one', () => {
    const a = aloft();
    const { service } = a.model;
    const before = service.work;
    a.fail('magnetoLeft');
    a.wait(1);
    expect(a.systems.rough).toBeGreaterThan(0.5);
    expect(service.work / before).toBeLessThan(0.9);
    a.panel.magnetos = 'right';
    a.wait(1);
    expect(a.systems.rough).toBe(0);
    expect(service.work / before).toBeCloseTo(0.95, 2);
    a.panel.magnetos = 'left';
    a.wait(1);
    expect(a.systems.running).toBe(false);
  });

  it('without its pump the engine starves, and the electric pump saves it', () => {
    const a = aloft();
    a.fail('fuelPump');
    a.wait(5);
    expect(a.read.fuelPsi).toBeLessThan(1);
    expect(a.systems.running).toBe(true);
    a.wait(90);
    expect(a.systems.running).toBe(false);
    a.panel.fuelPump = true;
    a.wait(5);
    expect(a.systems.running).toBe(true);
    expect(a.read.fuelPsi).toBeGreaterThan(4);
  });

  it('without oil it gets hot and sticks after some minutes, a bad gauge only looks like it', () => {
    const a = aloft();
    a.wait(300, 0.2);
    const warm = a.read.oilF;
    a.fail('oilGauge');
    a.wait(60);
    expect(a.read.oilPsi).toBeLessThan(15);
    expect(Math.abs(a.read.oilF - warm)).toBeLessThan(8);
    a.wait(400, 0.2);
    expect(a.systems.running).toBe(true);
    a.systems.mend(a.model);
    a.fail('oilLeak');
    let t = 0;
    while (a.systems.running && t < 900) {
      a.wait(5);
      t += 5;
    }
    expect(t).toBeGreaterThan(150);
    expect(t).toBeLessThan(500);
    expect(a.read.oilF).toBeGreaterThan(warm + 15);
    expect(a.model.service.stuck).toBe(true);
    a.systems.mend(a.model);
    a.wait(1);
    expect(a.systems.running).toBe(true);
    expect(a.model.service.stuck).toBe(false);
  });

  it('a stuck engine holds the propeller still', () => {
    const a = aloft();
    a.model.service.fire = false;
    a.model.service.stuck = true;
    for (let k = 0; k < 240 * 6; k++) a.model.step(a.controls, 1 / 240);
    expect(a.model.propeller!.speed).toBeLessThan(3);
  });

  it('a leak empties the left tank only', () => {
    const a = aloft();
    a.fail('fuelLeak');
    a.wait(300, 0.2);
    expect(a.systems.fuel.rightKg - a.systems.fuel.leftKg).toBeGreaterThan(7);
    expect(a.model.mass.cg.y).toBeGreaterThan(0.005);
  });
});

describe('electricity', () => {
  it('without the alternator the battery feeds everything for a while', () => {
    const a = aloft();
    a.fail('alternator');
    a.wait(5);
    expect(a.read.amps).toBeLessThan(-10);
    expect(a.electrical.warns(a.panel)).toBe(0);
    expect(a.electrical.power).toBeGreaterThan(0.9);
    a.wait(7200, 1);
    expect(a.electrical.power).toBeLessThan(0.2);
    expect(a.systems.running).toBe(true);
  });

  it.each([
    ['voltage', false],
    ['regulator', true],
  ] as const)('high voltage lights the lamp; the master switch cures %s', (name, again) => {
    const a = aloft();
    a.fail(name);
    a.wait(6);
    expect(a.electrical.tripped).toBe(true);
    expect(a.electrical.warns(a.panel)).toBeGreaterThan(0.8);
    a.panel.battery = a.panel.alternator = false;
    a.wait(1);
    a.panel.battery = a.panel.alternator = true;
    a.wait(8);
    expect(a.electrical.tripped).toBe(again);
    expect(a.electrical.warns(a.panel) > 0.5).toBe(again);
  });
});

describe('instruments', () => {
  it('horizon and heading lean over without suction, and stand up after the repair', () => {
    const a = aloft();
    a.fail('vacuum');
    a.wait(10);
    expect(a.read.suctionInHg).toBeLessThan(0.3);
    expect(Math.abs(a.read.bank)).toBeLessThan(3 * DEG);
    a.wait(420, 0.1);
    expect(Math.abs(a.read.bank)).toBeGreaterThan(8 * DEG);
    a.systems.mend(a.model, 'vacuum');
    a.wait(3);
    expect(Math.abs(a.read.bank)).toBeLessThan(1 * DEG);
  });

  it('a closed pitot tube turns the airspeed indicator into an altimeter', () => {
    const a = aloft();
    const before = a.read.airspeedKt;
    a.fail('pitot');
    a.model.position.height += 300;
    a.wait(5);
    expect(a.read.airspeedKt).toBeGreaterThan(before + 25);
    a.model.position.height -= 450;
    a.wait(5);
    expect(a.read.airspeedKt).toBeLessThan(before - 15);
  });

  it('closed static ports hold the altimeter until the other source is open', () => {
    const a = aloft();
    const before = a.read.altitudeFt;
    a.fail('static');
    a.model.position.height += 300;
    a.wait(5);
    expect(a.read.altitudeFt).toBeCloseTo(before, 0);
    a.panel.alternateStatic = true;
    a.wait(5);
    expect(a.read.altitudeFt - before).toBeGreaterThan(900);
  });

  it('a deaf GPS looks for satellites without end, and is quick after the repair', () => {
    const a = aloft();
    a.fail('gps');
    a.wait(60);
    expect(a.avionics.gps.found).toBe(false);
    expect(a.avionics.gps.satellites).toBe(2);
    a.systems.mend(a.model, 'gps');
    a.wait(5);
    expect(a.avionics.gps.found).toBe(true);
  });
});

describe('wheels', () => {
  it('a flat tire pulls to its side, and the brake of the other wheel holds against it', () => {
    const roll = (flat: boolean, brakeRight = 0) => {
      const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
      const lowest = Math.max(...AIRCRAFT.wheels.map((w) => w.at.z)) - model.mass.cg.z;
      model.place(geoDeg(37.5, -122.3, lowest - 0.08), { heading: 1, pitch: 0, bank: 0 }, 20);
      model.service.fire = false;
      for (const w of model.wheels) w.flat = flat && w.data.brake === 'left';
      const controls = { ...neutralControls(), brakeRight };
      for (let k = 0; k < 240 * 3; k++) model.step(controls, 1 / 240);
      return (model.euler.heading - 1) / DEG;
    };
    const straight = roll(false);
    expect(Math.abs(straight)).toBeLessThan(4);
    expect(roll(true)).toBeLessThan(straight - 6);
    expect(roll(true, 0.25)).toBeGreaterThan(roll(true) + 3);
  });
});

describe('the player', () => {
  it('finds every failure once in the list, and hears of each one when it shows', () => {
    const listed = FAILURE_GROUPS.flatMap((g) => g.items);
    expect(listed.toSorted()).toEqual([...FAILURES].toSorted());
    for (const name of FAILURES) {
      const a = aloft();
      a.systems.coPilot = true;
      const trouble = new Trouble(a.systems);
      if (name === 'pitotShort') a.panel.pitotHeat = true;
      const said: string[] = [];
      a.fail(name);
      for (let t = 0; t < 400; t += 0.2) {
        if (name === 'flapShort') a.controls.flaps = 1;
        if (name === 'pitotShort') a.systems.mine.add('pitotHeat');
        a.wait(0.2, 0.1);
        const { satellites } = a.avionics.gps;
        const words = trouble.update({ satellites, rolls: name === 'tire' }, 0.2);
        if (words) said.push(words);
      }
      expect(said, name).toHaveLength(1);
      expect(said[0], name).toMatch(/^Co-pilot: .+\.$/);
    }
  });

  it('is not told what came by chance unless he asks', () => {
    const a = aloft();
    const trouble = new Trouble(a.systems);
    const marked = () =>
      trouble
        .view()
        .groups.flatMap((g) => g.items)
        .filter((i) => i.on)
        .map((i) => i.id);
    a.fail('vacuum');
    trouble.choose('often');
    expect(a.failures.every).toBe(480);
    a.failures.set('gps', true);
    a.failures.byChance.add('gps');
    expect(trouble.view().secret).toBe(true);
    expect(marked()).toEqual(['vacuum']);
    trouble.shown = true;
    expect(marked()).toEqual(['vacuum', 'gps']);
    trouble.choose('off');
    expect(a.failures.every).toBeNull();
  });

  it('a new flight begins with a whole aircraft', () => {
    const a = aloft();
    for (const name of FAILURES) a.fail(name);
    a.wait(5);
    a.systems.reset(a.model);
    a.wait(2);
    expect(a.failures.count).toBe(0);
    expect(a.systems.running).toBe(true);
    expect(CIRCUITS.every((c) => a.electrical.breakers[c])).toBe(true);
    expect(a.model.wheels.some((w) => w.flat)).toBe(false);
  });

  it('emergency lists stand apart from the normal ones', () => {
    const lists = new Checklists(CARDINAL_CHECKLISTS);
    lists.go(5);
    lists.switch(true);
    const name = () => CARDINAL_CHECKLISTS[lists.index]!.name;
    expect(name()).toBe('Engine stops in flight');
    lists.turn(-1);
    expect(name()).toBe('Engine stops in flight');
    lists.turn(1);
    expect(name()).toBe('Landing without power');
    lists.switch(false);
    expect(name()).toBe('Cruise');
    for (let k = 0; k < 20; k++) lists.turn(1);
    expect(name()).toBe('Securing the aircraft');
  });
});
