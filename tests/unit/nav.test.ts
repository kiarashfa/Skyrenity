import { describe, expect, it } from 'vitest';
import list from '../../src/data/stations/bay.json';
import { AIRCRAFT, FUEL, LOAD } from '../../src/app/starts.ts';
import { CARDINAL_SYSTEMS } from '../../src/data/aircraft/cessna-177b-systems.ts';
import { flatWorld } from '../../src/sim/flight/air.ts';
import { Assist, noWishes } from '../../src/sim/flight/assist.ts';
import { HELP } from '../../src/sim/flight/help.ts';
import { FlightModel } from '../../src/sim/flight/model.ts';
import { DEG, type Geo, geoDeg, LocalFrame } from '../../src/sim/math/geo.ts';
import { Autopilot, type Sensed } from '../../src/sim/nav/autopilot.ts';
import { Avionics } from '../../src/sim/nav/avionics.ts';
import { magneticField } from '../../src/sim/nav/magnetic.ts';
import { glideNeedle, Receiver } from '../../src/sim/nav/receiver.ts';
import { CourseIndicator } from '../../src/sim/nav/indicator.ts';
import type { StationList } from '../../src/sim/nav/stations.ts';
import { geoOf, NM, shadow } from '../../src/sim/nav/waves.ts';
import { Systems } from '../../src/sim/systems/systems.ts';

const stations: StationList = list;
const sea = () => 0;
/** A place seen from a station: true direction in degrees, distance in nautical miles, height in feet. */
function from(at: readonly number[], bearing: number, nm: number, feet: number): Geo {
  const a = bearing * DEG;
  const frame = new LocalFrame({ ...geoOf(at), height: 0 });
  const p = frame.toGeo({ x: Math.sin(a) * nm * NM, y: 0, z: -Math.cos(a) * nm * NM });
  return { ...p, height: feet * 0.3048 };
}
const sfo = stations.vors.find((v) => v.id === 'SFO')!;
const ils28R = stations.ils.find((i) => i.airport === 'KSFO' && i.runway === '28R')!;

function hear(khz: number, p: Geo, ground: (p: Geo) => number = sea, course = 0) {
  const r = new Receiver(khz, stations);
  const g = new CourseIndicator();
  g.course = course * DEG;
  r.update(p, ground, 1, 0);
  g.update(r.signal, 0);
  return { ...r.signal, ...g };
}

describe('magnetic north', () => {
  // Test values that NOAA publishes with the model: year, height km, place, declination, dip.
  it.each(
    [
      [2025, 28, 89, -121, -99.77, 88.47],
      [2025, 43, 93 - 28, 0, 0, 0],
      [2025, 33, 0, 0, 0, 0],
      [2025, 51, -33, 109, -5.49, -67.5],
      [2025, 39, -59, -8, -15.75, -58.55],
      [2025, 66, 14, 143, -0.19, 12.82],
      [2025.5, 6, -36, -137, 20.28, -52.11],
      [2025.5, 63, 26, 81, 0.51, 41.07],
    ].filter((v) => v[4] !== 0),
  )('%f at %f km, %f, %f', (year, km, lat, lon, declination, dip) => {
    const f = magneticField(geoDeg(lat!, lon!, km! * 1000), year!);
    expect(f.declination / DEG).toBeCloseTo(declination!, 1);
    expect(f.dip / DEG).toBeCloseTo(dip!, 1);
  });

  it('compass and gyro of a flight count from it', () => {
    const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
    model.place(geoDeg(37.62, -122.38, 900), { heading: 2, pitch: 0, bank: 0 }, 55, 0, 2300);
    const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
    systems.reset(model);
    expect(systems.gyros.field.declination / DEG).toBeCloseTo(12.8, 0);
    expect(systems.gyros.compass).toBeCloseTo(2 - systems.gyros.field.declination, 6);
    expect(2 + systems.gyros.error.heading).toBeCloseTo(systems.gyros.compass, 6);
  });
});

