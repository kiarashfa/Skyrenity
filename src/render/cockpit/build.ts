import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Surface kinds of the cabin, stored per vertex: color, roughness, share of open sky. */
interface Paint {
  color: [number, number, number];
  rough: number;
  sky: number;
}

const PAINTS = {
  panel: { color: [0.055, 0.058, 0.062], rough: 0.62, sky: 0.7 },
  shield: { color: [0.03, 0.03, 0.032], rough: 0.9, sky: 0.9 },
  bezel: { color: [0.02, 0.02, 0.022], rough: 0.35, sky: 0.75 },
  dial: { color: [0.008, 0.008, 0.009], rough: 0.55, sky: 0.75 },
  white: { color: [0.75, 0.75, 0.72], rough: 0.5, sky: 0.85 },
  metal: { color: [0.36, 0.36, 0.37], rough: 0.3, sky: 0.85 },
  grip: { color: [0.025, 0.025, 0.027], rough: 0.5, sky: 0.85 },
  cloth: { color: [0.26, 0.22, 0.18], rough: 0.95, sky: 0.75 },
  trim: { color: [0.42, 0.4, 0.36], rough: 0.7, sky: 0.6 },
  floor: { color: [0.05, 0.05, 0.055], rough: 1, sky: 0.12 },
  red: { color: [0.5, 0.03, 0.02], rough: 0.4, sky: 0.85 },
} satisfies Record<string, Paint>;

type Part = THREE.BufferGeometry;

function paint(g: Part, name: keyof typeof PAINTS): Part {
  const p = PAINTS[name];
  const n = g.getAttribute('position').count;
  const color = new Float32Array(n * 3);
  const surface = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    color.set(p.color, i * 3);
    surface.set([p.rough, p.sky], i * 2);
  }
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setAttribute('surface', new THREE.BufferAttribute(surface, 2));
  g.deleteAttribute('uv');
  // Shapes are merged later, which needs an index on every one of them.
  if (!g.index) g.setIndex(Array.from({ length: n }, (_, i) => i));
  return g;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, cut = 4): Part =>
  new THREE.BoxGeometry(w, h, d, cut, cut, cut).translate(x, y, z);

/** Rounded bar along a list of points. */
const tube = (pts: [number, number, number][], r: number, along = 48, around = 14): Part =>
  new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))),
    along,
    r,
    around,
  );

const PANEL_Z = -0.72;

function gauge(x: number, y: number, r: number): Part[] {
  const at = (g: Part, z = 0) => g.translate(x, y, PANEL_Z + 0.02 + z);
  const parts = [
    paint(at(new THREE.TorusGeometry(r, r * 0.09, 14, 72), 0.004), 'bezel'),
    paint(at(new THREE.CircleGeometry(r, 64), -0.006), 'dial'),
    paint(at(new THREE.TorusGeometry(r * 0.99, r * 0.02, 8, 72), 0.012), 'metal'),
  ];
  for (let k = 0; k < 36; k++) {
    const a = (k / 36) * Math.PI * 2;
    const long = k % 3 === 0;
    const g = new THREE.BoxGeometry(r * 0.02, r * (long ? 0.16 : 0.09), 0.0008);
    g.translate(0, r * (long ? 0.83 : 0.865), 0).rotateZ(a);
    parts.push(paint(at(g, -0.0045), 'white'));
  }
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    const screw = new THREE.CylinderGeometry(r * 0.06, r * 0.06, 0.003, 20).rotateX(Math.PI / 2);
    parts.push(
      paint(screw.translate(x + sx * r * 0.88, y + sy * r * 0.88, PANEL_Z + 0.022), 'metal'),
    );
  }
  return parts;
}

function needle(x: number, y: number, r: number, turn: number): Part {
  const g = new THREE.ConeGeometry(r * 0.035, r * 0.95, 12);
  g.translate(0, r * 0.32, 0)
    .rotateZ(turn)
    .scale(1, 1, 0.25);
  const hub = new THREE.CylinderGeometry(r * 0.09, r * 0.09, 0.004, 24).rotateX(Math.PI / 2);
  return mergeGeometries([
    paint(g.translate(x, y, PANEL_Z + 0.0185), 'white'),
    paint(hub.translate(x, y, PANEL_Z + 0.0195), 'bezel'),
  ]);
}

