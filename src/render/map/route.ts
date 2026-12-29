import * as THREE from 'three';

/** A volume of air on the map: its outline as shares of the map, floor and ceiling in scene units. */
export interface Volume {
  color: string;
  /** Shares from the northwest corner, u and v in turn. */
  ring: readonly number[];
  low: number;
  high: number;
  /** The flight goes through it. */
  met: boolean;
}

const flat = { transparent: true, depthWrite: false, side: THREE.DoubleSide } as const;

function release(group: THREE.Object3D): void {
  group.traverse((m) => {
    if (!(m instanceof THREE.Mesh || m instanceof THREE.LineSegments)) return;
    (m.geometry as THREE.BufferGeometry).dispose();
    (m.material as THREE.Material).dispose();
  });
}

const VOLUME_VERTEX = /* glsl */ `
attribute vec4 aColor;
attribute float aUp;
varying vec4 vColor;
varying float vUp;
void main() {
  vColor = aColor;
  vUp = aUp;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
/** Walls are clear at floor and ceiling and faint between them, so that many of them stay readable. */
const VOLUME_FRAGMENT = /* glsl */ `
varying vec4 vColor;
varying float vUp;
uniform float uShown;
void main() {
  float edge = min(vUp, 1.0 - vUp);
  float a = vColor.a * (0.45 + 0.55 * exp(-edge * 7.0));
  gl_FragColor = vec4(vColor.rgb, a * uShown);
}`;

/** Airspace as walls of colored glass with lines along their floors and ceilings. */
export class Volumes {
  readonly group = new THREE.Group();
  private readonly shown = { value: 0 };

  constructor(list: readonly Volume[], size: number) {
    const wall = { place: [] as number[], color: [] as number[], up: [] as number[] };
    const line = { place: [] as number[], color: [] as number[] };
    const ink = new THREE.Color();
    for (const v of list) {
      ink.set(v.color);
      const n = v.ring.length / 2;
      const at = (k: number) => {
        const i = 2 * (k % n);
        return [(v.ring[i]! - 0.5) * size, (v.ring[i + 1]! - 0.5) * size] as const;
      };
      for (let k = 0; k < n; k++) {
        const [[a, b], [c, d]] = [at(k), at(k + 1)];
        const corners = [
          [a, v.low, b, 0],
          [c, v.low, d, 0],
          [a, v.high, b, 1],
          [a, v.high, b, 1],
          [c, v.low, d, 0],
          [c, v.high, d, 1],
        ] as const;
        for (const [x, y, z, up] of corners) {
          wall.place.push(x, y, z);
          wall.up.push(up);
          wall.color.push(ink.r, ink.g, ink.b, v.met ? 0.32 : 0.055);
        }
        // Ceilings of what the flight does not meet would only be lines without a meaning.
        for (const y of v.met ? [v.low, v.high] : [v.low]) {
          line.place.push(a, y, b, c, y, d);
          for (let m = 0; m < 2; m++) line.color.push(ink.r, ink.g, ink.b, v.met ? 0.95 : 0.5);
        }
      }
    }
    const geometry = (place: number[], color: number[], up: number[]) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(place, 3));
      g.setAttribute('aColor', new THREE.Float32BufferAttribute(color, 4));
      g.setAttribute('aUp', new THREE.Float32BufferAttribute(up, 1));
      return g;
    };
    const paint = new THREE.ShaderMaterial({
      ...flat,
      uniforms: { uShown: this.shown },
      vertexShader: VOLUME_VERTEX,
      fragmentShader: VOLUME_FRAGMENT,
    });
    const walls = new THREE.Mesh(geometry(wall.place, wall.color, wall.up), paint);
    const none = new Array<number>(line.place.length / 3).fill(0);
    const lines = new THREE.LineSegments(geometry(line.place, line.color, none), paint);
    [walls.renderOrder, lines.renderOrder] = [6, 7];
    for (const m of [walls, lines]) m.frustumCulled = false;
    this.group.add(walls, lines);
  }

  /** `tall` is how much heights are drawn larger. They come within a third of a second. */
  update(tall: number, dt: number): void {
    this.group.scale.y = tall;
    this.shown.value = Math.min(1, this.shown.value + dt * 3);
  }

  dispose(): void {
    release(this.group);
  }
}

/** The way of a flight at its true height, with a curtain down to the ground. */
export class FlownWay {
  readonly group = new THREE.Group();

  /** `line` are points in the air, `ground` the same ones on the ground; `low` marks what is too low. */
  constructor(
    line: readonly THREE.Vector3[],
    ground: readonly THREE.Vector3[],
    low: readonly boolean[],
    thick: number,
  ) {
    const [amber, red] = [new THREE.Color('#ffcf87'), new THREE.Color('#ff6a4d')];
    const [wall, colors]: [number[], number[]] = [[], []];
    for (let k = 1; k < line.length; k++) {
      const [a, b, c, d] = [line[k - 1]!, line[k]!, ground[k - 1]!, ground[k]!];
      const ink = low[k] ? red : amber;
      for (const q of [a, c, b, b, c, d]) {
        wall.push(q.x, q.y, q.z);
        colors.push(ink.r, ink.g, ink.b);
      }
    }
    const curtain = new THREE.BufferGeometry();
    curtain.setAttribute('position', new THREE.Float32BufferAttribute(wall, 3));
    curtain.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const path = new THREE.CurvePath<THREE.Vector3>();
    for (let k = 1; k < line.length; k++) {
      if (line[k]!.distanceToSquared(line[k - 1]!) > 0) {
        path.add(new THREE.LineCurve3(line[k - 1]!, line[k]!));
      }
    }
    const tube = new THREE.TubeGeometry(path, Math.min(600, line.length * 2), thick, 6);
    const add = (
      g: THREE.BufferGeometry,
      order: number,
      more: THREE.MeshBasicMaterialParameters,
    ) => {
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ ...flat, ...more }));
      m.renderOrder = order;
      m.frustumCulled = false;
      this.group.add(m);
    };
    add(curtain, 8, { vertexColors: true, opacity: 0.28 });
    add(tube, 9, { color: '#ffcf87' });
  }

  dispose(): void {
    release(this.group);
  }
}

/** Streaks of wind over the map, and seconds that one lives. */
const STREAKS = 420;
const LIFE = 5;
const BREEZE_VERTEX = /* glsl */ `
attribute vec3 aSeed;
uniform float uTime;
/** Way of the air in a second and length of a streak, scene units; height; width. */
uniform vec2 uWind;
uniform float uLong;
uniform float uHigh;
uniform float uWide;
uniform float uSize;
varying float vShown;
void main() {
  float age = fract(uTime / ${LIFE.toFixed(1)} + aSeed.z);
  float turn = floor(uTime / ${LIFE.toFixed(1)} + aSeed.z);
  // Another place each time that it begins again.
  vec2 place = fract(aSeed.xy + turn * vec2(0.6180, 0.7548)) - 0.5;
  vec2 way = normalize(uWind);
  vec2 p = place * uSize + uWind * (age - 0.5) * ${LIFE.toFixed(1)};
  p += way * position.x * uLong + vec2(-way.y, way.x) * position.y * uWide * (0.3 + 0.7 * position.x);
  vShown = position.x * smoothstep(0.0, 0.25, age) * (1.0 - smoothstep(0.75, 1.0, age));
  vec2 rim = smoothstep(0.5, 0.47, abs(p / uSize));
  vShown *= rim.x * rim.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(p.x, uHigh, p.y, 1.0);
}`;
const BREEZE_FRAGMENT = /* glsl */ `
varying float vShown;
uniform float uShown;
void main() { gl_FragColor = vec4(1.0, 0.973, 0.925, 0.5 * vShown * uShown); }`;

/** The wind as streaks that drift over the map, many times faster than in reality. */
export class Breeze {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private goal = 0;
  private readonly u = {
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector2(1, 0) },
    uLong: { value: 0.1 },
    uHigh: { value: 0.05 },
    uWide: { value: 0.004 },
    uSize: { value: 1 },
    uShown: { value: 0 },
  };

  constructor(size: number) {
    const g = new THREE.InstancedBufferGeometry();
    const corners = [0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0];
    g.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    const seeds = Float32Array.from({ length: STREAKS * 3 }, () => Math.random());
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 3));
    g.instanceCount = STREAKS;
    this.u.uSize.value = size;
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        ...flat,
        uniforms: this.u,
        vertexShader: BREEZE_VERTEX,
        fragmentShader: BREEZE_FRAGMENT,
      }),
    );
    this.mesh.renderOrder = 7;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** Way of the air in m/s, east and south, or null for none; `unit` is a meter in the scene. */
  blow(wind: { x: number; z: number } | null, unit: number): void {
    const speed = wind ? Math.hypot(wind.x, wind.z) : 0;
    this.goal = speed > 0.4 ? 1 : 0;
    if (!wind || !this.goal) return;
    this.u.uWind.value.set(wind.x, wind.z).multiplyScalar(unit * 90);
    this.u.uLong.value = unit * (1400 + speed * 260);
  }

  /** `high` is its height in the scene, `away` how far the camera is. */
  update(time: number, dt: number, high: number, away: number): void {
    const { u } = this;
    u.uShown.value += (this.goal - u.uShown.value) * (1 - Math.exp(-dt * 4));
    this.mesh.visible = u.uShown.value > 0.01;
    u.uTime.value = time;
    u.uHigh.value = high;
    u.uWide.value = away * 0.0011;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** Flights as bows from one place to another. One of them can stand out. */
export class Bows {
  readonly group = new THREE.Group();

  constructor(
    ways: readonly { a: THREE.Vector3; b: THREE.Vector3; lit: boolean }[],
    thick: number,
  ) {
    for (const { a, b, lit } of ways) {
      const up = new THREE.Vector3(0, a.distanceTo(b) * 0.3 + 0.05, 0);
      const lift = (k: number) => a.clone().lerp(b, k).add(up);
      const curve = new THREE.CubicBezierCurve3(a, lift(0.22), lift(0.78), b);
      const m = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 72, thick * (lit ? 1 : 0.55), 7),
        new THREE.MeshBasicMaterial({
          ...{ ...flat, color: lit ? '#ffcf87' : '#fff8ec', opacity: lit ? 1 : 0.45 },
        }),
      );
      m.renderOrder = lit ? 9 : 8;
      m.frustumCulled = false;
      this.group.add(m);
    }
  }

  dispose(): void {
    release(this.group);
  }
}
