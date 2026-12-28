import * as THREE from 'three';
import { EARTH_A } from '../../sim/math/geo.ts';
import { vToLat } from '../../sim/math/mercator.ts';
import type { GroundMap } from '../../sim/math/ground-map.ts';
import { type Land, LAND_LOW, type LandEntry } from '../../world/land.ts';
import { forgetPixels } from '../forget.ts';
import { Fullscreen } from '../fullscreen.ts';
import { GLSL_FOG } from '../clouds/fog.ts';
import { GLSL_LAMPS } from '../lamps/light.ts';
import { GLSL_SCENE_SHADOW } from '../scene-shadow.ts';

/** Rows of the shadow map that are worked out for one picture. */
const SLICE = 128;
/** New shadows take the place of the old ones in so many steps. */
const ROUNDS = 5;
/** The shadows are made anew when the sun has moved this far, rad. */
const MOVED = 0.004;

const TRACE = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D uHeights;
uniform sampler2D uOpen;
/** Step toward the sun of one cell, as share of the map; size of a cell in meters; slope of the sun. */
uniform vec2 uToward;
uniform float uCell;
uniform float uSlope;
/** Highest ground of the region, m. */
uniform float uTop;
/** The shadows that are shown now, and how far this round goes from them to the new ones. */
uniform sampler2D uShown;
uniform float uStep;
${GLSL_FOG}
void main() {
  float here = textureLod(uHeights, vUv, 0.0).r;
  float steepest = -1.0;
  float t = 1.2;
  // The farther away, the longer the steps and the coarser the ground that is asked.
  for (int k = 0; k < 56; k++) {
    float up = uSlope * t * uCell;
    if (here + up > uTop) break;
    vec2 at = vUv + uToward * t;
    if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) break;
    float there = textureLod(uHeights, at, max(0.0, log2(t * 0.12) - 1.0)).r;
    steepest = max(steepest, (there - here) / (t * uCell));
    t *= 1.12;
  }
  // The sun is a disk, and the map is coarse: edges are soft, and softer when the sun is low.
  float soft = 0.012 + 0.05 * uSlope;
  float lit = smoothstep(-soft, soft, uSlope - steepest);
  float open = textureLod(uOpen, vUv, 0.0).r;
  if (uFog.y > 0.0) {
    // Below the fog there is no sun, only the light that seeps through it.
    vec3 f = fogAt(vUv);
    float thick = max(0.0, f.x - max(here + ${LAND_LOW.toFixed(1)}, f.y)) * f.z;
    lit *= exp(-thick * 0.02);
    open *= 0.55 + 0.45 * exp(-thick * 0.012);
  }
  color = vec4(lit, open, 0.0, 1.0);
  if (uStep < 1.0) color = mix(textureLod(uShown, vUv, 0.0), color, uStep);
}`;

/** Half precision numbers for whole meters. */
function halves(heights: Uint16Array): Uint16Array<ArrayBuffer> {
  const table = Uint16Array.from({ length: 65536 }, (_, v) =>
    THREE.DataUtils.toHalfFloat(Math.min(v, 65504)),
  );
  return Uint16Array.from(heights, (v) => table[v]!);
}

/**
 * Shadows that hills cast on the land, for any place of the sun. From one coarse map of the region the
 * graphics chip finds for each cell whether higher ground stands before the sun. It does so in slices,
 * into a second copy that takes over when it is complete. New shadows come in several such rounds, each a little
 * closer to them, so that no hillside turns dark from one picture to the next.
 */
export class LandShadow {
  readonly uniforms = {
    uLand: { value: null as THREE.Texture | null },
    /** From map radians around the anchor to the picture: scale, then offset. */
    uLandAt: { value: new THREE.Vector4(0, 0, -1, -1) },
    /** The camera on the map, from the northwestern corner. */
    uLandEye: { value: new THREE.Vector2(-1, -1) },
  };
  /** Heights of the region with coarser levels, in meters above `LAND_LOW`. */
  readonly heights: THREE.Texture | null = null;
  private readonly pass: Fullscreen | null = null;
  private readonly targets: THREE.WebGLRenderTarget[] = [];
  private readonly sun = new THREE.Vector3();
  private readonly entry: LandEntry | null;
  private readonly columns: number;
  private readonly rows: number;
  private shown = 0;
  /** Next row of the copy in the making; -1 when nothing is to do. */
  private row = -1;
  /** Rounds that are left until the new shadows are all there. */
  private rounds = 0;

  /** Fog that the present shadows were made for. */
  private readonly foggy = new THREE.Vector3();

  constructor(
    land: Land | null,
    private readonly fog: { uFogMap: THREE.IUniform; uFog: { value: THREE.Vector3 } },
  ) {
    this.entry = land?.entry ?? null;
    this.columns = land?.width ?? 0;
    this.rows = land?.height ?? 0;
    if (!land) {
      // Everything lies in the light.
      const t = new THREE.DataTexture(new Uint8Array([255, 255]), 1, 1, THREE.RGFormat);
      t.needsUpdate = true;
      this.uniforms.uLand.value = t;
      return;
    }
    const { width, height } = land;
    const heights = new THREE.DataTexture(
      halves(land.heights),
      width,
      height,
      THREE.RedFormat,
      THREE.HalfFloatType,
    );
    this.heights = heights;
    const open = new THREE.DataTexture(land.sky, width, height, THREE.RedFormat);
    for (const t of [heights, open]) {
      t.minFilter = t === heights ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
      t.generateMipmaps = t === heights;
      t.magFilter = THREE.LinearFilter;
      t.unpackAlignment = 1;
      t.needsUpdate = true;
      forgetPixels(t);
    }
    for (let k = 0; k < 2; k++) {
      this.targets.push(
        new THREE.WebGLRenderTarget(width, height, {
          format: THREE.RGFormat,
          depthBuffer: false,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
        }),
      );
    }
    const top = land.heights.reduce((a, b) => Math.max(a, b), 0);
    this.pass = new Fullscreen(TRACE, {
      uHeights: { value: heights },
      uOpen: { value: open },
      uToward: { value: new THREE.Vector2() },
      uCell: { value: 1 },
      uSlope: { value: 1 },
      uTop: { value: top },
      uShown: this.uniforms.uLand,
      uStep: { value: 1 },
      ...fog,
    });
  }

  /** Called whenever the anchor of the local frame moves. */
  setMap(map: GroundMap): void {
    if (!this.entry) return;
    const { west, east, south, north } = this.entry;
    this.uniforms.uLandAt.value.set(
      1 / (east - west),
      1 / (north - south),
      (map.u0 - west) / (east - west),
      (map.v0 - south) / (north - south),
    );
  }

  /** `u` and `v` are the camera in map radians. */
  setEye(u: number, v: number): void {
    if (!this.entry) return;
    const { west, east, south, north } = this.entry;
    this.uniforms.uLandEye.value.set((u - west) / (east - west), (north - v) / (north - south));
  }

  /** Does the next part of the work. `sun` points to it in local axes; `all` does everything at once. */
  update(renderer: THREE.WebGLRenderer, sun: THREE.Vector3, all = false): void {
    if (!this.pass) return;
    if (all && (this.row >= 0 || this.rounds)) {
      // Whatever was on its way is out of date.
      this.row = -1;
      this.rounds = 0;
      this.sun.set(0, 0, 0);
    }
    if (this.row < 0) {
      if (all || !this.rounds) {
        if (this.uniforms.uLand.value && this.sun.angleTo(sun) < MOVED && !this.fogMoved()) return;
        this.sun.copy(sun);
        this.foggy.copy(this.fog.uFog.value);
        this.aim(sun);
        this.rounds = all || !this.uniforms.uLand.value ? 1 : ROUNDS;
      }
      // A fifth of the way, then a fourth of the rest, and so on: even steps that end exactly there.
      this.pass.uniforms['uStep']!.value = 1 / this.rounds--;
      this.row = 0;
    }
    const target = this.targets[1 - this.shown]!;
    const count = all ? this.rows : SLICE;
    target.scissorTest = true;
    target.scissor.set(0, this.row, this.columns, Math.min(count, this.rows - this.row));
    this.pass.draw(renderer, target);
    this.row += count;
    if (this.row < this.rows) return;
    this.row = -1;
    this.shown = 1 - this.shown;
    this.uniforms.uLand.value = target.texture;
  }

  private fogMoved(): boolean {
    const [a, b] = [this.foggy, this.fog.uFog.value];
    return Math.abs(a.y - b.y) > 0.03 || (b.y > 0 && Math.abs(a.x - b.x) > 4);
  }

  private aim(sun: THREE.Vector3): void {
    const { west, east, south, north } = this.entry!;
    const [width, height] = [this.columns, this.rows];
    const cell = (((east - west) * EARTH_A) / width) * Math.cos(vToLat((north + south) / 2));
    const flat = Math.hypot(sun.x, sun.z) || 1;
    const u = this.pass!.uniforms;
    // Local axes: x east, z south. The rows of the map run from north to south as well.
    (u['uToward']!.value as THREE.Vector2).set(sun.x / flat / width, sun.z / flat / height);
    u['uCell']!.value = cell;
    // Below the horizon all is dark by itself; the slope only has to stay sensible.
    u['uSlope']!.value = Math.max(0.005, sun.y / flat);
  }

  dispose(): void {
    if (this.pass) {
      for (const k of ['uHeights', 'uOpen'])
        (this.pass.uniforms[k]!.value as THREE.Texture).dispose();
      this.pass.dispose();
    } else this.uniforms.uLand.value?.dispose();
    for (const t of this.targets) t.dispose();
  }
}

/**
 * Share of sunlight and of the open sky at a place of the land, outside of the map all of both; and the
 * shadows of things that stand there, and the light of lamps.
 */
export const GLSL_LAND = /* glsl */ `
uniform sampler2D uLand;
vec2 landLight(vec2 at) {
  vec2 inside = smoothstep(vec2(0.0), vec2(0.01), min(at, 1.0 - at));
  return mix(vec2(1.0), texture(uLand, at).rg, inside.x * inside.y);
}
${GLSL_SCENE_SHADOW}
${GLSL_LAMPS}
`;