function yoke(x: number): Part {
  const w = 0.15;
  const y = -0.33;
  const z = PANEL_Z + 0.27;
  const horn: [number, number, number][] = [
    [x - w, y + 0.12, z + 0.01],
    [x - w - 0.005, y + 0.05, z],
    [x - w * 0.9, y - 0.02, z],
    [x - w * 0.45, y - 0.045, z],
    [x, y - 0.035, z],
    [x + w * 0.45, y - 0.045, z],
    [x + w * 0.9, y - 0.02, z],
    [x + w + 0.005, y + 0.05, z],
    [x + w, y + 0.12, z + 0.01],
  ];
  const shaft = new THREE.CylinderGeometry(0.014, 0.014, 0.3, 32, 8).rotateX(Math.PI / 2);
  return mergeGeometries([
    paint(tube(horn, 0.0145, 120, 20), 'grip'),
    paint(box(0.085, 0.055, 0.028, x, y - 0.03, z + 0.002, 8), 'grip'),
    paint(shaft.translate(x, y - 0.03, z - 0.14), 'metal'),
    paint(box(0.014, 0.024, 0.012, x - w - 0.004, y + 0.105, z + 0.02, 3), 'red'),
  ]);
}

function seat(x: number): Part {
  const cushion = new THREE.SphereGeometry(1, 48, 32)
    .scale(0.24, 0.085, 0.27)
    .translate(x, -0.62, 0.02);
  const back = new THREE.SphereGeometry(1, 48, 32).scale(0.23, 0.36, 0.07).rotateX(0.18);
  return mergeGeometries([
    paint(cushion, 'cloth'),
    paint(back.translate(x, -0.28, 0.32), 'cloth'),
    paint(
      tube(
        [
          [x - 0.2, -0.95, 0.22],
          [x - 0.2, -0.7, 0.2],
        ],
        0.012,
        12,
      ),
      'metal',
    ),
    paint(
      tube(
        [
          [x + 0.2, -0.95, 0.22],
          [x + 0.2, -0.7, 0.2],
        ],
        0.012,
        12,
      ),
      'metal',
    ),
  ]);
}

/**
 * A cabin made of simple shapes, seen from the left seat. The eye is at the origin, x to the
 * right, y up, -z ahead, in meters.
 */
