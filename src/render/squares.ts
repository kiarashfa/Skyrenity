import * as THREE from 'three';
import { type Geo, LocalFrame, type Vec3 } from '../sim/math/geo.ts';
import { tileSpan, tileU, tileV, vToLat } from '../sim/math/mercator.ts';
import { MAP_RADIUS, truePlace } from '../world/true-place.ts';

/** A square of the map with things on it, which are given in meters from its middle: east, up, south. */
export interface Square {
  middle: Geo;
  /** Edge length on the sphere of the map, which files are measured on, m. */
  side: number;
  /** Middle and axes in the frame of the anchor. */
  place: THREE.Vector3;
  turn: THREE.Quaternion;
}

/** A square whose files are measured on the sphere of the map: see true-place.ts. */
export interface MapSquare extends Square {
  /** True lengths to the east and to the south for each of those meters. */
  stretch: [number, number];
}

export function square(z: number, x: number, y: number): MapSquare {
  const half = tileSpan(z) / 2;
  const lat = vToLat(tileV(z, y) - half);
  const true_ = truePlace({ lat });
  return {
    middle: { lat, lon: tileU(z, x) + half, height: 0 },
    side: tileSpan(z) * MAP_RADIUS * Math.cos(lat),
    stretch: [true_(100, 0)[0] / 100, true_(0, 100)[1] / 100],
    place: new THREE.Vector3(),
    turn: new THREE.Quaternion(),
  };
}

const [X, Y, Z] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const M = new THREE.Matrix4();

/** Finds the place of a square in a new frame. */
export function layOut(s: Square, frame: LocalFrame): void {
  const own = new LocalFrame(s.middle);
  const o = frame.toLocal(s.middle);
  const toward = (v: Vec3, out: THREE.Vector3) => {
    const q = frame.toLocal(own.toGeo(v));
    return out.set(q.x - o.x, q.y - o.y, q.z - o.z).normalize();
  };
  toward({ x: 100, y: 0, z: 0 }, X);
  toward({ x: 0, y: 100, z: 0 }, Y);
  toward({ x: 0, y: 0, z: 100 }, Z);
  s.place.set(o.x, o.y, o.z);
  s.turn.setFromRotationMatrix(M.makeBasis(X, Y, Z));
}

/** Way from a place to the nearest edge of a square, on the ground. */
export function away(s: Square, at: Vec3): number {
  const dx = Math.max(0, Math.abs(s.place.x - at.x) - s.side / 2);
  const dz = Math.max(0, Math.abs(s.place.z - at.z) - s.side / 2);
  return Math.hypot(dx, dz);
}

/** Buffer data that the page lets go of once the graphics chip has it. */
export function passing(
  data: Float32Array | Int8Array | Int16Array | Uint16Array | Uint8Array | Uint32Array,
  size: number,
  each = 0,
): THREE.BufferAttribute {
  const a = each
    ? new THREE.InstancedBufferAttribute(data, size, false, each)
    : new THREE.BufferAttribute(data, size);
  a.onUpload(function (this: THREE.BufferAttribute) {
    this.array = data.subarray(0, 0) as THREE.TypedArray;
  });
  return a;
}
