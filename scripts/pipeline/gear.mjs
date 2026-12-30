// Makes the vehicles, the small gear and the people on the aprons for the shared pack, out of free models of
// tevy.dev (CC0) and some shapes of our own:
//   node gear.mjs <folder of the models> <built>/assets-core/gear
// gear.webp: squares of 1024 pixels, one below the other; the last channel is how shiny a surface is, on people
// where their skin is. gear.mesh: length of the list, the list as JSON, then packed (deflate) for each shape and level its corners
// (place as 4 numbers of 16 bits in 1/1024 m, the last one says how it moves; direction and square as 4 bytes;
// place in the square as 2 numbers of 16 bits; color and look as 4 bytes; people also bones and weights) and faces;
// at the end the movements of people: for each picture and bone 3 rows of 4 numbers.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const SIZE = 1024;
/** What the shader makes of a surface. */
const PAINT = 0;
const GLASS = 1;
const LAMP = 2;
const RED = 3;
const BEACON = 4;
const METAL = 5;
const RUBBER = 6;
/** How a corner moves: with a wheel, up with the load, as legs below the load, as a stair, as a belt,
 * and what is small while somebody puts it down. */
const WHEEL = 1;
const LOAD = 2;
const LEGS = 3;
const STAIR = 4;
const BELT = 5;
const SMALL = 6;
const PICTURE_NONE = 127;

const LOOK = {
  glass: [22, 28, 32, GLASS],
  mirror: [170, 176, 180, METAL],
  lamp: [255, 246, 226, LAMP],
  red: [170, 18, 14, RED],
  beacon: [255, 150, 24, BEACON],
  chrome: [190, 192, 194, METAL],
  tyre: [27, 27, 28, RUBBER],
  rim: [96, 97, 98, PAINT],
  bolt: [110, 108, 104, METAL],
  screen: [40, 90, 100, PAINT],
};

const [from, to] = process.argv.slice(2);

// -------------------------------------------------------------------------------------------------
// The pictures inside the models.

globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
THREE.ImageBitmapLoader.prototype.load = (_, done) => done({ width: 1, height: 1 });
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
loader.setKTX2Loader({ load: (_, done) => done(new THREE.Texture()) });

const basisFolder = path.resolve('node_modules/three/examples/jsm/libs/basis');
const basis = await (async () => {
  const module = { exports: {} };
  const code = readFileSync(path.join(basisFolder, 'basis_transcoder.js'), 'utf8');
  new Function('module', 'exports', 'require', '__dirname', '__filename', code)(
    ...[
      module,
      module.exports,
      createRequire(import.meta.url),
      basisFolder,
      path.join(basisFolder, 'basis_transcoder.js'),
    ],
  );
  const wasmBinary = readFileSync(path.join(basisFolder, 'basis_transcoder.wasm'));
  const made = await module.exports({ wasmBinary });
  made.initializeBasis();
  return { made };
})();

/** One picture of a model as plain pixels, 4 bytes each. */
function pictureOf(file, name) {
  const b = readFileSync(file);
  const n = b.readUInt32LE(12);
  const list = JSON.parse(b.subarray(20, 20 + n));
  const image = list.images.find((i) => name.test(i.name));
  const view = list.bufferViews[image.bufferView];
  const at = 28 + n + (view.byteOffset ?? 0);
  const k = new basis.made.KTX2File(new Uint8Array(b.subarray(at, at + view.byteLength)));
  k.startTranscoding();
  const RGBA = 13;
  const data = new Uint8Array(k.getImageTranscodedSizeInBytes(0, 0, 0, RGBA));
  k.transcodeImage(data, 0, 0, 0, RGBA, 0, -1, -1);
  const [width, height] = [k.getWidth(), k.getHeight()];
  k.close();
  k.delete();
  return { data, width, height };
}

const squares = [];
/** Pixels of a square that some surface uses. */
const used = [];
function square() {
  squares.push(new Uint8Array(SIZE * SIZE * 4));
  used.push(new Uint8Array(SIZE * SIZE));
  return squares.length - 1;
}
async function lay(where, x0, y0, size, color, extra) {
  const own = await sharp(color.data, {
    raw: { width: color.width, height: color.height, channels: 4 },
  })
    .resize(size, size)
    .raw()
    .toBuffer();
  const more =
    extra.width &&
    (await sharp(extra.data, { raw: { width: extra.width, height: extra.height, channels: 4 } })
      .resize(size, size)
      .raw()
      .toBuffer());
  const out = squares[where];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = 4 * (y * size + x);
      const q = 4 * ((y + y0) * SIZE + x + x0);
      for (let c = 0; c < 3; c++) out[q + c] = own[p + c];
      out[q + 3] = more ? 255 - more[p + 1] : extra(own[p], own[p + 1], own[p + 2]);
    }
  }
}

