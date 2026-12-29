import {
  CARD,
  meterOf,
  project,
  type TabletKey,
  type TabletMap,
  type TabletSpace,
  type TabletView,
  TABLET,
  ROWS,
  rowBox,
} from '../render/cockpit/tablet-screen.ts';
import type { MapPlace } from '../render/cockpit/gps-screen.ts';
import { DEG, EARTH_A, type Geo, type Vec3 } from '../sim/math/geo.ts';
import type { Avionics } from '../sim/nav/avionics.ts';
import { type Place, placesOf } from '../sim/nav/gps.ts';
import type { StationList } from '../sim/nav/stations.ts';
import { geoOf, NM, wayTo } from '../sim/nav/waves.ts';
import { nice, runwaysOf, spotOf, type Wind, windOn } from './flight-plan.ts';
import { inside } from './route.ts';

const RANGES = [2, 4, 8, 15, 30];
const FT = 0.3048;
const [W, H] = [TABLET.width, TABLET.height];
/** So far ahead the ground is shown, nautical miles, and in how many pieces. */
const AHEAD = 10;
const SLICES = 80;
/** A finger that comes down this close to a place means it, pixels. */
const FINGER = 26;
/** Below this speed it does not show what lies ahead, m/s. */
const SLOW = 18;

/** What it knows of the aircraft and the world. It has a receiver and a battery of its own. */
export interface TabletWorld {
  at(): Geo;
  velocity(): Vec3;
  /** Direction of the nose, true, rad. */
  heading(): number;
  /** Magnetic north against true north, rad. */
  north(): number;
  /** Height of the ground, m. */
  ground(g: Geo): number;
  /** Wind near the ground. */
  wind(): Wind;
}

type Named = MapPlace & { name: string };

/** Pages and keys of the tablet. The plan is that of the GPS: a change on one shows on both. */
export class Tablet {
  range = 8;
  /** North at the top, or the way of the aircraft. */
  north = false;
  spaces = true;
  page: 'map' | 'route' = 'map';
  private pushed = { x: 0, y: 0 };
  private card: string | null = null;
  private top = 0;
  private places: Named[] = [];
  private runways: [number, number, number, number][] = [];
  /** Radio beacons and airports as the GPS knows them. */
  private known: Place[] = [];

  constructor(
    private readonly avionics: Avionics,
    private readonly world: TabletWorld,
    /** Things worth seeing, with their places in degrees. */
    private readonly sights: readonly { id: string; name: string; lat: number; lon: number }[],
    private readonly air: readonly TabletSpace[],
  ) {}

  use(list: StationList): void {
    this.known = placesOf(list);
    const sight = this.sights.map((s): Named => ({ ...s, kind: 'point' }));
    this.places = [
      ...this.known.map(({ id, name, kind, at }): Named => ({
        id,
        name,
        kind,
        lat: at[0]!,
        lon: at[1]!,
      })),
      ...sight,
    ];
    this.runways = list.airports.flatMap((a) =>
      a.runways.map((r): [number, number, number, number] => [
        ...([r.ends[0]![0]!, r.ends[0]![1]!] as const),
        ...([r.ends[1]![0]!, r.ends[1]![1]!] as const),
      ]),
    );
  }

  reset(): void {
    this.page = 'map';
    this.card = null;
    this.pushed = { x: 0, y: 0 };
    this.top = 0;
  }

  get map(): TabletMap {
    const { world, avionics, pushed } = this;
    const { plan, index, from } = avionics.gps;
    const v = world.velocity();
    const speed = Math.hypot(v.x, v.z);
    const heading = world.heading();
    return {
      ...{ here: world.at(), heading, range: this.range, pushed },
      up: this.north ? 0 : speed > 5 ? Math.atan2(v.x, -v.z) : heading,
      places: this.places,
      runways: this.runways,
      plan: plan.map(({ id, name, at, kind }) => ({ id, name, kind, lat: at[0]!, lon: at[1]! })),
      next: index,
      from: from && { lat: from.lat / DEG, lon: from.lon / DEG },
      spaces: this.spaces ? this.air : [],
    };
  }

