import { DEG, type Geo } from '../math/geo.ts';
import type { Ils, StationList, Vor } from './stations.ts';
import { geoOf, NM, shadow, strengthAt, wayTo } from './waves.ts';

/** What a navigation radio takes out of the air. */
export interface NavSignal {
  /** The station, or null while there is only noise. */
  station: { kind: 'vor'; of: Vor } | { kind: 'ils'; of: Ils } | null;
  /** 0 is noise, 1 is clear. */
  strength: number;
  /** Direction from the station to the aircraft as the station counts it, rad. Only of a VOR. */
  radial: number;
  /** Angle to the beam of a runway, shares of a full needle, positive when the beam is to the right. */
  beam: number;
  /** Angle to the way down, shares of a full needle, positive when the beam is above. */
  glide: number;
  glideStrength: number;
  /** Straight distance to the station that answers, nautical miles, or null. */
  dmeNm: number | null;
}

type Station = NonNullable<NavSignal['station']>;

/** The beam along a runway carries this far, and that for the way down, nautical miles. */
const BEAM_NM = 18;
const GLIDE_NM = 10;
/** A full needle of the way down, degrees. */
const GLIDE_FULL = 0.7;
/** Straight above a VOR lies a cone in which it says nothing: its half angle, rad. */
const CONE = 40 * DEG;
/** Height of antennas over the ground, m. */
const MAST = 8;
/** Seconds between two looks at what lies on the way. */
const LOOK = 0.7;

const share = (v: number) => Math.max(0, Math.min(1, v));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** What a beam loses beside its middle, dB. `off` is the angle to its middle, rad. */
function aside(off: number, back: boolean): number {
  const front = Math.abs(off) / DEG;
  const behind = 180 - front;
  if (front < 10) return 0;
  if (front < 35) return 6 * ((front - 10) / 25);
  if (back && behind < 10) return 6;
  return Math.min(60, 6 + 3 * Math.min(front - 35, back ? behind - 10 : 180));
}

/** One navigation radio with its own frequency. */
export class Receiver {
  readonly signal: NavSignal = {
    station: null,
    strength: 0,
    radial: 0,
    beam: 0,
    glide: 0,
    glideStrength: 0,
    dmeNm: null,
  };
  private tuned: Station[] = [];
  /** dB lost on the way for each tuned station. */
  private lost: number[] = [];
  private waited = 0;
  private time = 0;

  constructor(
    private khz: number,
    private list: StationList,
  ) {
    this.find();
  }

  get frequency(): number {
    return this.khz;
  }

  tune(khz: number): void {
    if (khz === this.khz) return;
    this.khz = khz;
    this.find();
  }

  /** Another region has other stations. */
  use(list: StationList): void {
    this.list = list;
    this.find();
  }

  private find(): void {
    this.tuned = [
      ...this.list.vors
        .filter((v) => v.khz === this.khz)
        .map((of) => ({ kind: 'vor' as const, of })),
      ...this.list.ils
        .filter((v) => v.khz === this.khz)
        .map((of) => ({ kind: 'ils' as const, of })),
    ];
    this.lost = this.tuned.map(() => 0);
    this.waited = LOOK;
    this.signal.station = null;
  }

  /** `power` is how well the radio is fed, 0 to 1. */
  update(p: Geo, ground: (p: Geo) => number, power: number, dt: number): void {
    const { signal, tuned } = this;
    this.time += dt;
    this.waited += dt;
    const look = this.waited >= LOOK || dt <= 0;
    if (look) this.waited = 0;
    // An antenna on the roof is never quite on the ground.
    const own = { ...p, height: p.height + 1 };
    let best: Station | null = null;
    let most = -1;
    tuned.forEach((s, k) => {
      const at = geoOf(s.of.at, s.kind === 'vor' ? MAST : 3);
      const way = wayTo(at, own);
      if (look) this.lost[k] = shadow(at, own, way.over, ground);
      let dB = strengthAt(s.kind === 'vor' ? s.of.reachNm : BEAM_NM, way.slant) - this.lost[k]!;
      if (s.kind === 'ils') dB -= aside(this.off(s.of, way.bearing), s.of.back);
      // Two runways can share a frequency. The one that was heard first stays.
      if (s === signal.station && dB > 0) dB += 100;
      if (dB > most) [best, most] = [s, dB];
    });
    signal.station = power > 0.4 ? best : null;
    signal.strength = signal.station ? share((most > 90 ? most - 100 : most) / 5) : 0;
    signal.glideStrength = 0;
    signal.dmeNm = null;
    if (signal.station) this.read(signal.station, own, power);
  }

  private off(ils: Ils, bearing: number): number {
    return wrap(bearing - (ils.course + 180) * DEG);
  }

  private read(s: Station, p: Geo, power: number): void {
    const { signal } = this;
    const way = wayTo(geoOf(s.of.at, 3), p);
    // Weak waves and those thrown back by hills make every needle wander.
    const restless = (rate: number, phase: number) =>
      (Math.sin(this.time * rate + phase) + Math.sin(this.time * rate * 1.73 + phase * 2.1)) / 2;
    const weak = 1 - signal.strength;
    if (s.kind === 'vor') {
      const above = Math.atan2(way.over, Math.max(1, way.up));
      const cone = share((above - CONE * 0.8) / (CONE * 0.4));
      signal.strength *= cone;
      const wander = (0.25 + 4 * weak + 14 * (1 - cone)) * restless(0.55, way.bearing * 21);
      signal.radial = wrap(way.bearing + (wander - s.of.variation) * DEG);
      if (s.of.dme) signal.dmeNm = way.slant / NM;
      return;
    }
    const { of: ils } = s;
    const off = this.off(ils, way.bearing);
    // Behind the antenna the same side of the runway gives the same needle.
    const side = Math.asin(Math.sin(off)) / DEG;
    signal.beam = side / ils.half + 0.25 * weak * restless(0.9, 1);
    if (ils.dme) signal.dmeNm = wayTo(geoOf(ils.dme, 3), p).slant / NM;
    if (!ils.glide || Math.abs(off) > 90 * DEG) return;
    const mast = wayTo(geoOf(ils.glide.at), p);
    const angle = Math.atan2(mast.up, mast.over) / DEG;
    const beside = Math.max(0, Math.abs(off) / DEG - 8);
    const dB = strengthAt(GLIDE_NM, mast.slant) - 2 * beside;
    signal.glideStrength = power * share(dB / 5) * share(angle / (0.3 * ils.glide.angle) - 0.5);
    signal.glide = glideNeedle(angle, ils.glide.angle) + 0.02 * restless(1.3, 2);
  }
}

/**
 * The way down is where two patterns of waves balance. They do so again at three times the angle, and
 * at twice the angle the needle works the wrong way round: that is why one meets it from below.
 */
export function glideNeedle(angle: number, wanted: number): number {
  const phase = Math.max(0.5, angle / wanted) * Math.PI;
  const off = -(wanted / Math.PI) * Math.sin(phase);
  return -off / GLIDE_FULL;
}
