import type { Aim, Seen } from './student-hands.ts';

type Numbers = Readonly<Record<string, number>>;
type Student = (step: number, m: Numbers, s: Seen) => Aim;

/** Power away, a soft touch, and the brakes. */
const down = (m: Numbers): Aim =>
  m['down']
    ? { power: 0, brake: 1, steer: 0, pitch: 0, bank: 0 }
    : m['aglFt']! < 16
      ? { path: 65, climb: -90 - m['aglFt']! * 11, power: 0 }
      : { path: 68, powerKt: 68 };
/** With the nose itself, as the words of the touchdown say. */
const settle = (m: Numbers, s: Seen): Aim =>
  !m['down'] && m['aglFt']! < 17
    ? { power: 0, pitch: Math.max(-1, Math.min(1, (3.4 - m['pitchDeg']!) * 0.4)) }
    : land(m, s);
const roll = (m: Numbers, s: Seen): Aim => ({
  steer: (s.strip!.course * 180) / Math.PI - Math.max(-8, Math.min(8, m['sideFt']! * 0.6)),
});
const land = (m: Numbers, s: Seen): Aim => ({ ...down(m), ...(m['down'] && roll(m, s)) });
const takeoff = (m: Numbers, s: Seen): Aim =>
  m['down']
    ? { power: 1, ...roll(m, s), pitch: m['speedKt']! > 55 ? 0.5 : 0 }
    : { power: 1, noseKt: 76 };
const level = (height: number, power = 0.6): Aim => ({ height, power });

