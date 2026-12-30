import { spotOf, wayBetween } from '../app/flight-plan.ts';
import { FALL, fallAt, mapShare, RISE, riseAt, type Sight } from '../camera/ways.ts';
import { REGION, REGION_FILES } from '../data/map/index.ts';
import { type MapLight, type MapPose, type MapPoint, Relief } from '../render/map/relief.ts';
import type { Landed, Moment } from '../game/flight-watch.ts';
import { fromStrip, pathAbove, type Strip } from '../game/runways.ts';
import { drawsSlowly } from '../platform/graphics.ts';
import { DEG } from '../sim/math/geo.ts';
import { sunDirection } from '../world/sun.ts';

const NM = 1852;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const share = (v: number) => Math.min(1, Math.max(0, v));
const ease = (t: number) => t * t * t * (t * (6 * t - 15) + 10);
const turnTo = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

/** How long a film may take to begin, and stand still on its way, ms. */
const PATIENCE = { begin: 2500, stuck: 1500 } as const;

/** The light in the films of the first picture. */
const DAWN: MapLight = { azimuth: 61, height: 5.5, cover: 0, fog: 0 };

/** The height of the camera decides how much air is before the land and how steep the hills are drawn. */
const lookAt = (dist: number) => {
  const air = 0.85 * (1 - share((dist - 11_000) / 15_000));
  return { air, dim: air * 0.75, tall: 1 + 2.3 * share((dist - 13_000) / 17_000) ** 1.3 };
};
type Look = ReturnType<typeof lookAt>;
const PLAIN: Look = { air: 0, dim: 0, tall: 3.3 };

/** Light over the Bay at a time. */
export function lightAt(timeUtc: number, cover: number, fog: number): MapLight {
  const s = sunDirection(timeUtc, 37.7 * DEG, -122.3 * DEG);
  return {
    azimuth: Math.atan2(s.x, -s.z) / DEG,
    height: Math.asin(s.y) / DEG,
    cover: cover < 0.05 ? 0 : 0.06 + 0.86 * cover ** 1.6,
    fog,
  };
}