describe('VOR', () => {
  it('knows its radial as the station counts it, and the way to it or from it', () => {
    // True south of the station, which itself counts 17 degrees to the right.
    const s = hear(sfo.khz, from(sfo.at, 180 + 17, 12, 3000), sea, 0);
    expect(Math.abs(s.radial) / DEG).toBeCloseTo(180, 0);
    expect(s.to).toBe(1);
    expect(Math.abs(s.needle)).toBeLessThan(0.05);
    expect(hear(sfo.khz, from(sfo.at, 17, 12, 3000), sea, 0).to).toBe(-1);
  });

  it('the needle points to where the course lies', () => {
    // On the way north to the station, five degrees to the left of the course.
    const left = hear(sfo.khz, from(sfo.at, 185 + 17, 12, 3000), sea, 0);
    expect(left.needle).toBeCloseTo(0.5, 1);
    // Past it, five degrees to the right.
    const right = hear(sfo.khz, from(sfo.at, 5 + 17, 12, 3000), sea, 0);
    expect(right.needle).toBeCloseTo(-0.5, 1);
  });

  it('measures the straight distance', () => {
    expect(hear(sfo.khz, from(sfo.at, 90, 10, 3000)).dmeNm).toBeCloseTo(10, 1);
    expect(hear(sfo.khz, from(sfo.at, 90, 0.01, 6076)).dmeNm).toBeCloseTo(1, 1);
  });

  it('says nothing straight above, behind the horizon and behind a mountain', () => {
    expect(hear(sfo.khz, from(sfo.at, 90, 0.2, 5000)).good).toBe(false);
    expect(hear(sfo.khz, from(sfo.at, 90, 40, 5000)).good).toBe(true);
    expect(hear(sfo.khz, from(sfo.at, 90, 60, 300)).good).toBe(false);
    const p = from(sfo.at, 90, 20, 2000);
    const middle = from(sfo.at, 90, 10, 0);
    const mountain = (q: Geo) => (Math.abs(q.lon - middle.lon) < 0.0008 ? 1100 : 0);
    expect(hear(sfo.khz, p, sea).good).toBe(true);
    expect(hear(sfo.khz, p, mountain).good).toBe(false);
    // An edge that just touches the way takes six decibels.
    const [a, b] = [geoDeg(0, 0, 1000), geoDeg(0, 0.2, 1000)];
    const edge = (h: number) => (q: Geo) => (Math.abs(q.lon - 0.1 * DEG) < 1e-6 ? h : -1e4);
    expect(shadow(a, b, 22264, edge(1000 - 7.3))).toBeCloseTo(6, 0);
  });
});

describe('landing systems', () => {
  const thr = (back: number, right: number, feet: number) => {
    const a = (ils28R.course + 180) * DEG;
    const [e, n] = [
      Math.sin(a) * back - Math.cos(a) * right,
      Math.cos(a) * back + Math.sin(a) * right,
    ];
    const frame = new LocalFrame({ ...geoOf(ils28R.at), height: 0 });
    return { ...frame.toGeo({ x: e, y: 0, z: -n }), height: feet * 0.3048 };
  };

  it('every full landing system points along its runway', () => {
    // Those without a way down may stand at an angle, such as that of Concord.
    for (const ils of stations.ils.filter((i) => i.glide)) {
      const port = stations.airports.find((a) => a.id === ils.airport)!;
      const way = port.runways.find((r) => r.names.includes(ils.runway))!;
      const k = way.names.indexOf(ils.runway);
      const [a, b] = [way.ends[k]!, way.ends[1 - k]!];
      const v = new LocalFrame(geoDeg(a[0]!, a[1]!)).toLocal(geoDeg(b[0]!, b[1]!));
      const off = Math.atan2(v.x, -v.z) - ils.course * DEG;
      expect(Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) / DEG).toBeLessThan(0.05);
    }
  });

  it('the needle is full 350 ft beside the threshold', () => {
    const s = hear(ils28R.khz, thr(3718, 106.7, 100));
    expect(s.station?.of.id).toBe(ils28R.id);
    // To the right of the beam the needle points left.
    expect(s.needle).toBeCloseTo(-1, 1);
    expect(hear(ils28R.khz, thr(3718, -53, 100)).needle).toBeCloseTo(0.5, 1);
  });

  it('the way down is met from below, and has a false one at three times the angle', () => {
    expect(glideNeedle(3, 3)).toBeCloseTo(0, 6);
    expect(glideNeedle(2.65, 3)).toBeCloseTo(0.5, 1);
    expect(glideNeedle(3.7, 3)).toBeLessThan(-0.9);
    expect(glideNeedle(9, 3)).toBeCloseTo(0, 6);
    expect(glideNeedle(6.2, 3)).toBeGreaterThan(0);
  });

  it('every way down begins at the height of its own airport', () => {
    for (const ils of stations.ils.filter((i) => i.glide)) {
      const { at, angle } = ils.glide!;
      const p = from(at, ils.course + 180, 3, 0);
      p.height = at[2]! + 3 * NM * Math.tan(angle * DEG);
      const s = hear(ils.khz, p);
      expect(s.station?.of.id).toBe(ils.id);
      expect(Math.abs(s.glide)).toBeLessThan(0.1);
    }
  });

  it('of two runways on one frequency the one ahead is heard, and it stays', () => {
    const sjc = stations.ils.find((i) => i.airport === 'KSJC' && i.runway === '30L')!;
    const r = new Receiver(sjc.khz, stations);
    const a = sjc.course * DEG;
    const frame = new LocalFrame({ ...geoOf(sjc.at), height: 0 });
    const at = (m: number, h: number) => ({
      ...frame.toGeo({ x: -Math.sin(a) * m, y: 0, z: Math.cos(a) * m }),
      height: h,
    });
    for (let m = 14_000; m > 200; m -= 200) {
      r.update(at(m, 20 + m * 0.05), sea, 1, 1);
      expect(r.signal.station?.of.id).toBe(sjc.id);
    }
  });
});

