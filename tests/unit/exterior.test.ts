import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import { PoseKeeper } from '../../src/app/aircraft-pose.ts';
import { AIRCRAFT, LOAD } from '../../src/app/starts.ts';
import { ChaseCamera, pictureAngle } from '../../src/camera/shots.ts';
import { CARDINAL_LINES, CARDINAL_PAINT } from '../../src/data/aircraft/cessna-177b-paint.ts';
import { Exterior, restingPose } from '../../src/render/aircraft/exterior.ts';
import type { ExteriorModel } from '../../src/render/aircraft/load.ts';
import { createShared } from '../../src/render/shared.ts';
import { flatWorld } from '../../src/sim/flight/air.ts';
import { neutralControls } from '../../src/sim/flight/aircraft.ts';
import { FlightModel } from '../../src/sim/flight/model.ts';
import { DEG, geoDeg } from '../../src/sim/math/geo.ts';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const across = v(1, 0, 0);

/** Hinges about where the real aircraft has them: x right, y up, z back. */
const hinges: ExteriorModel['hinges'] = {
  flapLeft: { at: v(-0.8, 0.17, 3.6), axis: across },
  flapRight: { at: v(0.8, 0.17, 3.6), axis: across },
  aileronLeft: { at: v(-3.6, 0.49, 3.4), axis: across },
  aileronRight: { at: v(3.6, 0.49, 3.4), axis: across },
  tailplane: { at: v(0, -0.49, 7.35), axis: across },
  tab: { at: v(-0.7, -0.49, 7.87), axis: across },
  rudder: { at: v(0, 0.08, 7.58), axis: v(0, 0.85, 0.53) },
  spinner: { at: v(0, 0, 0.53), axis: v(0, 0, -1) },
  blades: { at: v(0, 0, 0.53), axis: v(0, 0, -1) },
  noseStrut: { at: v(0, -0.77, 1.24), axis: v(0, 1, 0) },
  noseWheel: { at: v(0, -1.12, 1.2), axis: across },
  gearLeft: { at: v(-0.3, -0.8, 3.35), axis: v(0, 0, 1) },
  wheelLeft: { at: v(-1.3, -1.08, 3.31), axis: across },
  gearRight: { at: v(0.3, -0.8, 3.35), axis: v(0, 0, 1) },
  wheelRight: { at: v(1.3, -1.08, 3.31), axis: across },
};
const parts = ['airframe', ...Object.keys(hinges)];

describe('moving parts', () => {
  let craft: Exterior;
  /** How a point of a part moves when the parts take their places. */
  const moved = (part: string, x: number, y: number, z: number) => {
    craft.update(false);
    const material = craft.skin.material as THREE.ShaderMaterial;
    const all = material.uniforms['uPart']!.value as THREE.Matrix4[];
    return v(x, y, z)
      .applyMatrix4(all[parts.indexOf(part)]!)
      .sub(v(x, y, z));
  };

  beforeEach(() => {
    const model: ExteriorModel = {
      skin: new THREE.BufferGeometry(),
      glass: new THREE.BufferGeometry(),
      shade: new THREE.Texture(),
      parts,
      hinges,
      fittings: [],
      inside: Infinity,
    };
    craft = new Exterior(createShared(), model, CARDINAL_LINES, v(0, 0, 2.7), true);
  });

  it('stay in place at rest', () => {
    for (const p of parts) expect(moved(p, 1, 2, 3).length()).toBeLessThan(1e-6);
  });

  it('flaps go down and back', () => {
    craft.pose.flaps = 30 * DEG;
    for (const [name, x] of [
      ['flapLeft', -2],
      ['flapRight', 2],
    ] as const) {
      const rear = moved(name, x, 0.35, 4.1);
      expect(rear.y).toBeLessThan(-0.15);
      expect(moved(name, x, 0.42, 3.6).z).toBeGreaterThan(0.08);
    }
  });

  it('ailerons, tailplane and rudder move the way the controls say', () => {
    Object.assign(craft.pose, {
      aileronRight: -0.3,
      aileronLeft: 0.2,
      tailplane: -0.2,
      rudder: 0.3,
    });
    expect(moved('aileronRight', 4, 0.5, 3.9).y).toBeGreaterThan(0.05);
    expect(moved('aileronLeft', -4, 0.5, 3.9).y).toBeLessThan(-0.05);
    expect(moved('tailplane', 1, -0.5, 8).y).toBeGreaterThan(0.05);
    // The tab moves with the tailplane, and further.
    expect(moved('tab', 0, -0.49, 8).y).toBeGreaterThan(moved('tailplane', 0, -0.49, 8).y);
    expect(moved('rudder', 0, 0.5, 8.4).x).toBeGreaterThan(0.05);
  });

  it('wheels go up under load, steer and roll forward', () => {
    for (const w of craft.pose.wheels) w.up = 0.08;
    for (const [name, x, y, z] of [
      ['wheelLeft', -1.3, -1.08, 3.31],
      ['wheelRight', 1.3, -1.08, 3.31],
      ['noseWheel', 0, -1.12, 1.2],
    ] as const) {
      expect(moved(name, x, y, z).y).toBeCloseTo(0.08, 2);
    }
    craft.pose.steer = 0.2;
    expect(moved('noseStrut', 0, -1, 0.8).x).toBeGreaterThan(0.05);
    craft.pose.wheels[1]!.rolled = 0.3;
    expect(moved('wheelLeft', -1.3, -0.88, 3.31).z).toBeLessThan(-0.03);
  });

  it('the propeller turns clockwise for the pilot and becomes a disk when it is fast', () => {
    craft.pose.propeller = { angle: 0.3, speed: 5 };
    expect(moved('blades', 0, 0.9, 0.53).x).toBeGreaterThan(0.2);
    expect(craft.disc.visible).toBe(false);
    craft.pose.propeller.speed = 200;
    craft.update(false);
    expect(craft.disc.visible).toBe(true);
  });
});