/** Marks the pixels below a triangle, with one more around it. */
function mark(where, uv) {
  const [a, b, c] = uv.map(([u, v]) => [u * SIZE - 0.5, v * SIZE - 0.5]);
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const low = [0, 1].map((k) => Math.max(0, Math.floor(Math.min(a[k], b[k], c[k])) - 1));
  const high = [0, 1].map((k) => Math.min(SIZE - 1, Math.ceil(Math.max(a[k], b[k], c[k])) + 1));
  const sides = [
    [a, b],
    [b, c],
    [c, a],
  ].map(([p, q]) => {
    const s = Math.sign(area) || 1;
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [(-s * (q[1] - p[1])) / long, (s * (q[0] - p[0])) / long, p];
  });
  for (let y = low[1]; y <= high[1]; y++)
    for (let x = low[0]; x <= high[0]; x++)
      if (sides.every(([nx, ny, p]) => (x - p[0]) * nx + (y - p[1]) * ny > -0.75))
        used[where][y * SIZE + x] = 1;
}

/** Fills what nobody uses with the nearest color, or smaller pictures would mix black into the paint. */
function spread(where) {
  const [px, on] = [squares[where], used[where]];
  let ring = [];
  for (let k = 0; k < on.length; k++) if (on[k]) ring.push(k);
  while (ring.length) {
    const next = [];
    for (const k of ring) {
      const x = k % SIZE;
      for (const q of [x ? k - 1 : -1, x < SIZE - 1 ? k + 1 : -1, k - SIZE, k + SIZE]) {
        if (q < 0 || q >= on.length || on[q]) continue;
        on[q] = 1;
        px.copyWithin(4 * q, 4 * k, 4 * k + 4);
        next.push(q);
      }
    }
    ring = next;
  }
}

// -------------------------------------------------------------------------------------------------
// Shapes.

class Shape {
  places = [];
  normals = [];
  uvs = [];
  colors = [];
  /** How each corner moves and its square. */
  parts = [];
  squares = [];
  bones = [];
  weights = [];
  faces = [];

  corner(p, n, uv, color, part = 0, where = PICTURE_NONE) {
    this.places.push(...p);
    this.normals.push(...n);
    this.uvs.push(...uv);
    this.colors.push(...color);
    this.parts.push(part);
    this.squares.push(where);
    return this.parts.length - 1;
  }
  /** A flat surface. `hint` is given on to corners that move. */
  quad(ps, color, part = 0, hint = [0, 0]) {
    const [a, b, , d] = ps.map((p) => new THREE.Vector3(...p));
    const n = b.clone().sub(a).cross(d.sub(a)).normalize().toArray();
    const k = ps.map((p) => this.corner(p, n, hint, color, part));
    this.faces.push(k[0], k[1], k[2], k[0], k[2], k[3]);
  }
  box([x, y, z], [w, h, d], color, part = 0, hint = [0, 0]) {
    const [a, b, c, e, f, g] = [x - w / 2, x + w / 2, y, y + h, z - d / 2, z + d / 2];
    const q = (...p) => this.quad(p, color, part, hint);
    q([a, c, g], [b, c, g], [b, e, g], [a, e, g]);
    q([b, c, f], [a, c, f], [a, e, f], [b, e, f]);
    q([b, c, g], [b, c, f], [b, e, f], [b, e, g]);
    q([a, c, f], [a, c, g], [a, e, g], [a, e, f]);
    q([a, e, g], [b, e, g], [b, e, f], [a, e, f]);
    q([a, c, f], [b, c, f], [b, c, g], [a, c, g]);
  }
  /** A round bar from one place to another, with its ends. */
  bar(a, b, r, color, part = 0, hint = [0, 0], r1 = r, n = 10) {
    const [p, q] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
    const way = q.clone().sub(p).normalize();
    const side = new THREE.Vector3(Math.abs(way.y) > 0.9 ? 1 : 0, Math.abs(way.y) > 0.9 ? 0 : 1, 0)
      .cross(way)
      .normalize();
    const up = way.clone().cross(side);
    const rim = Array.from({ length: n + 1 }, (_, k) => {
      const t = (k / n) * Math.PI * 2;
      return side.clone().multiplyScalar(Math.cos(t)).addScaledVector(up, Math.sin(t));
    });
    const at = (m, d, s) => m.clone().addScaledVector(d, s).toArray();
    const rows = rim.map((d) => [
      this.corner(at(p, d, r), d.toArray(), hint, color, part),
      this.corner(at(q, d, r1), d.toArray(), hint, color, part),
    ]);
    for (let k = 0; k < n; k++) {
      const [[i, j], [l, m]] = [rows[k], rows[k + 1]];
      this.faces.push(i, l, m, i, m, j);
    }
    for (const [m, s, size] of [
      [p, -1, r],
      [q, 1, r1],
    ]) {
      const d = way.clone().multiplyScalar(s).toArray();
      const middle = this.corner(m.toArray(), d, hint, color, part);
      const ring = rim.map((e) => this.corner(at(m, e, size), d, hint, color, part));
      for (let k = 0; k < n; k++)
        this.faces.push(middle, ring[s > 0 ? k : k + 1], ring[s > 0 ? k + 1 : k]);
    }
  }
  /** A wheel that rolls: tire and rim. */
  wheel(x, z, r, wide) {
    const hint = rolling(r, z);
    this.bar([x - wide / 2, r, z], [x + wide / 2, r, z], r, LOOK.tyre, WHEEL, hint, r, 18);
    const s = Math.sign(x);
    this.bar(
      ...[[x, r, z], [x + s * (wide / 2 + 0.012), r, z], r * 0.6, [188, 190, 190, PAINT]],
      ...[WHEEL, hint, r * 0.5, 12],
    );
    for (let k = 0; k < 5; k++) {
      const t = (k / 5) * 2 * Math.PI;
      const at = [r + Math.cos(t) * r * 0.36, z + Math.sin(t) * r * 0.36];
      const out = x + s * (wide / 2 + 0.01);
      this.bar([out, ...at], [out + s * 0.03, ...at], 0.03, LOOK.bolt, WHEEL, hint, 0.03, 5);
    }
  }
}
/** Middle of a wheel, as the shader reads it from the place in the picture. */
const rolling = (y, z) => [y / 32 + 0.5, z / 32 + 0.5];