  /** Closer or farther on the map, up or down in the list. */
  step(by: number): void {
    if (this.page === 'route') {
      const last = Math.max(0, this.avionics.gps.plan.length - ROWS);
      this.top = Math.max(0, Math.min(last, this.top + by));
      return;
    }
    const k = RANGES.indexOf(this.range) + by;
    const next = RANGES[Math.max(0, Math.min(RANGES.length - 1, k))]!;
    this.range = next;
  }

  /** A finger pushes the map; shares of the picture. */
  push(x: number, y: number): void {
    if (this.page !== 'map') return;
    const m = meterOf(this.range);
    this.pushed = { x: this.pushed.x + x * W * m, y: this.pushed.y + y * H * m };
  }

  /** A finger on the glass, shares from the upper left corner. */
  touch(x: number, y: number): void {
    const [px, py] = [x * W, y * H];
    const within = (b: { x: number; y: number; w: number; h: number }) =>
      px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h;
    const key = this.keys().findLast(within);
    if (key) return this.answer(key.id);
    const { gps } = this.avionics;
    if (this.page === 'route') {
      const k = Array.from({ length: ROWS }, (_, n) => n).find((n) => within(rowBox(n)));
      const place = k === undefined ? undefined : gps.plan[this.top + k];
      if (place) gps.direct(place);
      return;
    }
    if (this.card && within(CARD)) return;
    const p = project(this.map);
    let [best, least] = [null as string | null, FINGER];
    for (const s of this.places) {
      const [a, b] = p.at(s.lat, s.lon);
      const far = Math.hypot(a - px, b - py);
      // An airport counts more than a beacon on its ground.
      if (far < least - (s.kind === 'airport' ? 0 : 6)) [best, least] = [s.id + s.kind, far];
    }
    this.card = best;
  }

  private answer(id: string): void {
    const { gps } = this.avionics;
    const [what, number] = id.split(' ');
    if (what === 'in' || what === 'out') this.step(what === 'in' ? -1 : 1);
    else if (what === 'north') this.north = !this.north;
    else if (what === 'air') this.spaces = !this.spaces;
    else if (what === 'route' || what === 'map') {
      this.page = what;
      this.card = null;
      this.top = 0;
    } else if (what === 'here') this.pushed = { x: 0, y: 0 };
    else if (what === 'close') this.card = null;
    else if (what === 'clear') {
      gps.clear();
      this.avionics.source = 'nav';
    } else if (what === 'drop') {
      gps.remove(Number(number));
      this.step(0);
    } else if (what === 'direct' || what === 'add') {
      const place = this.chosen;
      if (!place) return;
      const target: Place = this.known.find((k) => k.id === place.id && k.kind === place.kind) ?? {
        ...{ id: place.id, name: place.name, kind: place.kind },
        at: [place.lat, place.lon, 0],
      };
      if (what === 'direct') gps.direct(target);
      else gps.add(target);
      // Whoever sends the aircraft somewhere wants to be led there.
      this.avionics.source = 'gps';
      this.card = null;
    }
  }

  private get chosen(): Named | null {
    return this.places.find((s) => s.id + s.kind === this.card) ?? null;
  }

  private keys(): TabletKey[] {
    const { gps } = this.avionics;
    if (this.page === 'route') {
      const rows = gps.plan.slice(this.top, this.top + ROWS).map((_, k): TabletKey => {
        const b = rowBox(k);
        return {
          id: `drop ${this.top + k}`,
          text: '×',
          x: b.x + b.w - 58,
          y: b.y + 4,
          w: 52,
          h: 44,
        };
      });
      const foot = { y: H - 54, h: 44 };
      return [
        ...rows,
        { id: 'map', text: 'Map', x: 16, w: 110, ...foot },
        ...(gps.plan.length ? [{ id: 'clear', text: 'Clear', x: 136, w: 110, ...foot }] : []),
        ...(gps.plan.length > ROWS
          ? [
              { id: 'in', text: 'Up', x: W - 236, w: 105, ...foot },
              { id: 'out', text: 'Down', x: W - 121, w: 105, ...foot },
            ]
          : []),
      ];
    }
    const side = { x: W - 84, w: 72, h: 50 };
    const away = Math.hypot(this.pushed.x, this.pushed.y) > 50;
    return [
      { id: 'in', text: '+', y: 74, ...side },
      { id: 'out', text: '−', y: 130, ...side },
      { id: 'north', text: this.north ? 'North' : 'Track', y: 196, ...side },
      { id: 'air', text: 'Air', y: 252, ...side, lit: this.spaces },
      { id: 'route', text: 'Route', y: 308, ...side },
      ...(away ? [{ id: 'here', text: 'Here', y: 374, ...side, lit: true }] : []),
      ...(this.card
        ? [
            { id: 'close', text: '×', x: CARD.x + CARD.w - 52, y: CARD.y + 8, w: 44, h: 42 },
            { id: 'direct', text: 'Fly there', ...this.under(0) },
            { id: 'add', text: 'Add to route', ...this.under(1) },
          ]
        : []),
    ];
  }