describe('from the flight model', () => {
  const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
  const at = geoDeg(37.5, -122.3, 1.2);

  it('takes over control angles, propeller and rolling wheels', () => {
    model.place(at, { heading: 0, pitch: 0, bank: 0 }, 10, 0, 1000);
    const controls = { ...neutralControls(), roll: 1, yaw: 1 };
    for (let k = 0; k < 24; k++) model.step(controls, 1 / 240);
    const pose = restingPose();
    const keeper = new PoseKeeper();
    const lit = { position: 1, beacon: 1, strobe: 1 };
    keeper.update(model, pose, 0, lit);
    const start = pose.wheels[1]!.rolled;
    keeper.update(model, pose, 0.01, lit);
    expect(pose.aileronRight).toBeLessThan(0);
    expect(pose.rudder).toBeGreaterThan(0);
    expect(pose.steer).toBeGreaterThan(0);
    expect(pose.propeller.speed).toBeGreaterThan(50);
    expect(pose.wheels[1]!.rolled - start).toBeCloseTo((10 / 0.2065) * 0.01, 1);
    expect(pose.wheels[1]!.up).toBeGreaterThan(0.01);
  });
});

describe('chase camera', () => {
  const at = geoDeg(37.5, -122.3, 500);
  const level = { heading: 0, pitch: 0, bank: 0 };
  const none = { x: 0, y: 0 };

  it('follows a turn a little late and catches up', () => {
    const camera = new ChaseCamera();
    const first = camera.pose(at, level, none, () => 0, null);
    expect(first.eye.lat).toBeLessThan(at.lat);
    const turned = { ...level, heading: 1 };
    const soon = camera.pose(at, turned, none, () => 0, 1 / 60);
    expect(soon.eye.lon - at.lon).toBeGreaterThan(-3e-7);
    for (let k = 0; k < 180; k++) camera.pose(at, turned, none, () => 0, 1 / 60);
    const late = camera.pose(at, turned, none, () => 0, 1 / 60);
    const jumped = new ChaseCamera().pose(at, turned, none, () => 0, null);
    expect(late.eye.lon).toBeCloseTo(jumped.eye.lon, 9);
  });

  it('never goes under the ground', () => {
    const pose = new ChaseCamera().pose(at, level, { x: 0, y: 1.2 }, () => 499, null);
    expect(pose.eye.height).toBeGreaterThan(499.3);
  });
});

it('the panel fits from side to side in every usual window', () => {
  // From the eye its right end lies 47 degrees to the side.
  for (const aspect of [1.4, 1.6, 1.78, 2.2]) {
    const half = Math.tan(pictureAngle(true, aspect, 1) / 2) * aspect;
    expect(half).toBeGreaterThan(Math.tan(46 * DEG));
  }
  expect(pictureAngle(false, 1.6, 2)).toBeLessThan(pictureAngle(false, 1.6, 1));
});

it('paint schemes have their own names, valid colors, and a mark that nobody can own', () => {
  expect(new Set(CARDINAL_PAINT.map((p) => p.id)).size).toBe(CARDINAL_PAINT.length);
  for (const p of CARDINAL_PAINT) {
    for (const c of Object.values(p.colors)) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    const marks = p.side.filter((s) => 'text' in s);
    expect(marks).toHaveLength(1);
    // Real marks have at most two letters at the end.
    expect((marks[0] as { text: string }).text).toMatch(/^N\d+[A-Z]{3}$/);
  }
});