/** Takes a model apart. `keep` says what belongs to the shape and how it moves, or null. */
function take(shape, scene, where, part, keep, shift = [0, 0, 0]) {
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const names = [];
    for (let n = o; n; n = n.parent) names.push(n.name);
    const all = keep(names);
    if (all === null) return;
    const textured = /_body\d|_lod\d/.test(o.material.name);
    const look = LOOK[o.material.name];
    if (!textured && !look) throw new Error(`No color for ${o.material.name}`);
    const wheel = o.material.name === 'tyre' || o.material.name === 'rim';
    const p = o.geometry.getAttribute('position');
    const n = o.geometry.getAttribute('normal');
    const uv = o.geometry.getAttribute('uv');
    const turn = new THREE.Matrix3().getNormalMatrix(o.matrixWorld);
    const box = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
    const hint = rolling(box.y + shift[1], box.z + shift[2]);
    const index = o.geometry.getIndex();
    const known = new Map();
    const v = new THREE.Vector3();
    const at = (k) => v.fromBufferAttribute(p, k).applyMatrix4(o.matrixWorld).toArray();
    for (let f = 0; f < index.count; f += 3) {
      const three = [0, 1, 2].map((k) => index.getX(f + k));
      const places = three.map(at);
      const middle = [0, 1, 2].map((c) => (places[0][c] + places[1][c] + places[2][c]) / 3);
      if (!part(middle, names)) continue;
      const uvs = three.map((k) => {
        if (!textured) return hint;
        const [x0, y0, size] = where.at;
        return [
          (x0 + THREE.MathUtils.clamp(uv.getX(k), 0, 1) * size) / SIZE,
          (y0 + THREE.MathUtils.clamp(uv.getY(k), 0, 1) * size) / SIZE,
        ];
      });
      if (textured) mark(where.square, uvs);
      three.forEach((k, i) => {
        if (!known.has(k)) {
          const place = places[i].map((c, j) => c + shift[j]);
          const dir = v.fromBufferAttribute(n, k).applyMatrix3(turn).normalize().toArray();
          const color = textured ? [255, 255, 255, PAINT] : look;
          known.set(
            k,
            shape.corner(
              ...[place, dir, uvs[i], color, wheel ? WHEEL : all],
              textured ? where.square : PICTURE_NONE,
            ),
          );
        }
        shape.faces.push(known.get(k));
      });
    }
  });
  return shape;
}

const everything = () => true;
const colorAt = (where, u, v) => {
  const x = Math.min(SIZE - 1, Math.max(0, Math.round(u * SIZE - 0.5)));
  const y = Math.min(SIZE - 1, Math.max(0, Math.round(v * SIZE - 0.5)));
  return [...squares[where].subarray(4 * (y * SIZE + x), 4 * (y * SIZE + x) + 3)];
};
/** The same shape without pictures: each corner has the color that lies there. */
function plain(s) {
  const out = new Shape();
  Object.assign(out, { ...s, colors: [...s.colors], squares: s.squares.map(() => PICTURE_NONE) });
  s.squares.forEach((where, k) => {
    if (where === PICTURE_NONE) return;
    const c = colorAt(where, s.uvs[2 * k], s.uvs[2 * k + 1]);
    for (let i = 0; i < 3; i++) out.colors[4 * k + i] = c[i];
  });
  return out;
}

