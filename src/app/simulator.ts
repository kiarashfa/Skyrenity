import { chaseCamera, cockpitCamera } from '../camera/shots.ts';
import { Keyboard } from '../input/keyboard.ts';
import { packAddress } from '../platform/packs.ts';
import type { Switches } from '../platform/switches.ts';
import { frameDivider, Governor, LEVELS } from '../render/quality.ts';
import { WorldView } from '../render/view.ts';
import { type GlideState, stepGlide } from '../sim/glide.ts';
import { attitudeToQuat } from '../sim/math/frames.ts';
import { DEG, geoDeg } from '../sim/math/geo.ts';
import { latToV } from '../sim/math/mercator.ts';
import { sunDirection } from '../world/sun.ts';
import type { PackIndex } from '../world/tiles.ts';
import { type BenchReport, type BenchScene, SCENES, spread } from './bench.ts';

export interface HudState {
  speedKt: number;
  altitudeFt: number;
  headingDeg: number;
  fps: number;
  gpuMs: number;
  mainMs: number;
  level: number;
  parts: [string, number][];
  line: string;
}

export interface Progress {
  loadedMB: number;
  tiles: number;
  waiting: number;
}

export type StartPlace = 'bay' | 'gate' | 'final';

const PLACES: Record<StartPlace, () => GlideState> = {
  bay: () => ({
    at: geoDeg(37.72, -122.365, 914),
    attitude: { heading: 318 * DEG, pitch: 0, bank: 0 },
    speed: 50,
  }),
  gate: () => ({
    at: geoDeg(37.785, -122.535, 520),
    attitude: { heading: 52 * DEG, pitch: 0, bank: 0 },
    speed: 50,
  }),
  final: () => ({
    at: geoDeg(37.594, -122.312, 230),
    attitude: { heading: 298 * DEG, pitch: 0, bank: 0 },
    speed: 42,
  }),
};

const STEP = 1 / 240;

