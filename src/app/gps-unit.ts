import {
  type GpsView,
  type Key,
  type Line,
  lineBox,
  LINES,
  type MapPlace,
  SCREEN,
} from '../render/cockpit/gps-screen.ts';
import { DEG } from '../sim/math/geo.ts';
import type { Avionics } from '../sim/nav/avionics.ts';
import { type Alert, NEEDED, type Place, placesOf } from '../sim/nav/gps.ts';
import type { StationList } from '../sim/nav/stations.ts';
import { geoOf, NM, wayTo } from '../sim/nav/waves.ts';

/** Which unit is in the cabin: under a hood on the shield, or portable on the yoke. */
export const GPS_UNITS = ['dash', 'yoke'] as const;
export type GpsUnitName = (typeof GPS_UNITS)[number];
export type GpsButton = 'near' | 'direct' | 'plan' | 'in' | 'out';

const RANGES = [1, 2, 5, 10, 20, 40];
const [W, H] = [SCREEN.width, SCREEN.height];
const KEY = { h: 38, y: H - 46 };
type Page = 'map' | 'near' | 'direct' | 'plan';
const TITLES = { near: 'Nearest airports', direct: 'Fly direct to', plan: 'Flight plan' };

/** Pages and keys of the GPS. The way itself is worked out by `avionics.gps`. */
export class GpsUnit {
  page: Page = 'map';
  range = 5;
  private top = 0;
  private places: Place[] = [];
  private marks: MapPlace[] = [];
  private runways: [number, number, number, number][] = [];

  constructor(
    private readonly avionics: Avionics,
    /** Magnetic north against true north, rad. */
    private readonly north: () => number,
    /** A unit with keys of its own needs none on the map. */
    readonly name: GpsUnitName,
  ) {
    avionics.gpsOwnBattery = name === 'yoke';
  }

  use(list: StationList): void {
    this.places = placesOf(list);
    this.marks = this.places.map(({ id, kind, at }) => ({ id, kind, lat: at[0]!, lon: at[1]! }));
    this.runways = list.airports.flatMap((a) =>
      a.runways.map((r): [number, number, number, number] => [
        r.ends[0]![0]!,
        r.ends[0]![1]!,
        r.ends[1]![0]!,
        r.ends[1]![1]!,
      ]),
    );
  }

  reset(): void {
    this.page = 'map';
    this.range = 5;
    this.top = 0;
  }

  press(button: GpsButton): void {
    if (button === 'in' || button === 'out') this.step(button === 'in' ? -1 : 1);
    else this.open(this.page === button ? 'map' : button);
  }

  /** Closer or farther on the map, up or down in a list. */
  step(by: number): void {
    if (this.page !== 'map') {
      this.top = Math.max(0, Math.min(this.top + by * LINES, this.last));
      return;
    }
    const k = RANGES.indexOf(this.range) + by;
    this.range = RANGES[Math.max(0, Math.min(RANGES.length - 1, k))]!;
  }

  private get last(): number {
    const count = this.lines().length;
    return Math.max(0, Math.ceil(count / LINES) - 1) * LINES;
  }

  private open(page: Page): void {
    this.page = page;
    this.top = 0;
  }

  /** A finger on the screen, shares from the upper left corner. */
  touch(x: number, y: number): void {
    const [px, py] = [x * W, y * H];
    const inside = (b: { x: number; y: number; w: number; h: number }) =>
      px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h;
    const key = this.keys().find(inside);
    if (key) return this.answer(key.id);
    if (this.page === 'map') return;
    const line = Array.from({ length: LINES }, (_, k) => k).find((k) => inside(lineBox(k)));
    if (line === undefined) return;
    const place = this.lines()[this.top + line];
    if (!place) return;
    this.avionics.gps.direct(place);
    this.open('map');
  }

  private answer(id: string): void {
    const { gps } = this.avionics;
    const [what, number] = id.split(' ');
    if (what === 'map') this.open('map');
    else if (what === 'near' || what === 'direct' || what === 'plan') this.open(what);
    else if (what === 'in' || what === 'out') this.press(what);
    else if (what === 'up' || what === 'down') this.step(what === 'up' ? -1 : 1);
    else if (what === 'lead') this.lead();
    else if (what === 'clear') {
      gps.clear();
      this.avionics.source = 'nav';
    } else if (what === 'line') {
      const place = this.lines()[Number(number)];
      if (this.page === 'plan') gps.remove(Number(number));
      else if (place) gps.add(place);
      this.top = Math.min(this.top, this.last);
    }
  }

  /** The first course indicator, and with it the autopilot, follows the plan or the radio. */
  lead(): void {
    const { avionics } = this;
    avionics.source = avionics.source === 'gps' ? 'nav' : 'gps';
  }

  private lines(): Place[] {
    const { gps } = this.avionics;
    if (this.page === 'plan') return gps.plan;
    if (this.page === 'direct') return this.places.toSorted((a, b) => a.id.localeCompare(b.id));
    if (!gps.found) return [];
    const far = new Map(this.places.map((p) => [p, wayTo(geoOf(p.at), gps.here).over]));
    return this.places
      .filter((p) => p.kind === 'airport')
      .toSorted((a, b) => far.get(a)! - far.get(b)!);
  }