  private under(k: number) {
    const w = (CARD.w - 46) / 2;
    return { x: CARD.x + 18 + k * (w + 10), y: CARD.y + CARD.h - 60, w, h: 46, lit: k === 0 };
  }

  private three(a: number): string {
    const deg = Math.round((a - this.world.north()) / DEG);
    return `${String(((deg % 360) + 360) % 360 || 360).padStart(3, '0')}°`;
  }

  /** Everything the screen shows now. */
  view(): TabletView {
    const { world } = this;
    const { gps } = this.avionics;
    const here = world.at();
    const v = world.velocity();
    const speed = Math.hypot(v.x, v.z);
    const next = gps.plan[gps.index];
    const way = next && wayTo(geoOf(next.at), here);
    const minutes = (m: number) => (speed > SLOW ? clock(m / speed) : '--');
    return {
      title: next?.name ?? 'No route',
      fields: [
        ['Distance', way ? `${far(way.over)} nm` : '--'],
        ['Course', way ? this.three(way.bearing + Math.PI) : '--'],
        ['Time', way ? minutes(way.over) : '--'],
        ['Speed', `${Math.round(speed / 0.514444)} kt`],
        ['Height', nice(Math.round(here.height / FT / 10) * 10)],
      ],
      map: this.map,
      ahead: this.page === 'map' && speed > SLOW ? this.ahead(here, v, speed) : null,
      list: this.page === 'route' ? this.list(here, speed) : null,
      card: this.page === 'map' ? this.about(here) : null,
      keys: this.keys(),
    };
  }

  /** The ground along the plan, or straight ahead without one. */
  private ahead(here: Geo, v: Vec3, speed: number): TabletView['ahead'] {
    const { gps } = this.avionics;
    const flat = { x: Math.cos(here.lat) * EARTH_A, y: EARTH_A };
    const stops: { lat: number; lon: number; id: string }[] = [];
    for (const p of gps.plan.slice(gps.index)) stops.push({ ...geoOf(p.at), id: p.id });
    if (gps.leg?.passed) stops.shift();
    // Behind the last place it goes straight on.
    const last = stops.at(-1);
    const before = stops.at(-2) ?? here;
    const [dx, dy] = last
      ? [(last.lon - before.lon) * flat.x, (last.lat - before.lat) * flat.y]
      : [v.x, -v.z];
    const long = Math.max(1, Math.hypot(dx, dy));
    const from = last ?? here;
    stops.push({
      ...{ lat: from.lat + (dy / long) * ((AHEAD * NM) / flat.y), id: '' },
      lon: from.lon + (dx / long) * ((AHEAD * NM) / flat.x),
    });
    const slices: { nm: number; groundFt: number }[] = [];
    const marks: { nm: number; id: string }[] = [];
    const bands: NonNullable<TabletView['ahead']>['bands'] = [];
    const open = new Map<TabletSpace, (typeof bands)[number]>();
    let [a, k, done] = [{ lat: here.lat, lon: here.lon }, 0, 0];
    const lengthTo = (b: { lat: number; lon: number }) =>
      Math.hypot((b.lon - a.lon) * flat.x, (b.lat - a.lat) * flat.y) / NM;
    let leg = lengthTo(stops[0]!);
    for (let n = 0; n <= SLICES; n++) {
      const nm = (AHEAD * n) / SLICES;
      while (nm - done > leg && k < stops.length - 1) {
        done += leg;
        marks.push({ nm: done, id: stops[k]!.id });
        a = stops[k++]!;
        leg = lengthTo(stops[k]!);
      }
      const t = Math.min(1, (nm - done) / Math.max(0.001, leg));
      const b = stops[k]!;
      const [lat, lon] = [a.lat + (b.lat - a.lat) * t, a.lon + (b.lon - a.lon) * t];
      const ground = this.world.ground({ lat, lon, height: 0 });
      slices.push({ nm, groundFt: Math.max(0, ground) / FT });
      if (!this.spaces) continue;
      for (const s of this.air) {
        const is = inside(s.ring, lat / DEG, lon / DEG);
        const band = open.get(s);
        if (is && band) band.to = nm;
        else if (is) {
          const more = { from: nm, to: nm, lowFt: s.lowFt, highFt: s.highFt, kind: s.kind };
          open.set(s, more);
          bands.push(more);
        } else if (band) open.delete(s);
      }
    }
    const slope = (v.y / FT / speed) * NM;
    // A bump in the air is no climb.
    const steady = Math.abs(slope) < 90 ? 0 : slope;
    return { nm: AHEAD, slices, altitudeFt: here.height / FT, slope: steady, bands, marks };
  }

