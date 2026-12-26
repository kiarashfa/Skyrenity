import { describe, expect, it } from 'vitest';
import { AIRCRAFT, LOAD } from '../../../src/app/starts.ts';
import { FlightRecorder } from '../../../src/sim/flight/recorder.ts';
import { DEG } from '../../../src/sim/math/geo.ts';
import { airborne, landingStart, run, STEP } from './pilot.ts';

const still = { pitch: 0, roll: 0, yaw: 0 };

describe('flight recorder', () => {
  it('writes a steady row and keeps marked moments', () => {
    const p = airborne({ data: AIRCRAFT, load: LOAD, speedKt: 90, set: { throttle: 0.6 } });
    const r = new FlightRecorder(30);
    r.note('start', 'Test');
    run(p, 10, { height: 3000 * 0.3048 }, (t) => {
      r.step(p.model, still, STEP);
      if (Math.abs(t - 4) < STEP / 2) expect(r.mark()).toBe(1);
    });
    const f = JSON.parse(JSON.stringify(r.file(AIRCRAFT.id, p.model.mass.kg, 'real')));
    expect(f.format).toBe('skyrenity-flight');
    expect(f.rows.length).toBeGreaterThan(295);
    expect(f.rows.length).toBeLessThan(305);
    const of = (name: string, row: number[]) => row[f.columns.indexOf(name)]!;
    const [first, last] = [f.rows[0], f.rows.at(-1)];
    expect(first.length).toBe(f.columns.length);
    for (const row of f.rows) for (const v of row) expect(Number.isFinite(v)).toBe(true);
    expect(of('timeS', last) - of('timeS', first)).toBeCloseTo(9.97, 1);
    // Heading north at about 90 knots for ten seconds.
    expect(of('northM', last)).toBeGreaterThan(400);
    expect(Math.abs(of('eastM', last))).toBeLessThan(10);
    expect(Math.abs(Math.sin(of('headingDeg', last) * DEG))).toBeLessThan(0.04);
    expect(of('pitchDeg', last)).toBeCloseTo(p.model.euler.pitch / DEG, 1);
    expect(f.events.map((e: { kind: string }) => e.kind)).toEqual(['start', 'mark']);
    expect(f.events[1].timeS).toBeCloseTo(4, 1);
  });

  it('forgets the oldest part when it is full', () => {
    const p = airborne({ data: AIRCRAFT, load: LOAD, speedKt: 90, set: { throttle: 0.6 } });
    const r = new FlightRecorder(10, 50);
    r.note('start', 'Test');
    run(p, 12, { height: 900 }, () => r.step(p.model, still, STEP));
    r.mark();
    const f = r.file('x', 1, 'real');
    expect(f.rows.length).toBe(50);
    expect(r.seconds).toBe(5);
    expect(f.rows[0]![0]).toBeGreaterThan(6.8);
    for (let k = 1; k < 50; k++) expect(f.rows[k]![0]! - f.rows[k - 1]![0]!).toBeCloseTo(0.1, 2);
    expect(f.events.map((e) => e.kind)).toEqual(['mark']);
  });

  it('notes a touchdown once, with its sink rate', () => {
    const p = landingStart(8);
    const r = new FlightRecorder();
    run(p, 12, { pitch: 2 * DEG }, () => r.step(p.model, still, STEP));
    const landed = r.file('x', 1, 'real').events.filter((e) => e.kind === 'touchdown');
    expect(landed.length).toBe(1);
    expect(landed[0]!.text).toMatch(/^\d\.\d\d m\/s down at \d+ kt$/);
  });
});
