import * as THREE from 'three';
import type { LocalFrame, Vec3 } from '../../sim/math/geo.ts';
import type { Airport } from '../../world/airports.ts';
import { ApronMap } from './apron-map.ts';
import { GLSL_PAVEMENT } from './ground.ts';

export const MAX_RUNWAYS = 6;
/** Distance to the airport at which the paint gives way to the aerial picture, m. */
const REACH = 7000;

interface Ready {
  airport: Airport;
  area: THREE.DataTexture;
  marks: THREE.DataTexture;
  tone: THREE.DataTexture;
  /** Textures that are not on the graphics chip yet. */
  waiting: THREE.DataTexture[];
  /** From local meters (east, south) to the space of the airport, and its origin in the frame. */
  matrix: THREE.Matrix2;
  origin: Vec3;
}

/**
 * Runways, taxiways and their markings for the ground shader. Only the nearest airport is painted:
 * from farther away the aerial picture is sharp enough.
 */
export class AirportPaint {
  readonly uniforms = {
    uAirport: { value: 0 },
    uArea: { value: null as THREE.Texture | null },
    uMarks: { value: null as THREE.Texture | null },
    uTone: { value: null as THREE.Texture | null },
    uToAirport: { value: new THREE.Matrix2() },
    /** Camera in the space of the airport, from its lowest corner. */
    uAirportEye: { value: new THREE.Vector2() },
    /** One over width and height in meters, size of a cell, width of a taxi line. */
    uAreaSize: { value: new THREE.Vector4() },
    uToneSize: { value: new THREE.Vector2() },
    /** One over columns and rows, size of a cell, meters before the start of the runway. */
    uMarkSize: { value: new THREE.Vector4() },
    uMarkMargin: { value: 0 },
    /** Middle of the fine lines around the camera, their reach, 0 without any; strength of wear. */
    uLines: { value: new THREE.Vector4() },
    uRunways: { value: 0 },
    uPale: { value: 0 },
    /** Start and direction; length, half width, first row, rows. */
    uRunwayA: { value: Array.from({ length: MAX_RUNWAYS }, () => new THREE.Vector4()) },
    uRunwayB: { value: Array.from({ length: MAX_RUNWAYS }, () => new THREE.Vector4()) },
  };
  private all: Ready[] = [];
  private current: Ready | null = null;
  /** Fine lines for some airports, drawn around the camera. */
  readonly fine: ApronMap;
  private frame: LocalFrame | null = null;

  /** `airports` is the list of those around the aircraft; it changes during the flight. */
  constructor(
    private readonly airports: readonly Airport[],
    private readonly renderer: THREE.WebGLRenderer,
    private readonly anisotropy: number,
  ) {
    this.fine = new ApronMap(renderer, anisotropy);
  }

  private prepare(airport: Airport): Ready {
    const texture = (
      data: Uint8Array<ArrayBuffer>,
      [w, h]: [number, number],
      format: THREE.PixelFormat,
      /** Samples along slanted ground: only thin paint needs many. */
      sharp: number,
      space: THREE.ColorSpace = THREE.NoColorSpace,
    ) => {
      const t = new THREE.DataTexture(data, w, h, format, THREE.UnsignedByteType);
      t.colorSpace = space;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.anisotropy = sharp;
      t.unpackAlignment = 1;
      t.generateMipmaps = true;
      t.needsUpdate = true;
      return t;
    };
    const { header: h } = airport;
    const area = texture(airport.area, h.size, THREE.RGBAFormat, 2);
    const marks = texture(airport.marks, h.marks.size, THREE.RGFormat, this.anisotropy);
    const tone = texture(airport.tone, h.tone.size, THREE.RGBAFormat, 1, THREE.SRGBColorSpace);
    const matrix = new THREE.Matrix2();
    const origin = { x: 0, y: 0, z: 0 };
    return { airport, area, marks, tone, waiting: [area, marks, tone], matrix, origin };
  }