await MeshoptSimplifier.ready;
/** Far away only a few triangles are left. Every face gets one color, that of its middle. */
function simple(s, triangles) {
  // Faces keep their color: corners are joined only by place while the shape gets simpler.
  const flat = plain(s);
  const keys = new Map();
  const places = [];
  const source = [];
  const faces = flat.faces.map((k) => {
    const p = flat.places.slice(3 * k, 3 * k + 3);
    const c = flat.colors.slice(4 * k, 4 * k + 4).map((q) => q >> 5);
    const key = [...p.map((q) => Math.round(q * 200)), ...c, flat.parts[k]].join();
    if (!keys.has(key)) {
      keys.set(key, places.length / 3);
      places.push(...p);
      source.push(k);
    }
    return keys.get(key);
  });
  const attributes = new Float32Array(
    source.flatMap((k) => flat.colors.slice(4 * k, 4 * k + 3).map((c) => c / 255)),
  );
  const [index] = MeshoptSimplifier.simplifyWithAttributes(
    ...[new Uint32Array(faces), new Float32Array(places), 3, attributes, 3, [0.4, 0.4, 0.4]],
    ...[null, 3 * triangles, 1, ['Permissive', 'Prune']],
  );
  const out = new Shape();
  for (let f = 0; f < index.length; f += 3) {
    const three = [0, 1, 2].map((k) => source[index[f + k]]);
    const [a, b, c] = three.map((k) => new THREE.Vector3(...flat.places.slice(3 * k, 3 * k + 3)));
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    if (!n.lengthSq()) continue;
    const place = [a, b, c].map((p) => p.toArray());
    three.forEach((k, i) =>
      out.faces.push(
        out.corner(
          ...[place[i], n.toArray(), flat.uvs.slice(2 * k, 2 * k + 2)],
          ...[flat.colors.slice(4 * k, 4 * k + 4), flat.parts[k]],
        ),
      ),
    );
  }
  return out;
}

// -------------------------------------------------------------------------------------------------
// Vehicles.

const load = async (name, level) => {
  const file = readFileSync(path.join(from, name, `v1-lod${level}.glb`));
  return loader.parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.length), '');
};
const MODELS = ['baggage-tractor', 'pushback-tug', 'fuel-truck', 'airstair-truck'];
const small = square();
const scenes = {};
for (const [k, name] of MODELS.entries()) {
  const file = (level) => path.join(from, name, `v1-lod${level}.glb`);
  const own = square();
  await lay(own, 0, 0, SIZE, pictureOf(file(1), /^col/), pictureOf(file(1), /^rough/));
  const at = [(k % 2) * 512, (k >> 1) * 512, 512];
  await lay(small, ...at, pictureOf(file(2), /low_color/), pictureOf(file(2), /low_rough/));
  scenes[name] = [
    { scene: (await load(name, 1)).scene, where: { square: own, at: [0, 0, SIZE] } },
    { scene: (await load(name, 2)).scene, where: { square: small, at } },
  ];
}

const shapes = [];
const two = (name, f) => scenes[name].map(({ scene, where }) => f(new Shape(), scene, where));
const vehicle = (name, far, levels) => shapes.push({ name, far, levels });

vehicle(
  'tractor',
  130,
  two('baggage-tractor', (s, scene, where) =>
    take(s, scene, where, everything, (n) =>
      n.some((q) => /^(cart|drawbar)_/.test(q)) ? null : 0,
    ),
  ),
);
vehicle(
  'cart',
  90,
  two('baggage-tractor', (s, scene, where) =>
    take(s, scene, where, everything, (n) => (n.includes('cart_1') ? 0 : null), [0, 0, 3.25]),
  ),
);
vehicle(
  'tug',
  150,
  two('pushback-tug', (s, scene, where) => take(s, scene, where, everything, () => 0)),
);
vehicle(
  'fuel',
  220,
  two('fuel-truck', (s, scene, where) => take(s, scene, where, everything, () => 0)),
);
vehicle(
  'stairs',
  260,
  two('airstair-truck', (s, scene, where) =>
    take(s, scene, where, everything, (n) =>
      n.some((q) => /^stair($|_ram_._rod)/.test(q)) ? STAIR : 0,
    ),
  ),
);

// A truck for food: cab and chassis of the fuel truck below a box that goes up on crossed legs.
const WHITE = [232, 233, 230, PAINT];
const STEEL = [118, 122, 126, METAL];
const DARK = [44, 47, 51, PAINT];
const YELLOW = [232, 172, 26, PAINT];
vehicle(
  'food',
  200,
  two('fuel-truck', (s, scene, where) => {
    const legs = /^(hose_reel|lift_)/;
    take(
      ...[s, scene, where],
      ([, y, z]) => (z > 2.72 && y < 3.6) || (y < 1.12 && z > -4.3),
      (n) => (n.some((q) => legs.test(q)) ? null : 0),
    );
    s.box([0, 1.0, -0.75], [2.2, 0.14, 6.8], STEEL);
    // The box, with ribs, doors, a band of color and a platform over the cab.
    const [w, h, long, y, z] = [2.44, 2.25, 6.5, 1.42, -0.86];
    s.box([0, y, z], [w, h, long], WHITE, LOAD);
    for (const x of [-1, 1]) {
      const side = x * (w / 2);
      s.box([side, y + 0.42, z], [0.02, 0.34, long - 0.02], [36, 78, 132, PAINT], LOAD);
      for (const at of [y + 0.02, y + h - 0.1])
        s.box([side, at, z], [0.05, 0.1, long + 0.04], STEEL, LOAD);
      for (let k = 0; k <= 6; k++)
        s.box([side, y, z - long / 2 + (k * long) / 6], [0.05, h, 0.06], STEEL, LOAD);
      s.box([x * 1.1, y - 0.16, z], [0.12, 0.16, long], STEEL, LOAD);
      // Rails and the posts of the platform.
      for (const up of [0.55, 1.05])
        s.bar(
          [x * 1.12, y + up, 2.4],
          [x * 1.12, y + up, 4.7],
          0.022,
          YELLOW,
          LOAD,
          [0, 0],
          0.022,
          6,
        );
      for (const at of [2.5, 3.6, 4.68])
        s.bar(
          [x * 1.12, y + 0.3, at],
          [x * 1.12, y + 1.05, at],
          0.022,
          YELLOW,
          LOAD,
          [0, 0],
          0.022,
          6,
        );
      // Crossed legs: their feet stay, their tops go up with the box.
      const hint = [1.14 / 8, 0];
      for (const d of [-1, 1]) {
        const [a, b] = [z - d * 2.3, z + d * 2.3];
        const thick = 0.075;
        const inner = x * (0.86 + d * 0.05);
        s.quad(
          [
            [inner, 1.14, a - thick],
            [inner, 1.14, a + thick],
            [inner, 1.38, b + thick],
            [inner, 1.38, b - thick],
          ],
          ...[STEEL, LEGS, hint],
        );
      }
    }
    s.box([0, y + 0.24, 3.5], [2.3, 0.08, 2.4], STEEL, LOAD);
    s.box([0, y + 0.12, z + long / 2 + 0.02], [1.7, 2.0, 0.04], DARK, LOAD);
    s.box([0, y + 0.1, z - long / 2 - 0.02], [2.1, 2.05, 0.04], [206, 208, 206, PAINT], LOAD);
    s.box([0, y + 0.1, z - long / 2 - 0.045], [0.03, 2.05, 0.03], DARK, LOAD);
    return s;
  }),
);

