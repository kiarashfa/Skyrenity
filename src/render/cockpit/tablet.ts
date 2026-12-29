import * as THREE from 'three';
import type { ScreenPlace } from './load.ts';
import { TABLET } from './tablet-screen.ts';

/**
 * Middle of the screen in the axes of the shape, m: before the empty panel of the right seat, and high
 * enough that the pilot looks over the right yoke.
 */
const AT = new THREE.Vector3(0.352, 0.074, 2.02);
/** It is turned to the pilot, and leans back a little; rad. */
const TURN = -0.3;
const LEAN = -0.2;
/** Width of the screen and of the rim around it, thickness and corner of the case, m. */
const WIDE = 0.196;
const RIM = 0.009;
const THICK = 0.0075;
const CORNER = 0.011;
const HIGH = (WIDE * TABLET.height) / TABLET.width;

/** Kinds of surfaces as the shaders of the cabin count them. */
const [PLASTIC, METAL, SCREEN] = [1, 2, 14];

/**
 * A tablet on an arm that is clamped to the panel, in the same form as the cabin, so that the same light
 * falls on it. `cabin` lends the light that was baked for the panel behind it.
 */
export function tabletShape(cabin: THREE.BufferGeometry): THREE.BufferGeometry {
  const parts: { shape: THREE.BufferGeometry; kind: number; tint: number[] }[] = [];
  const outline = new THREE.Shape();
  const [w, h] = [WIDE / 2 + RIM, HIGH / 2 + RIM];
  outline.absarc(w - CORNER, h - CORNER, CORNER, 0, Math.PI / 2);
  outline.absarc(-w + CORNER, h - CORNER, CORNER, Math.PI / 2, Math.PI);
  outline.absarc(-w + CORNER, -h + CORNER, CORNER, Math.PI, 1.5 * Math.PI);
  outline.absarc(w - CORNER, -h + CORNER, CORNER, 1.5 * Math.PI, 2 * Math.PI);
  const body = new THREE.ExtrudeGeometry(outline, {
    ...{ depth: THICK, bevelEnabled: true, bevelSize: 0.0012, bevelThickness: 0.0012 },
    ...{ bevelSegments: 2, curveSegments: 6 },
  }).translate(0, 0, -THICK - 0.0014);
  parts.push({ shape: body, kind: PLASTIC, tint: [0.11, 0.115, 0.12, 0.4] });
  const screen = new THREE.PlaneGeometry(WIDE, HIGH);
  parts.push({ shape: screen, kind: SCREEN, tint: [0, 0, 0, 0.15] });
  // A cradle behind it, and an arm that goes on into the panel.
  const cradle = new THREE.BoxGeometry(0.07, 0.05, 0.007).translate(0, 0, -THICK - 0.0058);
  parts.push({ shape: cradle, kind: PLASTIC, tint: [0.16, 0.16, 0.17, 0.6] });
  for (const side of [-1, 1]) {
    const claw = new THREE.BoxGeometry(0.013, 0.02, 0.014).translate(
      side * (w + 0.0025),
      0,
      -THICK / 2 - 0.0015,
    );
    parts.push({ shape: claw, kind: PLASTIC, tint: [0.16, 0.16, 0.17, 0.6] });
  }
  const tilt = new THREE.Matrix4()
    .makeRotationFromEuler(new THREE.Euler(LEAN, TURN, 0, 'YXZ'))
    .setPosition(AT);
  for (const { shape } of parts) shape.applyMatrix4(tilt);
  // It rises from a foot on the panel to the cradle.
  const [foot0, end] = [
    new THREE.Vector3(AT.x + 0.01, AT.y - 0.085, 1.93),
    new THREE.Vector3(0, 0, -THICK - 0.008).applyMatrix4(tilt),
  ];
  const way = end.clone().sub(foot0);
  const arm = new THREE.CylinderGeometry(0.0065, 0.0085, way.length(), 14).applyMatrix4(
    new THREE.Matrix4()
      .makeRotationFromQuaternion(
        new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          way.clone().normalize(),
        ),
      )
      .setPosition(foot0.clone().add(end).multiplyScalar(0.5)),
  );
  parts.push({ shape: arm, kind: METAL, tint: [0.45, 0.45, 0.47, 0.4] });
  const foot = new THREE.CylinderGeometry(0.024, 0.026, 0.008, 24)
    .rotateX(Math.PI / 2)
    .translate(foot0.x, foot0.y, foot0.z);
  parts.push({ shape: foot, kind: PLASTIC, tint: [0.16, 0.16, 0.17, 0.6] });

  const light = lightNear(cabin, new THREE.Vector3(AT.x, AT.y - 0.08, 1.925));
  const out = { place: [], normal: [], light: [], print: [], tint: [], info: [] } as Record<
    'place' | 'normal' | 'light' | 'print' | 'tint' | 'info',
    number[]
  >;
  for (const { shape, kind, tint } of parts) {
    const flat = shape.index ? shape.toNonIndexed() : shape;
    const [p, n, uv] = ['position', 'normal', 'uv'].map((k) => flat.getAttribute(k)!) as [
      THREE.BufferAttribute,
      THREE.BufferAttribute,
      THREE.BufferAttribute,
    ];
    for (let k = 0; k < p.count; k++) {
      out.place.push(p.getX(k), p.getY(k), p.getZ(k));
      out.normal.push(n.getX(k), n.getY(k), n.getZ(k));
      out.print.push(uv.getX(k), uv.getY(k));
      out.light.push(...light);
      out.tint.push(...tint);
      out.info.push(0, kind, 0, 0);
    }
    if (flat !== shape) flat.dispose();
    shape.dispose();
  }
  const g = new THREE.BufferGeometry();
  const set = (name: string, list: number[], size: number) =>
    g.setAttribute(name, new THREE.Float32BufferAttribute(list, size));
  set('position', out.place, 3);
  set('normal', out.normal, 3);
  set('uv', out.light, 2);
  set('uv1', out.print, 2);
  set('aTint', out.tint, 4);
  set('aInfo', out.info, 4);
  return g;
}

/** The place in the baked light that belongs to the surface next to a point, facing the pilot. */
function lightNear(cabin: THREE.BufferGeometry, at: THREE.Vector3): [number, number] {
  const [p, n, uv] = ['position', 'normal', 'uv'].map((k) => cabin.getAttribute(k)!);
  const v = new THREE.Vector3();
  let [best, least] = [0, Infinity];
  for (let k = 0; k < p!.count; k++) {
    if (n!.getZ(k) < 0.8) continue;
    const far = v.fromBufferAttribute(p!, k).distanceToSquared(at);
    if (far < least) [best, least] = [k, far];
  }
  return [uv!.getX(best), uv!.getY(best)];
}

/** Where its screen is, for the finger and for the head that leans toward it. */
export function tabletPlace(part: string): ScreenPlace {
  const turn = new THREE.Euler(LEAN, TURN, 0, 'YXZ');
  const [w, h] = [WIDE + 2 * RIM, HIGH + 2 * RIM];
  return {
    part,
    at: AT.toArray(),
    right: new THREE.Vector3(1, 0, 0).applyEuler(turn).toArray(),
    up: new THREE.Vector3(0, 1, 0).applyEuler(turn).toArray(),
    size: [WIDE, HIGH],
    body: [w, h],
  };
}
/** Turn of the head that faces it squarely, and the tangent of how much it leans back. */
export const TABLET_FACE = { turn: TURN, steep: Math.tan(-LEAN) } as const;
