// Makes the jet bridge for the shared pack out of the free model of tevy.dev (CC0):
//   node bridge.mjs <folder of the model> <built>/assets-core/airports
// Its pictures become one color for each material; what moves gets a number: 0 rotunda, 1 inner tunnel, 2 outer
// tunnel, 3 cabin, 4 wheels. The file: length of the list, the list as JSON, then for each level corners
// (place as 3 floats, direction as 4 bytes, color and kind as 4 bytes) and faces.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
THREE.ImageBitmapLoader.prototype.load = (_, done) => done({ width: 1, height: 1 });

// Color and what the shader makes of it: 0 metal, 1 glass, 2 ribbed panels, 3 lamp, 4 beacon, 5 inside.
const LOOK = {
  bridge_glass: [30, 38, 44, 1],
  cab_glass: [30, 38, 44, 1],
  bridge_panel: [206, 208, 205, 2],
  chassis_steel: [112, 116, 120, 0],
  window_frame: [58, 61, 64, 0],
  studded_rubber_floor: [44, 45, 47, 5],
  interior_wall: [196, 192, 182, 5],
  interior_ceiling: [214, 212, 206, 5],
  bellows_fabric: [30, 31, 33, 0],
  lamp_white: [255, 246, 226, 3],
  beacon_amber: [255, 160, 30, 4],
  marker_red: [190, 30, 24, 0],
  footing_concrete: [150, 146, 138, 0],
  ram_chrome: [176, 180, 184, 0],
  solid_tyre: [26, 26, 28, 0],
  wheel_hub: [150, 152, 154, 0],
  hazard_stripes: [206, 156, 26, 0],
  console: [70, 74, 78, 5],
  console_screen: [60, 150, 170, 3],
  air_hose: [206, 176, 60, 0],
};
const partOf = (o) => {
  for (let n = o; n; n = n.parent) {
    if (n.name === 'cab') return 3;
    if (n.name === 'drive_leg') return 4;
    if (n.name.startsWith('tunnel_inner')) return 1;
    if (n.name.startsWith('tunnel_outer')) return 2;
    if (n.name.startsWith('rotunda')) return 0;
  }
  throw new Error(`No part for ${o.name}`);
};

const [from, to] = process.argv.slice(2);
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
loader.setKTX2Loader({ load: (_, done) => done(new THREE.Texture()) });
const levels = [];
const data = [];
const unknown = new Set();
for (const level of [1, 2]) {
  const file = readFileSync(path.join(from, `v2-lod${level}.glb`));
  const { scene } = await loader.parseAsync(
    file.buffer.slice(file.byteOffset, file.byteOffset + file.length),
    '',
  );
  scene.updateMatrixWorld(true);
  const places = [];
  const rest = [];
  const faces = [];
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const look = LOOK[o.material.name];
    if (!look) unknown.add(o.material.name);
    const [r, g, b, kind] = look ?? [128, 128, 128, 0];
    const part = partOf(o);
    const p = o.geometry.getAttribute('position');
    const n = o.geometry.getAttribute('normal');
    const turn = new THREE.Matrix3().getNormalMatrix(o.matrixWorld);
    const first = places.length / 3;
    const v = new THREE.Vector3();
    for (let k = 0; k < p.count; k++) {
      v.fromBufferAttribute(p, k).applyMatrix4(o.matrixWorld);
      places.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, k).applyMatrix3(turn).normalize();
      rest.push(...[v.x, v.y, v.z].map((q) => Math.round(q * 127) & 255), 0);
      rest.push(r, g, b, part * 16 + kind);
    }
    const index = o.geometry.getIndex();
    for (let k = 0; k < index.count; k++) faces.push(first + index.getX(k));
  });
  levels.push({ corners: places.length / 3, faces: faces.length });
  const bytes = new Uint8Array(rest);
  const [normals, colors] = [[], []];
  for (let k = 0; k < bytes.length; k += 8) {
    normals.push(...bytes.subarray(k, k + 4));
    colors.push(...bytes.subarray(k + 4, k + 8));
  }
  data.push(
    new Float32Array(places),
    new Uint8Array(normals),
    new Uint8Array(colors),
    new Uint32Array(faces),
  );
}
if (unknown.size) console.log('no color for', [...unknown]);
let head = JSON.stringify({ levels });
head = head.padEnd(Math.ceil((head.length + 4) / 4) * 4 - 4);
const size = Buffer.alloc(4);
size.writeUInt32LE(head.length);
mkdirSync(to, { recursive: true });
const out = Buffer.concat([
  size,
  Buffer.from(head),
  ...data.map((d) => Buffer.from(d.buffer, d.byteOffset, d.byteLength)),
]);
writeFileSync(path.join(to, 'bridge.mesh'), out);
console.log(
  levels.map((l) => `${l.corners} corners, ${l.faces / 3} triangles`).join('; '),
  `${(out.length / 1e3).toFixed(0)} kB`,
);