// A belt that brings bags up to the hold.
{
  const s = new Shape();
  s.box([0, 0.42, -0.2], [1.5, 0.42, 5.6], YELLOW);
  s.box([0, 0.34, -0.2], [1.2, 0.1, 5.4], DARK);
  for (const x of [-0.72, 0.72]) for (const z of [-2.1, 1.7]) s.wheel(x, z, 0.36, 0.24);
  // Where the driver sits: seat, wheel, panel, guard.
  s.box([-0.98, 0.42, -1.5], [0.6, 0.12, 1.7], YELLOW);
  s.box([-0.98, 0.54, -2.0], [0.5, 0.34, 0.5], DARK);
  s.box([-0.98, 0.88, -2.24], [0.5, 0.5, 0.1], DARK);
  s.box([-0.98, 0.54, -0.86], [0.5, 0.62, 0.24], [206, 208, 204, PAINT]);
  s.bar([-0.98, 1.1, -1.02], [-0.98, 1.22, -1.16], 0.18, DARK, 0, [0, 0], 0.18, 14);
  for (const z of [-2.32, -0.74])
    s.bar([-1.25, 0.54, z], [-1.25, 2.02, z], 0.03, DARK, 0, [0, 0], 0.03, 6);
  s.box([-0.98, 2.0, -1.53], [0.62, 0.05, 1.7], WHITE);
  s.bar([-0.98, 2.05, -1.53], [-0.98, 2.2, -1.53], 0.06, LOOK.beacon, 0, [0, 0], 0.05, 8);
  for (const x of [-0.5, 0.5]) s.box([x, 0.56, 2.62], [0.2, 0.14, 0.04], LOOK.lamp);
  for (const x of [-0.6, 0.6]) s.box([x, 0.6, -3.02], [0.16, 0.12, 0.04], LOOK.red);
  // The belt itself lies level here; the shader lifts its far end.
  const [low, z0, z1] = [0.92, -3.5, 3.9];
  for (const x of [-0.47, 0.47])
    s.box([x, low, (z0 + z1) / 2], [0.09, 0.26, z1 - z0], YELLOW, BELT);
  const parts = 26;
  for (let k = 0; k < parts; k++) {
    const [a, b] = [z0 + ((z1 - z0) * k) / parts, z0 + ((z1 - z0) * (k + 1)) / parts];
    const color = k % 2 ? [30, 30, 32, RUBBER] : [40, 40, 42, RUBBER];
    s.quad(
      [
        [-0.43, low + 0.2, b],
        [0.43, low + 0.2, b],
        [0.43, low + 0.2, a],
        [-0.43, low + 0.2, a],
      ],
      color,
      BELT,
    );
    s.quad(
      [
        [-0.43, low + 0.02, a],
        [0.43, low + 0.02, a],
        [0.43, low + 0.02, b],
        [-0.43, low + 0.02, b],
      ],
      DARK,
      BELT,
    );
  }
  for (const z of [z0, z1])
    s.bar([-0.5, low + 0.11, z], [0.5, low + 0.11, z], 0.1, LOOK.tyre, BELT, [0, 0], 0.1, 12);
  s.box([0, low + 0.05, z1 + 0.13], [1.0, 0.2, 0.1], LOOK.tyre, BELT);
  for (const x of [-0.52]) {
    s.bar([x, low + 0.95, -1.6], [x, low + 0.95, 3.6], 0.02, WHITE, BELT, [0, 0], 0.02, 6);
    for (const z of [-1.6, 0.1, 1.8, 3.6])
      s.bar([x, low + 0.2, z], [x, low + 0.95, z], 0.02, WHITE, BELT, [0, 0], 0.02, 6);
  }
  for (const x of [-0.3, 0.3])
    s.bar([x, 0.8, -0.6], [x, low + 0.02, 1.4], 0.045, LOOK.chrome, BELT, [0, 0], 0.045, 8);
  // Bags on their way.
  const bags = [
    [52, 40, 38],
    [30, 44, 80],
    [122, 40, 44],
    [30, 32, 36],
    [92, 84, 66],
  ];
  [-2.3, -0.7, 0.5, 2.1].forEach((z, k) => {
    const c = [...bags[k % 5], PAINT];
    const [w, h, d] = [0.42 + 0.06 * (k % 2), 0.26 + 0.07 * (k % 3), 0.66];
    s.box([0.05 * (k % 3) - 0.05, low + 0.21, z], [w, h, d], c, BELT);
    s.box([0.05 * (k % 3) - 0.05, low + 0.21 + h, z], [0.05, 0.03, 0.26], DARK, BELT);
  });
  vehicle('belt', 170, [s, s]);
}