  /**
   * Follows the list of airports: lets go of those that left it and takes up new ones. Only one
   * texture goes to the graphics chip at a time, so that no picture has to wait for all of them;
   * `everything` is for the time before a flight.
   */
  follow(everything = false): void {
    if (this.all.some((a) => !this.airports.includes(a.airport))) {
      this.all = this.all.filter((a) => {
        if (this.airports.includes(a.airport)) return true;
        this.release(a);
        return false;
      });
    }
    for (const airport of this.airports) {
      if (this.all.some((a) => a.airport === airport)) continue;
      const a = this.prepare(airport);
      if (this.frame) this.lay(a, this.frame);
      this.all.push(a);
    }
    for (const a of this.all) {
      while (a.waiting.length) {
        this.renderer.initTexture(a.waiting.pop()!);
        if (!everything) return;
      }
    }
  }

  private release(a: Ready): void {
    if (a === this.current) {
      this.current = null;
      const u = this.uniforms;
      u.uAirport.value = 0;
      // A texture that is still in use would be sent to the graphics chip once more.
      u.uArea.value = u.uMarks.value = u.uTone.value = null;
    }
    for (const t of [a.area, a.marks, a.tone]) t.dispose();
  }

  /** Called whenever the anchor of the local frame moves. */
  setFrame(frame: LocalFrame): void {
    this.frame = frame;
    for (const a of this.all) this.lay(a, frame);
  }

  private lay(a: Ready, frame: LocalFrame): void {
    // Two points a kilometer away show how the axes of the airport lie in this frame.
    const [o, x, y] = [a.airport.place(0, 0), a.airport.place(1000, 0), a.airport.place(0, 1000)];
    const [p, q, r] = [frame.toLocal(o), frame.toLocal(x), frame.toLocal(y)];
    const [ax, az] = [(q.x - p.x) / 1000, (q.z - p.z) / 1000];
    const [bx, bz] = [(r.x - p.x) / 1000, (r.z - p.z) / 1000];
    const det = ax * bz - bx * az;
    a.matrix.set(bz / det, -bx / det, -az / det, ax / det);
    a.origin = p;
  }

  /** Chooses the airport for this picture. `camera` is its place in the local frame. */
  update(camera: Vec3): void {
    this.follow();
    let best: Ready | null = null;
    let near = REACH;
    let eye = { x: 0, y: 0 };
    for (const a of this.all) {
      if (a.waiting.length) continue;
      const [dx, dz] = [camera.x - a.origin.x, camera.z - a.origin.z];
      const e = a.matrix.elements;
      const { low, cell, size } = a.airport.header;
      const x = e[0]! * dx + e[2]! * dz - low[0];
      const y = e[1]! * dx + e[3]! * dz - low[1];
      const [w, h] = [size[0] * cell, size[1] * cell];
      const beside = Math.hypot(Math.max(0, -x, x - w), Math.max(0, -y, y - h), camera.y);
      if (beside < near) [best, near, eye] = [a, beside, { x, y }];
    }
    const u = this.uniforms;
    u.uAirport.value = best ? 1 : 0;
    if (!best) {
      u.uLines.value.set(0, 0, 0, 0);
      return;
    }
    this.fine.update(best.airport.header, eye, camera.y, u.uLines.value);
    u.uAirportEye.value.set(eye.x, eye.y);
    u.uToAirport.value.fromArray(best.matrix.elements);
    if (best === this.current) return;
    this.current = best;
    const { header: h } = best.airport;
    u.uArea.value = best.area;
    u.uMarks.value = best.marks;
    u.uTone.value = best.tone;
    u.uAreaSize.value.set(1 / (h.size[0] * h.cell), 1 / (h.size[1] * h.cell), h.cell, h.lineWidth);
    u.uToneSize.value.set(1 / (h.tone.size[0] * h.tone.cell), 1 / (h.tone.size[1] * h.tone.cell));
    const { size, cell, before, margin } = h.marks;
    u.uMarkSize.value.set(1 / size[0], 1 / size[1], cell, before);
    u.uMarkMargin.value = margin;
    u.uRunways.value = Math.min(MAX_RUNWAYS, h.runways.length);
    // Small fields are of asphalt, however pale the sun has made it.
    u.uPale.value = Math.max(0, ...h.runways.map((r) => r.length)) < 2100 ? 0.25 : 0;
    h.runways.slice(0, MAX_RUNWAYS).forEach((r, k) => {
      const [x, y] = [r.start[0] - h.low[0], r.start[1] - h.low[1]];
      u.uRunwayA.value[k]!.set(x, y, r.way[0], r.way[1]);
      u.uRunwayB.value[k]!.set(r.length, r.width / 2, r.band[0], r.band[1]);
    });
  }