export function buildCockpit(): Part[] {
  const out: Part[] = [];
  const cx = 0.3;
  const left = cx - 0.55;
  const right = cx + 0.55;

  const shape = new THREE.Shape();
  shape.moveTo(left, -0.62);
  shape.lineTo(right, -0.62);
  shape.lineTo(right, -0.26);
  shape.quadraticCurveTo(right - 0.02, -0.17, right - 0.14, -0.165);
  shape.lineTo(left + 0.14, -0.165);
  shape.quadraticCurveTo(left + 0.02, -0.17, left, -0.26);
  const panel = new THREE.ExtrudeGeometry(shape, {
    depth: 0.015,
    bevelSize: 0.004,
    bevelThickness: 0.004,
    bevelSegments: 3,
    curveSegments: 24,
  });
  out.push(paint(panel.translate(0, 0, PANEL_Z - 0.014), 'panel'));

  const shield = new THREE.CylinderGeometry(0.62, 0.62, 0.34, 96, 12, true, -0.98, 1.96);
  shield
    .rotateX(Math.PI / 2)
    .scale(1, 0.22, 1)
    .translate(cx, -0.29, PANEL_Z - 0.09);
  out.push(paint(shield, 'shield'));

  // Six main instruments in two rows, engine gauges at the left, radios in the middle.
  const r = 0.04;
  for (let k = 0; k < 6; k++) {
    const x = -0.095 + (k % 3) * 0.095;
    const y = k < 3 ? -0.235 : -0.33;
    out.push(mergeGeometries(gauge(x, y, r)));
    out.push(needle(x, y, r, 1.9 - k * 0.7));
  }
  for (let k = 0; k < 6; k++) {
    const x = -0.205 + (k % 2) * 0.05;
    const y = -0.225 - Math.floor(k / 2) * 0.055;
    out.push(mergeGeometries(gauge(x, y, 0.021)));
    out.push(needle(x, y, 0.021, 0.8 - k * 0.4));
  }
  for (let k = 0; k < 2; k++) {
    out.push(mergeGeometries(gauge(0.2, -0.235 - k * 0.095, r)));
    out.push(needle(0.2, -0.235 - k * 0.095, r, k * 1.3 - 0.4));
  }
  for (let k = 0; k < 6; k++) {
    const y = -0.2 - k * 0.052;
    const parts = [
      paint(box(0.165, 0.046, 0.02, 0.36, y, PANEL_Z + 0.02, 6), 'bezel'),
      paint(box(0.09, 0.024, 0.002, 0.355, y, PANEL_Z + 0.031, 2), 'dial'),
    ];
    for (const kx of [-0.068, 0.068]) {
      const knob = new THREE.CylinderGeometry(0.008, 0.0095, 0.018, 40, 6).rotateX(Math.PI / 2);
      parts.push(paint(knob.translate(0.36 + kx, y - 0.006, PANEL_Z + 0.04), 'grip'));
    }
    for (let b = 0; b < 6; b++) {
      parts.push(
        paint(box(0.009, 0.005, 0.004, 0.32 + b * 0.0145, y - 0.0175, PANEL_Z + 0.032, 2), 'metal'),
      );
    }
    out.push(mergeGeometries(parts));
  }
  // A row of switches, the three levers, and the right side of the panel.
  for (let k = 0; k < 12; k++) {
    const x = -0.2 + k * 0.034;
    const rocker = box(0.016, 0.026, 0.012, 0, 0, 0, 4).rotateX(k % 3 ? 0.25 : -0.25);
    out.push(
      mergeGeometries([
        paint(box(0.022, 0.034, 0.006, x, -0.46, PANEL_Z + 0.018, 3), 'bezel'),
        paint(rocker.translate(x, -0.46, PANEL_Z + 0.024), k === 0 ? 'red' : 'white'),
      ]),
    );
  }
  (['grip', 'metal', 'red'] as const).forEach((color, k) => {
    const x = 0.27 + k * 0.055;
    const rod = new THREE.CylinderGeometry(0.004, 0.004, 0.1, 20, 4).rotateX(Math.PI / 2);
    const knob = new THREE.SphereGeometry(0.017, 40, 28).scale(1, 1, 0.8);
    out.push(
      mergeGeometries([
        paint(rod.translate(x, -0.545, PANEL_Z + 0.06), 'metal'),
        paint(knob.translate(x, -0.545, PANEL_Z + 0.115), color),
      ]),
    );
  });
  out.push(paint(box(0.24, 0.16, 0.012, 0.64, -0.29, PANEL_Z + 0.017, 10), 'shield'));
  out.push(paint(box(0.24, 0.12, 0.012, 0.64, -0.46, PANEL_Z + 0.017, 10), 'panel'));
  out.push(yoke(0), yoke(cx * 2));

  // Windshield posts, door frames, roof, floor.
  const post = (s: number): [number, number, number][] => [
    [cx + s * 0.55, -0.2, -0.86],
    [cx + s * 0.53, 0.02, -0.66],
    [cx + s * 0.49, 0.22, -0.4],
    [cx + s * 0.47, 0.3, -0.22],
  ];
  out.push(
    paint(tube(post(-1), 0.022, 90, 18), 'trim'),
    paint(tube(post(1), 0.022, 90, 18), 'trim'),
  );
  for (const s of [-1, 1]) {
    const x = cx + s * 0.555;
    out.push(
      paint(
        tube(
          [
            [x, -0.22, -0.86],
            [x, -0.21, -0.4],
            [x, -0.21, 0.1],
            [x, -0.2, 0.6],
          ],
          0.024,
          80,
          16,
        ),
        'trim',
      ),
    );
    out.push(
      paint(
        tube(
          [
            [x, -0.2, 0.24],
            [x - s * 0.03, 0.06, 0.22],
            [x - s * 0.08, 0.3, 0.2],
          ],
          0.024,
          60,
          16,
        ),
        'trim',
      ),
    );
    out.push(paint(box(0.03, 0.62, 1.5, x + s * 0.012, -0.54, -0.12, 16), 'trim'));
    out.push(
      paint(
        tube(
          [
            [x - s * 0.03, -0.36, -0.35],
            [x - s * 0.07, -0.37, -0.2],
            [x - s * 0.03, -0.36, -0.05],
          ],
          0.012,
          60,
          14,
        ),
        'grip',
      ),
    );
  }
  const roof = new THREE.PlaneGeometry(1.0, 0.95, 48, 48).rotateX(Math.PI / 2);
  const p = roof.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setY(i, 0.34 - 0.16 * p.getX(i) ** 2);
  roof.computeVertexNormals();
  out.push(paint(roof.translate(cx, 0, 0.26), 'trim'));
  out.push(paint(box(1.12, 0.03, 1.7, cx, -0.98, -0.1, 12), 'floor'));
  out.push(paint(box(0.2, 0.2, 0.5, cx, -0.72, -0.5, 14), 'panel'));
  out.push(seat(0), seat(cx * 2));
  for (const s of [-1, 1]) {
    const v = new THREE.SphereGeometry(0.03, 48, 32).scale(1, 1, 0.6);
    out.push(paint(v.translate(cx + s * 0.44, 0.17, -0.3), 'grip'));
  }
  // Compass on the center of the windshield, and pedals.
  out.push(
    mergeGeometries([
      paint(new THREE.SphereGeometry(0.034, 56, 40).translate(cx, -0.06, -0.7), 'bezel'),
      paint(
        tube(
          [
            [cx, -0.16, -0.76],
            [cx, -0.09, -0.71],
          ],
          0.007,
          20,
          12,
        ),
        'metal',
      ),
    ]),
  );
  for (let k = 0; k < 4; k++) {
    const x = [-0.09, 0.09, 0.51, 0.69][k]!;
    out.push(paint(box(0.08, 0.12, 0.02, x, -0.86, -0.86, 10), 'metal'));
  }
  return out;
}