// A cart that gives power to a parked aircraft.
{
  const s = new Shape();
  s.box([0, 0.42, 0], [1.5, 1.35, 2.7], [214, 216, 210, PAINT]);
  s.box([0, 1.77, 0], [1.56, 0.06, 2.76], DARK);
  s.box([0, 0.34, 0], [1.3, 0.1, 2.9], DARK);
  for (const x of [-1, 1]) {
    for (let k = 0; k < 7; k++) s.box([x * 0.755, 1.0 + k * 0.09, -0.62], [0.02, 0.045, 1.0], DARK);
    s.box([x * 0.755, 0.6, 0.6], [0.02, 0.95, 0.95], [196, 198, 192, PAINT]);
    s.box([x * 0.77, 1.05, 0.95], [0.03, 0.12, 0.05], LOOK.bolt);
    s.box([x * 0.757, 0.48, 0], [0.02, 0.1, 2.68], YELLOW);
  }
  s.box([0, 0.95, 1.36], [1.1, 0.62, 0.03], DARK);
  for (const x of [-0.35, -0.1, 0.15])
    s.bar([x, 1.36, 1.37], [x, 1.36, 1.4], 0.07, [220, 222, 216, PAINT], 0, [0, 0], 0.07, 12);
  s.box([0.38, 1.3, 1.39], [0.12, 0.12, 0.03], [190, 30, 24, PAINT]);
  s.bar([-0.5, 1.83, -1.1], [-0.5, 2.06, -1.1], 0.06, STEEL, 0, [0, 0], 0.06, 10);
  for (const x of [-0.68, 0.68]) for (const z of [-0.9, 0.9]) s.wheel(x, z, 0.29, 0.18);
  s.bar([0, 0.4, 1.4], [0, 0.34, 2.35], 0.045, YELLOW, 0, [0, 0], 0.045, 8);
  s.bar([-0.09, 0.34, 2.42], [0.09, 0.34, 2.42], 0.07, STEEL, 0, [0, 0], 0.07, 10);
  // Its cable, wound up on the side.
  for (let k = 0; k < 14; k++) {
    const p = (t) => [0.84, 0.86 + 0.26 * Math.cos(t), 0.1 + 0.26 * Math.sin(t)];
    s.bar(
      p((k / 14) * 2 * Math.PI),
      p(((k + 1) / 14) * 2 * Math.PI),
      0.035,
      LOOK.tyre,
      0,
      [0, 0],
      0.035,
      6,
    );
  }
  vehicle('power', 110, [s, s]);
}

// A mobile tower with four lamps for dark places.
{
  const s = new Shape();
  s.box([0, 0.5, -0.1], [1.1, 0.95, 1.7], YELLOW);
  s.box([0, 1.45, -0.1], [1.16, 0.06, 1.76], DARK);
  s.box([0, 0.4, 0], [1.2, 0.1, 2.3], DARK);
  for (const x of [-1, 1]) {
    for (let k = 0; k < 5; k++) s.box([x * 0.555, 0.72 + k * 0.1, -0.35], [0.02, 0.05, 0.8], DARK);
    s.box([x * 0.555, 0.7, 0.45], [0.02, 0.6, 0.5], [206, 150, 24, PAINT]);
    s.wheel(x * 0.72, -0.1, 0.32, 0.2);
    // Feet to both sides.
    for (const z of [-0.95, 0.95]) {
      s.bar([x * 0.4, 0.46, z], [x * 1.05, 0.46, z], 0.035, STEEL, 0, [0, 0], 0.035, 6);
      s.bar([x * 1.02, 0.02, z], [x * 1.02, 0.62, z], 0.03, STEEL, 0, [0, 0], 0.03, 6);
      s.box([x * 1.02, 0, z], [0.2, 0.03, 0.2], STEEL);
    }
  }
  s.bar([0, 0.42, 1.1], [0, 0.36, 2.05], 0.04, STEEL, 0, [0, 0], 0.04, 8);
  // The mast in three parts, and its lamps, which look ahead and down.
  s.bar([0, 0.5, 0.86], [0, 3, 0.86], 0.075, STEEL, 0, [0, 0], 0.075, 8);
  s.bar([0, 3, 0.86], [0, 5.2, 0.86], 0.058, STEEL, 0, [0, 0], 0.058, 8);
  s.bar([0, 5.2, 0.86], [0, 7.1, 0.86], 0.042, STEEL, 0, [0, 0], 0.042, 8);
  s.bar([-0.8, 7.1, 0.86], [0.8, 7.1, 0.86], 0.035, STEEL, 0, [0, 0], 0.035, 8);
  for (const x of [-0.62, 0.62])
    for (const y of [6.86, 7.24]) {
      s.box([x, y, 0.96], [0.42, 0.28, 0.12], DARK);
      s.box([x, y + 0.03, 1.025], [0.36, 0.22, 0.02], LOOK.lamp);
    }
  vehicle('tower', 90, [s, s]);
}