  private keys(): Key[] {
    const row = (list: [id: string, text: string, more?: Partial<Key>][]): Key[] => {
      const w = (W - 24 - (list.length - 1) * 8) / list.length;
      return list.map(([id, text, more], k) => ({
        id,
        text,
        x: 12 + k * (w + 8),
        y: KEY.y,
        w,
        h: KEY.h,
        ...more,
      }));
    };
    const { source, gps } = this.avionics;
    if (this.page === 'map') {
      // The keys of the portable one are beside its screen.
      if (this.name === 'yoke') return [];
      return row([
        ['near', 'Nearest'],
        ['direct', 'Direct to'],
        ['plan', 'Plan'],
        ['in', '+'],
        ['out', '−'],
      ]);
    }
    const count = this.lines().length;
    const marks = Array.from({ length: Math.min(LINES, count - this.top) }, (_, k): Key => {
      const b = lineBox(k);
      const plan = this.page === 'plan';
      const text = plan ? '×' : '+ Plan';
      const w = plan ? 44 : 92;
      return { id: `line ${this.top + k}`, text, x: b.x + b.w - w - 5, y: b.y + 4, w, h: b.h - 8 };
    });
    const more = this.last > 0;
    const paging: [string, string, Partial<Key>?][] = more
      ? [
          ['up', '▲', { dim: this.top === 0 }],
          ['down', '▼', { dim: this.top >= this.last }],
        ]
      : [];
    if (this.page !== 'plan') return [...marks, ...row([['map', 'Map'], ...paging])];
    const leads = source === 'gps';
    return [
      ...marks,
      ...row([
        ['map', 'Map'],
        ['lead', leads ? 'Leads NAV 1' : 'Lead NAV 1', { lit: leads, dim: !gps.plan.length }],
        ['clear', 'Clear', { dim: !gps.plan.length }],
        ...paging,
      ]),
    ];
  }

  /** What comes next, in words. */
  private tell({ to, at, turn, seconds }: Alert, course: string): string {
    const when = seconds === null ? '' : ` in ${Math.max(1, Math.ceil(seconds))} s`;
    if (!to) return `${at.id}${when}`;
    if (Math.abs(turn) < 10 * DEG) return `${to.id} next, ${course}${when}`;
    return `Turn ${turn > 0 ? 'right' : 'left'} to ${course}${when}`;
  }

  view(): GpsView {
    const { avionics } = this;
    const { gps } = avionics;
    const { leg, found, alert } = gps;
    const north = this.north();
    const degrees = (a: number) =>
      `${String((Math.round((a - north) / DEG) + 720) % 360 || 360).padStart(3, '0')}°`;
    const far = (nm: number) => nm.toFixed(nm < 100 ? 1 : 0);
    const time = (s: number | null | undefined) => {
      if (s === null || s === undefined || s > 35_999) return '--:--';
      const all = Math.round(s);
      const hours = Math.floor(all / 3600);
      const [m, rest] = [Math.floor((all % 3600) / 60), all % 60];
      const two = (v: number) => String(v).padStart(2, '0');
      return hours ? `${hours}:${two(m)} h` : `${m}:${two(rest)}`;
    };
    const line = (p: Place, k: number): Line => {
      const way = wayTo(geoOf(p.at), gps.here);
      const flown = this.page === 'plan' && this.top + k === gps.index;
      return {
        id: p.id,
        name: p.name,
        far: found ? `${far(way.over / NM)} nm` : '--.- nm',
        way: found ? degrees(way.bearing + Math.PI) : '---',
        lit: flown,
      };
    };
    const { from } = gps;
    return {
      on: avionics.gpsOn,
      fields: [
        ['TO', gps.plan[gps.index]?.id ?? '----'],
        ['DIST nm', leg ? far(leg.nm) : '--.-'],
        ['COURSE', leg ? degrees(leg.course) : '---'],
        ['SPEED kt', found ? String(Math.round(gps.speed / 0.514444)) : '---'],
        ['TIME', time(leg?.seconds)],
      ],
      list:
        this.page === 'map'
          ? null
          : {
              title: TITLES[this.page],
              lines: this.lines()
                .slice(this.top, this.top + LINES)
                .map(line),
              empty: found
                ? 'Empty. Add places from Nearest or Direct to.'
                : 'No position yet. It still looks for satellites.',
            },
      keys: this.keys(),
      search: found ? null : { signals: gps.signals, count: gps.satellites, needed: NEEDED },
      alert: alert && {
        text: this.tell(alert, degrees(alert.course)),
        // It blinks until the turn begins.
        lit: alert.seconds === null || Math.floor(alert.seconds * 2) % 2 === 0,
      },
      map: {
        here: gps.here,
        up: gps.track,
        range: this.range,
        places: this.marks,
        runways: this.runways,
        plan: gps.plan.map(({ id, at, kind }) => ({ id, kind, lat: at[0]!, lon: at[1]! })),
        next: gps.index,
        from: from && { lat: from.lat / DEG, lon: from.lon / DEG },
      },
    };
  }
}