/** Starts everything, runs the loop and connects the modules. */
export class Simulator {
  private view!: WorldView;
  private keys!: Keyboard;
  private state: GlideState;
  private before: GlideState;
  private governor: Governor;
  private inside: boolean;
  private lift = 1;
  private paused = false;
  private timeUtc: number;
  private raf = 0;
  private last = 0;
  private owed = 0;
  private cut = true;
  private refresh = 60;
  private divider = 1;
  private ticks = 0;
  private readonly recentTicks: number[] = [];
  private readonly smoothed = new Map<string, number>();
  private readonly frames: number[] = [];
  private mainMs = 0;
  private hudAt = 0;
  private bench: { scene: BenchScene; name: string; start: number; run: BenchRun } | null = null;
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly switches: Switches,
    start: { place: StartPlace; timeUtc: number },
    private readonly on: {
      hud: (h: HudState) => void;
      progress: (p: Progress) => void;
      ready: () => void;
      report: (r: BenchReport) => void;
      lost: () => void;
    },
  ) {
    const scene = switches.bench ? SCENES[switches.bench] : undefined;
    this.state = scene ? scene.at(0) : PLACES[start.place]();
    if (switches.at && !scene) {
      const [lat, lon, height, heading, pitch = 0] = switches.at as [
        number,
        number,
        number,
        number,
        number?,
      ];
      this.state = {
        at: geoDeg(lat, lon, height),
        attitude: { heading: heading * DEG, pitch: pitch * DEG, bank: 0 },
        speed: 46,
      };
      this.paused = true;
    }
    this.before = structuredClone(this.state);
    const hour = switches.hour === null ? null : Date.UTC(2026, 5, 21) + switches.hour * 3_600_000;
    this.timeUtc = scene?.timeUtc ?? hour ?? start.timeUtc;
    this.inside = scene?.inside ?? switches.view === 'cockpit';
    this.governor = new Governor(switches.mode);
    if (scene) this.bench = { scene, name: switches.bench!, start: -1, run: new BenchRun() };
  }

  async start(): Promise<void> {
    // Asked first, so that nothing is downloaded for a picture that cannot be drawn.
    if (!document.createElement('canvas').getContext('webgl2')) {
      throw new Error('WebGL2 is not available');
    }
    const address = packAddress(this.switches.pack);
    const reply = await fetch(`${address}index.json`);
    if (!reply.ok) throw new Error('The map data could not be loaded.');
    const index = (await reply.json()) as PackIndex;
    const s = this.switches;
    this.view = new WorldView(
      this.canvas,
      { index, address },
      {
        order: s.order,
        aa: s.aa ?? 'msaa2',
        packed: s.tiles === 'bc1',
        load: s.load || s.bench !== null,
        clouds: s.clouds,
        steps: s.steps,
        pixels: s.pixels,
        wide: s.color === 'wide',
        sky: s.sky,
      },
    );
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (this.disposed) return;
      cancelAnimationFrame(this.raf);
      this.on.lost();
    });
    if (s.quality !== null) {
      this.governor.level = Math.max(0, Math.min(LEVELS.length - 1, Math.round(s.quality)));
    }
    this.view.setQuality(LEVELS[this.governor.level]!);
    this.view.timers.enabled = true;
    this.view.timers.onValue = (name, ms) => this.measured(name, ms);
    this.keys = new Keyboard(this.canvas, (code) => this.key(code));
    this.watcher.observe(this.canvas);
    this.updateSun();
    await this.load();
    if (this.disposed) return;
    this.on.ready();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private readonly watcher = new ResizeObserver(() => this.view.resize());

  private async load(): Promise<void> {
    const start = performance.now();
    for (;;) {
      if (this.disposed) return;
      const done = this.view.prepare(this.shot(0, 1));
      const l = this.view.terrain.loader;
      this.on.progress({
        loadedMB: l.stats.bytes / 1e6,
        tiles: this.view.terrain.stats.loaded,
        waiting: l.pending,
      });
      if (done || performance.now() - start > 60_000) break;
      // Timers go on in a hidden page, unlike animation frames.
      await new Promise((r) => setTimeout(r, 16));
    }
    if (this.view.terrain.stats.loaded === 0) throw new Error('The map data could not be loaded.');
    // Draws both views once, so that every shader is ready before the flight begins.
    const { inside } = this;
    for (const v of [!inside, inside]) {
      this.inside = v;
      this.cut = true;
      for (let k = 0; k < 3; k++) this.view.draw(this.shot(0, 1));
    }
  }

  private key(code: string): void {
    if (this.bench) return;
    if (code === 'KeyC') {
      this.inside = !this.inside;
      this.cut = true;
    } else if (code === 'KeyP') this.paused = !this.paused;
    else if (code === 'KeyG') this.lift = 1 - this.lift;
    else if (code === 'BracketRight') this.shiftTime(20);
    else if (code === 'BracketLeft') this.shiftTime(-20);
  }

  private shiftTime(minutes: number): void {
    this.timeUtc += minutes * 60_000;
    this.updateSun();
  }

  private updateSun(): void {
    const { lat, lon } = this.state.at;
    const sun = sunDirection(this.timeUtc, lat, lon);
    this.view.setSun(sun);
    // Eyes open up as the light fades.
    const day = Math.max(0, Math.min(1, (sun.y + 0.1) / 0.6));
    this.view.shared.uExposure.value = 0.3 + 2.2 * (1 - day) ** 3;
  }

  private shot(dt: number, blend: number) {
    const [a, b] = [this.before, this.state];
    const mix = (x: number, y: number) => x + (y - x) * blend;
    const at = {
      lat: mix(a.at.lat, b.at.lat),
      lon: mix(a.at.lon, b.at.lon),
      height: mix(a.at.height, b.at.height),
    };
    const attitude = {
      heading: mix(a.attitude.heading, b.attitude.heading),
      pitch: mix(a.attitude.pitch, b.attitude.pitch),
      bank: mix(a.attitude.bank, b.attitude.bank),
    };
    const look = this.keys?.look ?? { x: 0, y: 0 };
    const pose = (this.inside ? cockpitCamera : chaseCamera)(at, attitude, look);
    const { cut } = this;
    this.cut = false;
    return {
      ...pose,
      aircraft: { at, attitude: attitudeToQuat(attitude) },
      inside: this.inside,
      dt,
      cut,
    };
  }

  private readonly tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    this.watchRefresh(now);
    // Whole refreshes only: every frame then stays on the screen for the same time.
    if (++this.ticks % this.divider !== 0) return;
    const dt = Math.min(0.25, (now - this.last) / 1000);
    const real = now - this.last;
    this.last = now;
    const begin = performance.now();
    let blend = 1;
    if (this.bench) {
      if (this.bench.start < 0) this.bench.start = now + 1500;
      const t = Math.max(0, (now - this.bench.start) / 1000);
      this.state = this.bench.scene.at(Math.min(t, this.switches.seconds));
      this.before = this.state;
    } else {
      this.keys.update(dt);
      if (!this.paused) this.owed += dt;
      const { ground } = this.view.terrain;
      while (this.owed >= STEP) {
        this.owed -= STEP;
        this.before = structuredCopy(this.state);
        const floor = ground.at(this.state.at.lon, latToV(this.state.at.lat)) + 6;
        const input = { ...this.keys.value, lift: this.lift };
        stepGlide(this.state, input, floor, STEP);
      }
      blend = this.owed / STEP;
    }
    this.view.draw(this.shot(this.paused ? 0 : dt, blend));
    const main = performance.now() - begin;
    this.mainMs += (main - this.mainMs) * 0.1;
    this.frames.push(real);
    if (this.frames.length > 120) this.frames.shift();
    if (this.bench) this.benchFrame(now, real, main);
    if (now - this.hudAt > 125) {
      this.hudAt = now;
      this.publish();
    }
  };

  /** Finds the refresh rate of the screen from the time between callbacks. */
  private watchRefresh(now: number): void {
    const r = this.recentTicks;
    r.push(now);
    if (r.length < 60) return;
    const gaps = r
      .slice(1)
      .map((t, i) => t - r[i]!)
      .toSorted((a, b) => a - b);
    r.length = 0;
    const gap = gaps[Math.floor(gaps.length * 0.3)]!;
    if (gap > 2 && gap < 40) this.refresh = 1000 / gap;
    if (this.divider === 1 || this.switches.mode === 'rich') {
      this.divider = frameDivider(
        this.switches.mode,
        this.refresh,
        this.smoothed.get('frame') ?? 0,
      );
    }
  }

  private measured(name: string, ms: number): void {
    this.smoothed.set(name, (this.smoothed.get(name) ?? ms) * 0.9 + ms * 0.1);
    this.bench?.run.gpu(name, ms);
    if (name !== 'frame' || this.switches.quality !== null || this.bench) return;
    if (this.governor.sample(ms, performance.now())) {
      this.view.setQuality(LEVELS[this.governor.level]!);
    }
  }

  private benchFrame(now: number, real: number, main: number): void {
    const b = this.bench!;
    if (now < b.start) return;
    b.run.active = true;
    b.run.frames.push(real);
    b.run.main.push(main);
    if (now < b.start + this.switches.seconds * 1000) return;
    b.run.active = false;
    cancelAnimationFrame(this.raf);
    const { stats, terrain, chip } = this.view;
    const memory = (performance as { memory?: { usedJSHeapSize: number } }).memory;
    const l = terrain.loader.stats;
    this.on.report({
      scene: b.name,
      chip,
      mode: this.switches.mode,
      level: this.governor.level,
      seconds: this.switches.seconds,
      pixels: stats.pixels,
      size: `${stats.width}x${stats.height}`,
      fps: +((b.run.frames.length * 1000) / b.run.frames.reduce((x, y) => x + y, 0)).toFixed(1),
      frameMs: { ...spread(b.run.frames), worst: +Math.max(...b.run.frames).toFixed(1) },
      over50ms: b.run.frames.filter((f) => f > 50).length,
      mainMs: spread(b.run.main),
      gpuMs: spread(b.run.parts.get('frame') ?? []),
      parts: Object.fromEntries(
        [...b.run.parts].filter(([k]) => k !== 'frame').map(([k, v]) => [k, spread(v)]),
      ),
      draws: stats.draws,
      triangles: stats.triangles,
      tiles: stats.tiles,
      gpuMemoryMB: Math.round(stats.memoryMB),
      heapMB: memory ? Math.round(memory.usedJSHeapSize / 1e6) : null,
      loadedMB: +(l.bytes / 1e6).toFixed(1),
      tileWorkMs: +(l.workMs / Math.max(1, l.loaded)).toFixed(1),
      address: location.search,
    });
  }

  private publish(): void {
    const s = this.state;
    const mean = this.frames.reduce((a, b) => a + b, 0) / Math.max(1, this.frames.length);
    const { stats } = this.view;
    this.on.hud({
      speedKt: s.speed * 1.94384,
      altitudeFt: s.at.height * 3.28084,
      headingDeg: (((s.attitude.heading / DEG) % 360) + 360) % 360,
      fps: 1000 / mean,
      gpuMs: this.smoothed.get('frame') ?? 0,
      mainMs: this.mainMs,
      level: this.governor.level,
      parts: [...this.smoothed].filter(([k]) => k !== 'frame'),
      line: `${stats.width}x${stats.height}, ${stats.draws} draws, ${(stats.triangles / 1e6).toFixed(2)} M triangles, ${stats.tiles} tiles, ${Math.round(stats.memoryMB)} MB`,
    });
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.watcher.disconnect();
    this.keys?.dispose();
    this.view?.dispose();
  }
}

const structuredCopy = (s: GlideState): GlideState => ({
  at: { ...s.at },
  attitude: { ...s.attitude },
  speed: s.speed,
});

class BenchRun {
  readonly frames: number[] = [];
  readonly main: number[] = [];
  readonly parts = new Map<string, number[]>();
  active = false;

  gpu(name: string, ms: number): void {
    if (!this.active) return;
    const p = this.parts.get(name);
    if (p) p.push(ms);
    else this.parts.set(name, [ms]);
  }
}