{
  const s = new Shape();
  const orange = [236, 84, 22, PAINT];
  s.box([0, 0, 0], [0.4, 0.035, 0.4], [34, 34, 36, RUBBER]);
  s.bar([0, 0.03, 0], [0, 0.26, 0], 0.145, orange, 0, [0, 0], 0.107, 14);
  s.bar([0, 0.26, 0], [0, 0.4, 0], 0.107, [240, 240, 236, PAINT], 0, [0, 0], 0.083, 14);
  s.bar([0, 0.4, 0], [0, 0.71, 0], 0.083, orange, 0, [0, 0], 0.03, 14);
  s.parts.fill(SMALL);
  vehicle('cone', 16, [s]);
}
{
  const s = new Shape();
  for (const z of [-0.5, 0.5]) {
    for (const d of [-1, 1]) {
      const p = [
        [-0.3, 0, z],
        [0.3, 0, z],
        [0.3, 0.17, z + d * 0.07],
        [-0.3, 0.17, z + d * 0.07],
      ];
      s.quad(d > 0 ? [...p].reverse() : p, YELLOW);
      const q = [
        [-0.3, 0, z + d * 0.16],
        [0.3, 0, z + d * 0.16],
        [0.3, 0.17, z + d * 0.07],
        [-0.3, 0.17, z + d * 0.07],
      ];
      s.quad(d > 0 ? q : [...q].reverse(), YELLOW);
    }
  }
  s.bar([0.32, 0.03, -0.5], [0.32, 0.03, 0.5], 0.015, [60, 60, 62, RUBBER], 0, [0, 0], 0.015, 5);
  s.parts.fill(SMALL);
  vehicle('chock', 12, [s]);
}

// -------------------------------------------------------------------------------------------------
// People: their bones move in the shader.

const person = square();
const isSkin = (r, g, b) => r > 95 && r - b > 45 && g < r * 0.8 && g > b;
await lay(
  person,
  0,
  0,
  SIZE,
  pictureOf(path.join(from, 'road-worker', 'v1-lod1.glb'), /color1/),
  (r, g, b) => (isSkin(r, g, b) ? 255 : 0),
);
const CLIPS = ['idle', 'look_around', 'walk', 'wave'];
const PER_SECOND = 12;
const frames = [];
const clips = {};
const persons = [];
for (const level of [1, 2]) {
  const { scene, animations } = await load('road-worker', level);
  scene.updateMatrixWorld(true);
  const mesh = scene.getObjectByProperty('isSkinnedMesh', true);
  const { bones, boneInverses } = mesh.skeleton;
  // At rest all bones agree; what is left is how the numbers of the file become meters.
  const rest = bones.map((b, k) =>
    b.matrixWorld.clone().multiply(boneInverses[k]).multiply(mesh.bindMatrix),
  );
  const off = Math.max(
    ...rest.flatMap((m) => m.elements.map((e, i) => Math.abs(e - rest[0].elements[i]))),
  );
  if (off > 0.002) throw new Error(`The bones do not agree at rest: ${off}`);
  if (level === 1) {
    const mixer = new THREE.AnimationMixer(scene);
    for (const name of CLIPS) {
      const clip = animations.find((a) => a.name === name);
      const count = Math.round(clip.duration * PER_SECOND);
      clips[name] = { from: frames.length, count, seconds: clip.duration };
      const action = mixer.clipAction(clip).play();
      for (let f = 0; f < count; f++) {
        mixer.setTime((f / count) * clip.duration);
        scene.updateMatrixWorld(true);
        const back = rest.map((m) => m.clone().invert());
        frames.push(
          bones.map((b, k) =>
            b.matrixWorld
              .clone()
              .multiply(boneInverses[k])
              .multiply(mesh.bindMatrix)
              .multiply(back[k]),
          ),
        );
      }
      action.stop();
      mixer.uncacheClip(clip);
    }
  }
  const s = new Shape();
  const g = mesh.geometry;
  const [p, n, uv, joint, weight] = ['position', 'normal', 'uv', 'skinIndex', 'skinWeight'].map(
    (q) => g.getAttribute(q),
  );
  const turn = new THREE.Matrix3().getNormalMatrix(rest[0]);
  const v = new THREE.Vector3();
  const other = level === 2 && pictureOf(path.join(from, 'road-worker', 'v1-lod2.glb'), /color2/);
  for (let k = 0; k < p.count; k++) {
    const place = v.fromBufferAttribute(p, k).applyMatrix4(rest[0]).toArray();
    const dir = v.fromBufferAttribute(n, k).applyMatrix3(turn).normalize().toArray();
    const at = [uv.getX(k), uv.getY(k)];
    let color = [255, 255, 255, PAINT];
    if (other) {
      const [x, y] = at.map((q, i) =>
        Math.min(511, Math.max(0, Math.round(q * [other.width, other.height][i] - 0.5))),
      );
      const c = other.data.subarray(4 * (y * other.width + x), 4 * (y * other.width + x) + 3);
      // The look 1 stands for skin.
      color = [...c, isSkin(...c) ? 1 : 0];
    }
    s.corner(place, dir, at, color, 0, other ? PICTURE_NONE : person);
    s.bones.push(joint.getX(k), joint.getY(k), joint.getZ(k), joint.getW(k));
    const w = [weight.getX(k), weight.getY(k), weight.getZ(k), weight.getW(k)];
    const sum = w[0] + w[1] + w[2] + w[3];
    const bytes = w.map((q) => Math.round((q / sum) * 255));
    bytes[0] += 255 - bytes.reduce((a, b) => a + b, 0);
    s.weights.push(...bytes);
  }
  s.faces.push(...g.getIndex().array);
  if (!other)
    for (let f = 0; f < s.faces.length; f += 3)
      mark(
        person,
        [0, 1, 2].map((k) => s.uvs.slice(2 * s.faces[f + k], 2 * s.faces[f + k] + 2)),
      );
  persons.push(s);
}
shapes.push({ name: 'person', far: 0, levels: persons });