  private list(here: Geo, speed: number): NonNullable<TabletView['list']> {
    const { gps } = this.avionics;
    let [before, sum] = [here as { lat: number; lon: number }, 0];
    const rows = gps.plan.map((p, k) => {
      if (k < gps.index) return { name: p.name, text: 'Behind you', side: '', lit: false };
      const at = geoOf(p.at);
      const { over, bearing } = wayTo(at, { ...before, height: 0 });
      before = at;
      sum += over;
      return {
        ...{ name: p.name, lit: k === gps.index },
        text: `${this.three(bearing + Math.PI)}, ${far(over)} nm`,
        side: speed > SLOW ? `in ${clock(sum / speed)}` : `${far(sum)} nm`,
      };
    });
    const total = speed > SLOW ? `, ${clock(sum / speed)} at this speed` : '';
    return {
      rows: rows.slice(this.top, this.top + ROWS),
      empty: 'No places yet. Touch one on the map, then add it.',
      foot: rows.length ? `${far(sum)} nm to go${total}` : '',
    };
  }

  /** What a card says about the place that was touched. */
  private about(here: Geo): TabletView['card'] {
    const place = this.chosen;
    if (!place) return null;
    const at = { lat: place.lat * DEG, lon: place.lon * DEG, height: 0 };
    const { over, bearing } = wayTo(at, here);
    const way = `${far(over)} nm, ${this.three(bearing + Math.PI)}`;
    const airport = spotOf(place.id)?.airport;
    if (!airport || place.kind !== 'airport') {
      return { name: place.name, text: way, lines: [] };
    }
    const wind = this.world.wind();
    const high = `${nice(airport.runways[0]!.ends[0]!.elevationFt)} ft high`;
    // First those on which one would land now: into the wind.
    const into = (r: { course: number }) => Number(windOn(wind, r.course).ahead > -1);
    const lines = runwaysOf(airport, wind)
      .toSorted((a, b) => into(b) - into(a))
      .slice(0, 5)
      .map((r): [string, string] => {
        const { ahead, across } = windOn(wind, r.course);
        const is = `${Math.abs(Math.round(ahead))} kt ${ahead < -0.5 ? 'tail' : 'head'}`;
        return [r.name, `${nice(r.lengthFt)} ft, ${is}, ${Math.round(across)} cross`];
      });
    return { name: `${place.name} ${place.id}`, text: `${way}, ${high}`, lines };
  }
}

const far = (m: number) => (m / NM).toFixed(m < 100 * NM ? 1 : 0);
function clock(s: number): string {
  if (!Number.isFinite(s) || s > 35_999) return '--';
  const all = Math.round(s / 60);
  return all < 60 ? `${Math.max(1, all)} min` : `${Math.floor(all / 60)} h ${all % 60}`;
}
