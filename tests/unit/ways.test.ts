import { describe, expect, it } from 'vitest';
import { ChaseCamera } from '../../src/camera/shots.ts';
import { FALL, fallAt, fallPose, mapShare, RISE, riseAt } from '../../src/camera/ways.ts';
import { DEG, geoDeg } from '../../src/sim/math/geo.ts';
import { HELP } from '../../src/sim/flight/help.ts';
import { readPrefs } from '../../src/ui/prefs.ts';

describe('the way up from the first picture', () => {
  it('ends high above the Bay and only climbs', () => {
    const end = riseAt(RISE);
    expect(end.dist).toBeCloseTo(30_000, -1);
    expect(mapShare(riseAt(0).dist)).toBe(0);
    expect(mapShare(end.dist)).toBe(1);
    for (let t = 0.1; t <= RISE; t += 0.1) {
      expect(riseAt(t).dist).toBeGreaterThanOrEqual(riseAt(t - 0.1).dist);
    }
  });
});

describe('the way down to the aircraft', () => {
  const at = geoDeg(37.785, -122.535, 520);
  const heading = 52 * DEG;
  const attitude = { heading, pitch: 0, bank: 0 };
  const chase = new ChaseCamera().pose(at, attitude, { x: 0, y: 0 }, () => 0, null);

  it('only comes closer', () => {
    for (let t = 0.1; t <= FALL.seconds; t += 0.1) {
      expect(fallAt(t, 52).dist).toBeLessThan(fallAt(t - 0.1, 52).dist);
    }
    expect(fallAt(0, 52).dist).toBeCloseTo(FALL.from, 3);
  });

  it('ends exactly where the camera behind the aircraft is', () => {
    const p = fallPose(FALL.seconds, at, heading, chase, 0.9);
    expect(p.eye.lat).toBeCloseTo(chase.eye.lat, 12);
    expect(p.eye.height).toBeCloseTo(chase.eye.height, 9);
    expect(p.look.w).toBeCloseTo(chase.look.w, 9);
    expect(p.angle).toBeCloseTo(0.9, 9);
  });

  it('never dives below the aircraft', () => {
    for (let t = 0; t <= FALL.seconds; t += 0.1) {
      const { eye } = fallPose(t, at, heading, chase, 0.9);
      expect(eye.height).toBeGreaterThan(at.height);
    }
  });
});

describe('what a player likes', () => {
  it('begins with a quiet display and nothing in the cockpit', () => {
    const p = readPrefs(null, false);
    expect(p).toMatchObject({ outside: 2, inside: 0, units: 'aviation', moves: 'full' });
    expect(p.help).toEqual(HELP.assisted);
  });

  it('is read with care, and calm players get no flying camera', () => {
    expect(readPrefs(null, true).moves).toBe('less');
    expect(readPrefs({ moves: 'full' }, true).moves).toBe('full');
    const p = readPrefs({ outside: 9, inside: 1, text: 'huge', help: { hold: false } }, false);
    expect(p).toMatchObject({ outside: 2, inside: 1, text: 'normal' });
    expect(p.help).toEqual({ ...HELP.assisted, hold: false });
  });
});