  dispose(): void {
    for (const a of this.all) this.release(a);
    this.all = [];
    this.fine.dispose();
  }
}

/** Declares `groundPaint`, which changes the color of the ground on an airport. */
export const GLSL_AIRPORT = /* glsl */ `
uniform int uAirport;
uniform sampler2D uArea;
uniform sampler2D uMarks;
uniform sampler2D uTone;
uniform mat2 uToAirport;
uniform vec2 uAirportEye;
uniform vec4 uAreaSize;
uniform vec2 uToneSize;
uniform vec4 uMarkSize;
uniform float uMarkMargin;
uniform int uRunways;
uniform float uPale;
uniform vec4 uLines;
uniform vec4 uRunwayA[${MAX_RUNWAYS}];
uniform vec4 uRunwayB[${MAX_RUNWAYS}];

${GLSL_PAVEMENT}
/** Share of a pixel inside an edge that is d meters away, for a pixel w meters wide. */
float within(float d, float w) {
  return clamp(0.5 + d / max(w, 1.0e-4), 0.0, 1.0);
}
float edgeAt(float v) {
  return (v * 255.0 - 128.0) / 127.0 * 8.0 * uAreaSize.z;
}
float paintAt(float v) {
  return (v * 255.0 - 128.0) / 127.0 * 4.0 * uMarkSize.z;
}

/**
 * Way to the nearest taxi line, m. Each cell knows the way to its own nearest line. Where lines meet, ways to
 * different ones cannot be blended: every cell around the place is asked for itself, and the nearest line counts.
 */
float taxiLine(vec2 uv) {
  float cell = uAreaSize.z;
  vec2 size = vec2(textureSize(uArea, 0));
  vec2 at = uv * size - 0.5;
  ivec2 low = ivec2(floor(at));
  vec2 f = at - vec2(low);
  float best = 1.0e3;
  for (int k = 0; k < 4; k++) {
    ivec2 q = ivec2(k & 1, k >> 1);
    vec2 way = (texelFetch(uArea, clamp(low + q, ivec2(0), ivec2(size) - 1), 0).gb * 255.0 - 128.0) / 127.0 * 4.0 * cell;
    float far = length(way);
    // Right on a line the direction to it says nothing: the other cells know better.
    if (far > 0.3 * cell) best = min(best, abs(far + dot(vec2(q) - f, way / far) * cell));
  }
  return best;
}

/**
 * Returns how much of the pixel is pavement. color is changed to the pavement and its paint.
 * wear is a slow and grain a fine noise around 0. px and py are the steps to the next pixels in the
 * space of the airport: with them, places without an airport can skip all of this.
 * fieldEdge tells afterwards how close the pavement is: 1 beside it.
 */
float fieldEdge = 0.0;
float groundPaint(inout vec3 color, vec2 p, vec2 px, vec2 py, float dist, float wear, float grain) {
  vec2 uv = p * uAreaSize.xy;
  if (dist > 6500.0 || min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) > 1.0) return 0.0;
  vec2 ux = px * uAreaSize.xy;
  vec2 uy = py * uAreaSize.xy;
  // The longer and the shorter side of the pixel on the ground. Distances are read at the detail of
  // the shorter one: averaged over the longer one, a runway seen at a flat angle would drown in grass.
  float foot = max(length(px), length(py));
  float slim = abs(px.x * py.y - px.y * py.x) / foot;
  float detail = log2(max(slim / uAreaSize.z, 1.0));
  vec4 area = textureLod(uArea, uv, detail);
  float edge = edgeAt(area.r);
  fieldEdge = smoothstep(-7.5 * uAreaSize.z, -4.0 * uAreaSize.z, edge);
  if (edge < -1.5 - foot && area.a < 0.004) return 0.0;

  // Across an edge the distance changes: two neighbors show how much of it one pixel sees.
  float wide = length(vec2(edgeAt(textureLod(uArea, uv + ux, detail).r) - edge,
    edgeAt(textureLod(uArea, uv + uy, detail).r) - edge));
  // Grass grows a little into the pavement.
  float rough = edge + (wear * 0.5 + grain * 0.35) * (1.0 - smoothstep(20.0, 120.0, dist));
  float paved = within(rough, wide);

  vec4 tone = textureLod(uTone, p * uToneSize, 0.0);
  float cement;
  vec3 own = pavement(tone.rgb, uPale, cement);
  vec3 surface = mix(color, own, tone.a);
  float close = 1.0 - smoothstep(30.0, 400.0, dist);
  surface *= 1.0 + (grain * 0.16 + wear * 0.22) * close;
  // Concrete is cast in slabs: thin joints, and each slab a little different.
  float slabs = cement * tone.a * (1.0 - smoothstep(120.0, 700.0, dist));
  // Fields of slabs that were cast or mended together differ a little, which still shows from afar.
  vec2 field = floor(p / vec2(36.6, 24.4));
  float cast_ = fract(sin(dot(field, vec2(39.346, 11.135))) * 24634.6345) - 0.5;
  surface *= 1.0 + 0.11 * cast_ * cement * tone.a * (1.0 - smoothstep(8.0, 24.0, foot));
  if (slabs > 0.0) {
    vec2 q = p / 6.1;
    vec2 away = (0.5 - abs(fract(q) - 0.5)) * 6.1;
    vec2 cell = floor(q);
    float joint = within(0.035 - min(away.x, away.y), foot) * min(1.0, 0.09 / foot);
    float other = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    surface *= 1.0 - slabs * (0.42 * joint - 0.09 * other);
  }
  // Paint wears off, most where the ground is rough.
  float worn = clamp(0.92 - 0.35 * wear - 0.25 * grain * close, 0.0, 1.0);

  // Runways: the last one that holds the point. Their paint sits in one band each.
  int on = -1;
  vec2 place = vec2(0.0);
  for (int k = 0; k < uRunways; k++) {
    vec2 d = p - uRunwayA[k].xy;
    vec2 st = vec2(dot(d, uRunwayA[k].zw), d.y * uRunwayA[k].z - d.x * uRunwayA[k].w);
    if (abs(st.y) < uRunwayB[k].y + uMarkMargin && st.x > -uMarkSize.w && st.x < uRunwayB[k].x + uMarkSize.w) {
      on = k;
      place = st;
    }
  }
  if (area.a >= 0.004 && (on < 0 || abs(place.y) > uRunwayB[on].y)) {
    vec2 way = (area.gb * 255.0 - 128.0) / 127.0 * 4.0 * uAreaSize.z;
    float blended = length(way);
    vec2 to = way / max(blended, 1.0e-3);
    float off = detail < 0.5 ? taxiLine(uv) : blended;
    float across = max(length(vec2(dot(px, to), dot(py, to))), 1.0e-3);
    float line = clamp((uAreaSize.w * 0.5 + across * 0.5 - off) / across, 0.0, 1.0) * min(1.0, uAreaSize.w / across);
    line = mix(line, area.a, smoothstep(0.5, 1.5, foot / uAreaSize.z));
    surface = mix(surface, vec3(0.44, 0.25, 0.03), line * worn * (1.0 - fineLines(p, uLines)));
  }
  if (on >= 0) {
    vec2 dir = uRunwayA[on].zw;
    vec4 b = uRunwayB[on];
    vec2 scale = uMarkSize.xy / uMarkSize.z;
    vec2 at = vec2(place.x + uMarkSize.w, b.z * uMarkSize.z + b.y + uMarkMargin - place.y) * scale;
    vec2 mx = vec2(dot(px, dir), px.x * dir.y - px.y * dir.x) * scale;
    vec2 my = vec2(dot(py, dir), py.x * dir.y - py.y * dir.x) * scale;
    vec4 m = textureGrad(uMarks, at, mx, my);
    float inPaint = paintAt(m.r);
    float far = smoothstep(0.6, 1.6, foot / uMarkSize.z);
    float white = m.g;
    if (far < 1.0) {
      float step_ = length(vec2(paintAt(textureGrad(uMarks, at + mx, mx, my).r) - inPaint,
        paintAt(textureGrad(uMarks, at + my, mx, my).r) - inPaint));
      // Far away many marks share a pixel: then the stored share of paint is right.
      white = mix(within(inPaint, step_), m.g, far);
    }
    float yellow = step(place.x, 0.0) + step(b.x, place.x);
    surface = mix(surface, mix(vec3(0.60, 0.60, 0.58), vec3(0.50, 0.29, 0.03), yellow), white * worn);
  }
  float k = paved * (1.0 - smoothstep(4500.0, 6500.0, dist));
  color = mix(color, surface, k);
  return k;
}
`;