/** Runs the map: its loop, the ways of its camera, and the films that lead into it. */
export class MapStage {
  relief: Relief | null = null;
  failed = false;
  private frame = 0;
  private before = 0;
  private move: ((dt: number) => boolean) | null = null;
  private done: (() => void) | null = null;
  private drift = 0;
  /** The camera swings a little while nobody moves it. */
  swing = false;
  private middle: MapPose | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly way: HTMLVideoElement,
    /** Folder of the site. */
    private readonly base: string,
    /** After every picture. */
    private readonly onframe: () => void,
    calm: () => boolean,
  ) {
    this.calm = () => calm() || drawsSlowly();
  }
  /** Films and flights of the camera are left out. */
  private readonly calm: () => boolean;

  /** Loads the map, and the sharper picture of the place that is seen first. */
  async open(first?: string): Promise<void> {
    if (this.relief) return;
    try {
      const r = new Relief(this.canvas, REGION, this.base + REGION_FILES);
      this.relief = r;
      this.resize();
      if (first) r.early(first);
      await r.load();
    } catch {
      this.failed = true;
    }
  }
  get ready(): boolean {
    return this.relief?.ready ?? false;
  }
  get share(): number {
    return this.failed ? 1 : (this.relief?.share ?? 0);
  }

  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    this.relief?.resize(w, h, Math.min(1.5, devicePixelRatio));
  }

  run(on: boolean): void {
    this.canvas.style.visibility = on ? 'visible' : 'hidden';
    if (!on) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      return;
    }
    if (this.frame) return;
    this.before = performance.now();
    this.frame = requestAnimationFrame(this.step);
  }

  private readonly step = (now: number): void => {
    this.frame = requestAnimationFrame(this.step);
    const dt = Math.min(0.1, (now - this.before) / 1000);
    this.before = now;
    const r = this.relief;
    if (!r?.ready) return;
    if (r.slow) return this.keepUp(r, now);
    if (this.move) {
      if (this.move(dt)) this.finish();
    } else if (this.swing && this.middle && !this.calm()) {
      this.drift += dt;
      r.pose.turn = this.middle.turn + 3 * Math.sin(this.drift / 7);
    }
    r.draw(now / 1000, dt);
    this.onframe();
  };

  private shown = '';
  private looked = 0;
  /** Without a graphics card: a new picture only when there is something new, and never a glide. */
  private keepUp(r: Relief, now: number): void {
    if (this.move?.(9)) this.finish();
    if (now - this.looked < 200) return;
    this.looked = now;
    const { air, dim, tall, version } = r;
    const next = JSON.stringify([r.pose, r.craft, air, dim, tall, version]);
    if (next !== this.shown) r.draw(now / 1000, 9);
    this.shown = next;
    this.onframe();
  }

  private finish(): void {
    this.move = null;
    const { done } = this;
    this.done = null;
    done?.();
  }

  /** Ends what the camera is doing; it stays where it is. */
  stop(): void {
    this.stopped = true;
    this.finish();
  }
  private stopped = false;

  /** The camera flies to another place on the map. */
  travel(to: Partial<MapPose>, seconds: number, look: Look = PLAIN): Promise<void> {
    this.finish();
    const r = this.relief;
    if (!r) return Promise.resolve();
    const a = { ...r.pose };
    const b = { ...a, ...to };
    const was: Look = { air: r.air, dim: r.dim, tall: r.tall };
    this.middle = b;
    this.drift = 0;
    // Over a long way it climbs first, so that one sees where it goes.
    const far = (Math.hypot(b.u - a.u, b.v - a.v) * 10) / r.unit(0.5);
    const up = 0.5 * share(far / (a.dist + b.dist) - 0.25);
    let t = this.calm() ? 1 : 0;
    const set = () => {
      const e = ease(t);
      const dist = Math.exp(mix(Math.log(a.dist), Math.log(b.dist), e));
      Object.assign(r.pose, {
        ...{ u: mix(a.u, b.u, e), v: mix(a.v, b.v, e), h: mix(a.h, b.h, e) },
        dist: dist * (1 + up * Math.sin(Math.PI * e)),
        turn: a.turn + turnTo(a.turn, b.turn) * e,
        tilt: mix(a.tilt, b.tilt, e),
        fov: mix(a.fov, b.fov, e),
        ...{ sx: mix(a.sx, b.sx, e), sy: mix(a.sy, b.sy, e) },
      });
      r.air = mix(was.air, look.air, e);
      r.dim = mix(was.dim, look.dim, e);
      r.tall = mix(was.tall, look.tall, e);
    };
    return new Promise((ok) => {
      this.done = ok;
      this.move = (dt) => {
        t = Math.min(1, t + dt / seconds);
        set();
        return t >= 1;
      };
    });
  }

  /** Height of the picture as an angle; the films are cut to fill the window. */
  private filmed(fov: number): number {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const cut = Math.min(1, 1.6 / (w / Math.max(1, h)));
    return (2 * Math.atan(1.0508 * cut * Math.tan((fov * DEG) / 2))) / DEG;
  }

  private stand(s: Sight, film: boolean): void {
    const r = this.relief!;
    const { h, dist, turn, tilt } = s;
    const fov = film ? this.filmed(s.fov) : s.fov;
    Object.assign(r.pose, { ...r.at(s.lat, s.lon), h, dist, turn, tilt, fov, sx: 0, sy: 0 });
    Object.assign(r, lookAt(dist));
  }

  private async play(name: string): Promise<boolean> {
    const { way } = this;
    way.src = `${this.base}home/${name}.mp4`;
    way.playbackRate = 1.25;
    // With a poor connection it may never come: then the way is taken without it.
    const begun = way.play().then(
      () => true,
      () => false,
    );
    const late = new Promise<false>((ok) => setTimeout(ok, PATIENCE.begin, false));
    if (await Promise.race([begun, late])) return true;
    way.pause();
    return false;
  }

  /** Flies along with a film until the map or the film is alone. */
  private follow(sight: (t: number) => Sight, until: (dist: number, t: number) => boolean) {
    this.finish();
    const r = this.relief!;
    r.craft.show = 0;
    r.light(DAWN, true);
    r.between = true;
    let last = -1;
    let moved = performance.now();
    return new Promise<void>((ok) => {
      this.done = ok;
      this.move = () => {
        const t = Math.min(RISE, this.way.currentTime);
        // A film that got stuck, or that the browser has paused, must not hold anybody up.
        if (t !== last) [last, moved] = [t, performance.now()];
        else if (performance.now() - moved > PATIENCE.stuck) return true;
        const s = sight(t);
        this.stand(s, true);
        this.way.style.opacity = String(1 - mapShare(s.dist));
        return until(s.dist, t) || this.way.ended;
      };
    });
  }

  /** From the first picture up to the map. `begun` is called when the film covers what was there. */
  async rise(begun: () => void): Promise<void> {
    if (!this.ready) return begun();
    if (!this.calm() && (await this.play('rise'))) {
      this.way.style.opacity = '1';
      this.run(true);
      setTimeout(begun, 120);
      await this.follow(riseAt, (dist) => mapShare(dist) >= 1);
      this.relief!.between = false;
    } else {
      this.stand(riseAt(RISE), false);
      this.run(true);
      begun();
    }
    this.way.style.opacity = '0';
    this.way.pause();
  }

  /** From the map down to the first picture. */
  async sink(): Promise<void> {
    if (!this.ready || this.calm()) return;
    const r = this.relief!;
    r.route(null, null);
    r.light(DAWN);
    const top = riseAt(RISE);
    const { h, dist, turn, tilt } = top;
    const fov = this.filmed(top.fov);
    const at = r.at(top.lat, top.lon);
    await this.travel({ ...at, h, dist, turn, tilt, fov, sx: 0, sy: 0 }, 1.2, lookAt(dist));
    this.way.style.opacity = '0';
    if (!(await this.play('fall'))) return;
    await this.follow(
      (t) => riseAt(RISE - t),
      (_, t) => t >= RISE - 0.05,
    );
    r.between = false;
  }

  /** Down from the map to the aircraft; `each` hears the time and how much of the map is in the picture. */
  async fall(
    at: MapPoint,
    heading: number,
    each: (t: number, share: number) => void,
  ): Promise<void> {
    const r = this.relief;
    if (!r) return;
    const s = fallAt(0, heading);
    r.reveal(99);
    r.between = true;
    this.stopped = false;
    await this.travel({ ...at, ...s, sx: 0, sy: 0 }, 1.3, lookAt(s.dist));
    if (this.stopped) return;
    const begin = performance.now();
    await new Promise<void>((ok) => {
      this.done = ok;
      this.move = () => {
        const t = (performance.now() - begin) / 1000;
        const now = fallAt(t, heading);
        Object.assign(r.pose, { ...at, ...now, sx: 0, sy: 0 });
        Object.assign(r, lookAt(now.dist));
        each(t, mapShare(now.dist));
        return t >= FALL.seconds;
      };
    });
  }

  /** Heights along an approach are drawn larger, so that a few feet can be seen. */
  private drawn(strip: Strip, w: Pick<Moment, 'past' | 'side' | 'above'>): MapPoint {
    const p = fromStrip(strip, { ...w, above: 0 });
    const r = this.relief!;
    const at = r.at(p.lat / DEG, p.lon / DEG);
    return { ...at, h: Math.max(p.height, r.ground(at.u, at.v)) + 4 + Math.max(0, w.above) * 2.1 };
  }

  /** Shows an approach from its side, with the way as it should have been. */
  showLanding({ strip, way }: Landed, room: { right: number }): void {
    const r = this.relief;
    if (!r?.ready || !strip || way.length < 4) return;
    const look = { air: 0.28, dim: 0, tall: 1.6 };
    Object.assign(r, look);
    r.route(null, null);
    r.trail(
      way.map((w) => this.drawn(strip, w)),
      way
        .filter((w) => pathAbove(w.past, strip.length) > 0)
        .map(({ past }) =>
          this.drawn(strip, { past, side: 0, above: pathAbove(past, strip.length) }),
        ),
      [
        [0, -0.5],
        [strip.length, -0.5],
        [strip.length, 0.5],
        [0, 0.5],
      ].map(([past, side]) =>
        this.drawn(strip, { past: past!, side: side! * strip.width, above: 0 }),
      ) as [MapPoint, MapPoint, MapPoint, MapPoint],
    );
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const wide = Math.max(1, 1.5 / (w / Math.max(1, h)));
    const from = Math.max(-4100, way[0]!.past);
    const to = way.at(-1)!.past;
    const middle = this.drawn(strip, { past: (from + to) / 2, side: 0, above: 0 });
    const turn = strip.course / DEG - 84;
    const dist = Math.max(5200, (to - from) * 1.95) * wide;
    const pose = { ...middle, dist, turn, tilt: 22, fov: 32, sx: room.right / 2, sy: -h * 0.02 };
    Object.assign(r.pose, { ...pose, dist: dist * 1.8, tilt: 38, turn: turn - 14 });
    void this.travel(pose, 2.2, look);
  }

  /** Puts the aircraft on a moment of the approach. */
  standOn(strip: Strip, w: Moment): void {
    if (this.relief)
      Object.assign(this.relief.craft, { ...this.drawn(strip, w), turn: w.turn, show: 1 });
  }

  /** Place on the screen of a moment of the approach. */
  screenOf(strip: Strip, w: Moment): { x: number; y: number } {
    return this.relief!.project(this.drawn(strip, w));
  }

  /** Where the camera stands to show a flight. `room` is the part of the window left for the map, pixels. */
  sightOf(from: string, to: string | null, room: { left: number; bottom: number }) {
    const r = this.relief!;
    const a = spotOf(from)!;
    const b = spotOf(to);
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const wide = Math.max(1, 1.45 / (w / Math.max(1, h)));
    const p = r.at(a.lat, a.lon);
    const base = { h: 0, turn: 14, tilt: 44, fov: 32, sx: -room.left / 2, sy: room.bottom / 2 };
    if (!b) return { ...base, ...p, dist: (a.airport ? 34_000 : 52_000) * wide };
    const q = r.at(b.lat, b.lon);
    const way = wayBetween(a, b).nm * NM;
    const middle = { u: (p.u + q.u) / 2, v: (p.v + q.v) / 2 };
    return { ...base, ...middle, tilt: 47, dist: Math.min(150_000, (18_000 + way * 2.3) * wide) };
  }

  /** The whole way of a flight in the part of the window that is left of the panels, pixels. */
  sightOver(
    places: readonly { lat: number; lon: number }[],
    room: { left: number; bottom: number },
  ) {
    const r = this.relief!;
    const at = places.map((p) => r.at(p.lat, p.lon));
    const [us, vs] = [at.map((p) => p.u), at.map((p) => p.v)];
    const [w, e, n, s] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    const middle = { u: (w + e) / 2, v: (n + s) / 2 };
    const { clientWidth: wide, clientHeight: high } = this.canvas;
    const m = 10 / r.unit(middle.v);
    // Meters that have to fit beside the drawer and above the profile.
    const across = ((e - w) * m + 16_000) / Math.max(0.2, 1 - room.left / wide);
    const deep = ((s - n) * m * 1.12 + 20_000) / Math.max(0.2, 1 - room.bottom / high);
    const dist = Math.max(deep, (across * high) / wide) * 1.75;
    return {
      ...{ ...middle, h: 0, turn: 0, tilt: 54, fov: 32 },
      ...{ sx: -room.left / 2, sy: room.bottom / 2 },
      dist: Math.min(210_000, Math.max(38_000, dist)),
    };
  }

  close(): void {
    this.run(false);
    this.finish();
    this.relief?.dispose();
    this.relief = null;
  }
}