// -------------------------------------------------------------------------------------------------
// The files.

squares.forEach((_, k) => spread(k));
const list = [];
const data = [];
const note = [];
for (const { name, far, levels } of shapes) {
  const all = far ? [...levels, simple(levels.at(-1), far)] : levels;
  const box = new THREE.Box3().setFromArray(all[0].places);
  const of = [];
  for (const s of all) {
    const n = s.parts.length;
    if (n > 65535) throw new Error(`${name} has too many corners`);
    const place = new Int16Array(4 * n);
    const dir = new Int8Array(4 * n);
    for (let k = 0; k < n; k++) {
      for (let c = 0; c < 3; c++) {
        place[4 * k + c] = Math.round(s.places[3 * k + c] * 1024);
        dir[4 * k + c] = Math.round(s.normals[3 * k + c] * 127);
      }
      place[4 * k + 3] = s.parts[k];
      dir[4 * k + 3] = s.squares[k];
    }
    const uv = Uint16Array.from(s.uvs, (q) => Math.round(Math.min(1, Math.max(0, q)) * 65535));
    data.push(place, dir, uv, Uint8Array.from(s.colors));
    if (s.bones.length) data.push(Uint8Array.from(s.bones), Uint8Array.from(s.weights));
    const odd = s.faces.length % 2 ? [0] : [];
    data.push(Uint16Array.from([...s.faces, ...odd]));
    of.push({ corners: n, faces: s.faces.length });
  }
  const round = (q) => Math.round(q * 1000) / 1000;
  list.push({ name, box: [...box.min, ...box.max].map(round), levels: of });
  note.push(`${name} ${of.map((l) => l.faces / 3).join('/')}`);
}
const bones = frames[0].length;
const moves = new Float32Array(frames.length * bones * 12);
frames.forEach((f, i) =>
  f.forEach((m, b) => {
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 4; c++) moves[(i * bones + b) * 12 + 4 * r + c] = m.elements[4 * c + r];
  }),
);
data.push(moves);
let head = JSON.stringify({
  size: SIZE,
  squares: squares.length,
  shapes: list,
  bones,
  frames: frames.length,
  clips,
});
head = head.padEnd(Math.ceil((head.length + 4) / 4) * 4 - 4);
const size = Buffer.alloc(4);
size.writeUInt32LE(head.length);
mkdirSync(to, { recursive: true });
const body = Buffer.concat(data.map((d) => Buffer.from(d.buffer, d.byteOffset, d.byteLength)));
const out = Buffer.concat([size, Buffer.from(head), deflateRawSync(body, { level: 9 })]);
writeFileSync(path.join(to, 'gear.mesh'), out);
const picture = path.join(to, 'gear.webp');
await sharp(Buffer.concat(squares), {
  raw: { width: SIZE, height: SIZE * squares.length, channels: 4 },
})
  .webp({ quality: 88, alphaQuality: 80, exact: true, effort: 6 })
  .toFile(picture);
console.log(note.join(', '));
console.log(
  `${squares.length} squares, ${frames.length} pictures of ${bones} bones, ${(out.length / 1e6).toFixed(2)} MB and ${(readFileSync(picture).length / 1e6).toFixed(2)} MB`,
);