/** Somebody who does what each step of a lesson says. */
export const STUDENTS: Record<string, Student> = {
  look: (n, _m, s) =>
    n === 1
      ? { look: (s.run.view.share > 0 ? -60 : 60) * (Math.PI / 180) }
      : ({ 2: { inside: true }, 3: { leaning: s.run.view.share < 0.4 }, 4: { inside: false } }[
          n
        ] ?? {
          seen: true,
        }),
  climb: (n) =>
    [
      {},
      { power: 1 },
      { power: 1, climb: 600 },
      { power: 1, noseKt: 80 },
      level(2000),
      level(2000),
      { power: 0.3, noseKt: 90 },
      level(1500),
    ][n]!,
  turns: (n, m, s) =>
    [
      {},
      { bank: -28, height: 2000 },
      { bank: -28, height: 2000 },
      { heading: 90 + (s.declination * 180) / Math.PI, height: 2000 },
      m['turnDeg+']! < 100
        ? { bank: 28, height: 2000 }
        : { heading: 270 + (s.declination * 180) / Math.PI, height: 2000 },
    ][n]!,
  power: (n) =>
    [
      {},
      { power: 0.35, height: 2000 },
      { powerKt: 75, height: 2000 },
      { powerKt: 75, height: 2000 },
      { power: 1, height: 2000 },
    ][n]!,
  prop: (n, m) =>
    ({
      height: 3000,
      ...[
        {},
        { propeller: 1, power: 1 },
        { cowl: 1 },
        { power: m['power']! / 100 + (22.8 - m['intake']!) * 0.05 },
        { propeller: 0.6 + (2300 - m['rpm']!) * 0.001 },
        { cowl: 0 },
        { power: m['power']! / 100 + (18 - m['intake']!) * 0.05 },
        m['rpm']! > 2560 ? { power: 1 } : { propeller: 1 },
      ][n],
    }) as Aim,
  taxi: (n, m, s) => {
    const line = (s.strip!.course * 180) / Math.PI;
    const go = m['groundKt']! < 8 ? 0.3 : 0;
    if (n === 1) return { power: 0.25, steer: 138 };
    if (n === 2) {
      const to = s.run.rings[0]?.at ?? s.model.position;
      const p = s.model.position;
      const east = (to.lon - p.lon) * Math.cos(p.lat);
      return { power: go, steer: (Math.atan2(east, to.lat - p.lat) * 180) / Math.PI };
    }
    if (n === 3) return { power: 0, brake: 1 };
    const slow = m['groundKt']! < 5 ? 0.3 : 0;
    // Across to the middle line, then along it.
    if (m['sideFt']! > 32) return { power: slow, steer: line - 105 };
    if (Math.abs(m['courseOff']!) > 9) return { power: slow, steer: line };
    return { power: 0, brake: 1, steer: line };
  },
  takeoff: (n, m, s) => (n < 5 ? takeoff(m, s) : { ...level(1050, 0.6) }),
  pattern: (n, m, s) => {
    if (n < 3) return n < 2 && m['aglFt']! < 100 ? takeoff(m, s) : { to: 'ring', power: 1 };
    if (n === 3) return { to: 'ring', powerKt: 85 };
    if (n === 4)
      return {
        power: 0.35,
        flaps: 0.5,
        heading: (s.strip!.course * 180) / Math.PI + 180,
        height: 980,
      };
    if (n < 7) return { to: 'ring', powerKt: 72 };
    return land(m, s);
  },
  touch: (n, m, s) => (n === 11 ? { path: 68, powerKt: 68 } : settle(m, s)),
  landing: (_n, m, s) => settle(m, s),
  around: (n, _m, s) =>
    n < 2
      ? { path: 68, powerKt: 68 }
      : {
          power: 1,
          noseKt: 74,
          ...(n > 3 && { flaps: 0 }),
          heading: (s.strip!.course * 180) / Math.PI,
        },
  slow: (n, _m, s) =>
    [
      {},
      { power: 0.3, height: 3000 },
      { powerKt: 66, height: 3000, flaps: 1 },
      { powerKt: 60, height: 3000 },
      { powerKt: 62, height: 3000, bank: -14 },
      { power: 1, climb: 100, ...(s.model.calibrated > 34 && { flaps: 0 }) },
    ][n]!,
  stall: (n, m) =>
    [
      {},
      { power: 0, height: 4000 },
      { power: 0, pitch: 1 },
      m['speedKt']! < 68 ? { power: 1, pitch: -0.8 } : { power: 1, climb: 200 },
      { power: 1, noseKt: 80 },
      { power: 0, pitch: 1 },
      m['pitchDeg']! > -4 && m['stall'] ? { power: 1, pitch: -1 } : { power: 1, climb: 250 },
    ][n]!,
  fail: (n, m, s) => {
    const line = s.strip!.course;
    const heading =
      ((line - Math.max(-0.35, Math.min(0.35, m['sideFt']! * 0.001))) * 180) / Math.PI;
    if (n < 2) return { heading, height: m['heightFt']! };
    if (m['down']) return { brake: 1, ...roll(m, s) };
    if (m['aglFt']! < 60) return { heading, climb: -90 - m['aglFt']! * 14 };
    // Flaps when the runway is sure.
    const need = (1000 - m['pastFt']!) / 6;
    const flaps = n >= 4 && m['aglFt']! > need * 0.95 ? 0.5 : 0;
    return {
      heading,
      noseKt: 75,
      ...(n >= 4 && { flaps: Math.max(flaps, s.model.controls.flaps) }),
    };
  },
  cross: (n, m, s) => {
    if (m['down']) return land(m, s);
    if (n === 3 || m['aglFt']! < 16) {
      return { ...down(m), yaw: Math.max(-1, Math.min(1, -m['courseOff']! * 0.07)), path: 65 };
    }
    return { path: 68, powerKt: 68 };
  },
  map: () => ({ to: 'sign', height: 2500, power: 0.65 }),
  vor: (n, m, s) => {
    const course = (s.declination * 180) / Math.PI;
    if (n < 2) return { height: 3000, tune: 'OAK' };
    const nose = m['headingDeg']! - m['beamOff']! + course;
    const near = (m['dmeNm'] ?? 9) < 2;
    return { height: 3000, heading: nose + (near ? 0 : (m['needle'] ?? 0) * 25) };
  },
  night: (_n, m, s) => land(m, s),
  cloud: (n, m, s) =>
    [
      {},
      { power: 1, noseKt: 80 },
      { power: 0.6, climb: 0 },
      { power: 0.6, climb: -m['heightFt+']! * 5, bank: -m['turnDeg+']! },
      { power: 0.6, climb: -m['heightFt+']! * 5, bank: m['turnDeg+']! < 80 ? 15 : 0 },
      { power: 0.3, noseKt: 90 },
      s && {},
    ][n]!,
  ils: (n, m, s) => {
    if (n === 1) return { needles: true, height: 1900, powerKt: 80 };
    if (n < 4) return { needles: true, powerKt: 74, ...(m['glide']! < 0.2 && { flaps: 0.5 }) };
    return land(m, s);
  },
  short: (n, m, s) => (n < 3 ? { path: 64, powerKt: 64, flaps: 1 } : land(m, s)),
};