describe('autopilot', () => {
  function aloft(heading = 1) {
    const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
    model.place(geoDeg(37.7, -122.3, 900), { heading, pitch: 0, bank: 0 }, 55, 0, 2300);
    const assist = new Assist();
    assist.help = HELP.assisted;
    assist.reset(model);
    const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
    systems.reset(model);
    const avionics = new Avionics();
    avionics.use(stations);
    const wish = { ...noWishes(), throttle: 0.62 };
    const feet = () => model.position.height / 0.3048;
    const sensed = () => avionics.sensed(model, systems, feet());
    const fly = (seconds: number) => {
      for (let t = 0; t < seconds; t += 1 / 60) {
        for (let k = 0; k < 4; k++) {
          wish.servo = avionics.steer(model, systems, feet(), 1 / 240);
          assist.update(model, wish, 1 / 240);
          model.step(assist.controls, 1 / 240);
        }
        systems.step(model, 1 / 60);
        avionics.step(model, systems, 1 / 60);
      }
    };
    return { model, systems, avionics, sensed, fly, feet, pilot: avionics.autopilot };
  }

  it('turns to the mark and holds the height', () => {
    const f = aloft(0.2);
    f.pilot.engage(f.sensed());
    f.pilot.mark = 90 * DEG;
    f.pilot.press('heading', f.sensed());
    f.pilot.press('altitude', f.sensed());
    const height = f.pilot.height;
    f.fly(60);
    expect(Math.abs(f.sensed().heading / DEG - 90)).toBeLessThan(1);
    expect(Math.abs(f.feet() - height)).toBeLessThan(40);
  });

  it('believes its gyro, also when that is wrong', () => {
    const f = aloft(1);
    f.systems.gyros.error.heading += 30 * DEG;
    f.systems.coPilot = false;
    f.pilot.engage(f.sensed());
    f.pilot.mark = 90 * DEG;
    f.pilot.press('heading', f.sensed());
    f.fly(50);
    const magnetic = f.model.euler.heading - f.systems.gyros.field.declination;
    expect(Math.abs(magnetic / DEG - 60)).toBeLessThan(1);
  });

  it('waits for a course, then follows it to the station', () => {
    const f = aloft(0);
    Object.assign(f.model.position, from(sfo.at, 60 + 17, 9, 3000));
    f.systems.gyros.align();
    f.avionics.nav[0].tune(sfo.khz);
    // Inbound on the radial 050: ten degrees beside it at first.
    f.avionics.indicators[0].course = 230 * DEG;
    f.avionics.step(f.model, f.systems, 0);
    f.pilot.engage(f.sensed());
    f.pilot.mark = 270 * DEG;
    f.model.face(270 * DEG + 0.22);
    f.pilot.press('heading', f.sensed());
    f.pilot.press('nav', f.sensed());
    expect(f.pilot.roll).toBe('heading');
    f.fly(75);
    expect(f.pilot.roll).toBe('nav');
    f.fly(80);
    expect(Math.abs(f.avionics.indicators[0].needle)).toBeLessThan(0.12);
  });

  it('takes the way down from below, and from above only while going down', () => {
    const pilot = new Autopilot();
    const sees: Sensed = {
      ...{ bank: 0, pitch: 0, heading: 0, altitudeFt: 2000, climb: 0, speed: 45 },
      ...{ course: 0, needle: 0, good: true, glide: 1, glideGood: true, beam: true },
    };
    const arm = (glide: number) => {
      pilot.engage(sees);
      pilot.press('approach', sees);
      pilot.step({ ...sees, glide }, 0.1);
    };
    const pass = (from: number, to: number, climb: number) => {
      for (let k = 0; k <= 40; k++) {
        pilot.step({ ...sees, climb, glide: from + ((to - from) * k) / 40 }, 0.1);
      }
    };
    arm(1);
    pass(1, 0, 0);
    expect(pilot.nose).toBe('glide');
    // Level and too high, the needle comes back to the middle at twice and three times the angle.
    arm(-1);
    pass(-1, 1, 0);
    pass(1, -1, 0);
    expect(pilot.nose).toBe('pitch');
    expect(pilot.news.join()).toContain('above the glideslope');
    arm(-1);
    pass(-1, 0, -4);
    expect(pilot.nose).toBe('glide');
  });

  it('gives up without current and on the wheels', () => {
    const f = aloft();
    f.pilot.engage(f.sensed());
    f.systems.panel.battery = false;
    f.fly(3);
    expect(f.pilot.on).toBe(false);
    expect(f.pilot.news.join()).toContain('off');
  });
});
