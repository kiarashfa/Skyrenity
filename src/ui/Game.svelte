<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import '../styles/game.css';
  import type { BenchReport } from '../app/bench.ts';
  import {
    type FlightPlan,
    minutesOf,
    MOST_VIA,
    readPlan,
    runwayOf,
    SPOTS,
    spotOf,
    startOf,
    type Via,
    wayBetween,
    type Wind,
    windOf,
  } from '../app/flight-plan.ts';
  import type { Finished, Gauge, Hint, HudState, Progress, Simulator } from '../app/simulator.ts';
  import { prepareTask, setupOfTask } from '../app/task.ts';
  import { CHALLENGES } from '../data/challenges.ts';
  import { dayOf, weekOf } from '../game/daily.ts';
  import { levelFor } from '../sim/flight/help.ts';
  import { loadSettings, type SoundSettings } from '../audio/settings.ts';
  import { type Effects, effectsOf } from '../camera/effects.ts';
  import {
    loadView,
    prefersCalm,
    readView,
    saveView,
    type ViewSettings,
  } from '../camera/settings.ts';
  import { CARDINAL_PAINT } from '../data/aircraft/cessna-177b-paint.ts';
  import {
    type FlightSetup,
    ghostText,
    readFlight,
    readFlightFile,
    writeFlight,
    readGhost,
  } from '../app/flight-link.ts';
  import { saveFile } from '../app/save-file.ts';
  import {
    type Band,
    bandsOf,
    bestPlace,
    goodHeight,
    legsOf,
    ownPoint,
    PASSED,
    type Profile as WayProfile,
    profileOf,
    type Slice,
    SPACE_INK,
    stopsOf,
    totalsOf,
  } from '../app/route.ts';
  import { AIRSPACE } from '../data/map/airspace.ts';
  import { STATIONS } from '../data/stations/index.ts';
  import { windAt } from '../world/air-flow.ts';
  import { heldBy, hoursOf, type Line, readBook, titleOf } from '../app/book.ts';
  import { type KeptFlight, readKept, startOfKept, wordsOfKept } from '../app/kept.ts';
  import { LICENSES } from '../data/licenses.ts';
  import type { Skill } from '../game/career.ts';
  import { removeFlights } from '../platform/records.ts';
  import { hourOf, HOURS, NOW, timeOf } from '../data/hours.ts';
  import { SKY_LIST } from '../data/skies.ts';
  import { drawsSlowly } from '../platform/graphics.ts';
  import { load, save } from '../platform/store.ts';
  import { readSwitches, type Switches } from '../platform/switches.ts';
  import { DEG } from '../sim/math/geo.ts';
  import { askLive } from '../world/live-weather.ts';
  import { fromOwn, readChoice, toOwn, type WeatherChoice } from '../world/own-weather.ts';
  import { Ghost } from '../game/ghost.ts';
  import type { Help } from '../sim/flight/help.ts';
  import { SKIES, type Weather } from '../world/weather.ts';
  import { CARDINAL_LANDING } from '../data/aircraft/cessna-177b-landing.ts';
  import type { Landed } from '../game/flight-watch.ts';
  import { scoreLanding } from '../game/landing.ts';
  import { type Fault, faultOf } from '../game/fault.ts';
  import {
    bestOf,
    type Flight,
    flightsOf,
    join,
    lessonsOf,
    readEntry,
    triesOf,
  } from '../game/logbook.ts';
  import { planOf, prepare, setupOf } from '../app/school.ts';
  import { LESSONS } from '../data/lessons.ts';
  import type { Lesson } from '../game/lesson.ts';
  import { allFlights } from '../platform/records.ts';
  import { DRAWINGS } from '../data/drawings.ts';
  import Briefing from './Briefing.svelte';
  import Challenges, { type Chosen } from './Challenges.svelte';
  import CheckPanel from './Checklist.svelte';
  import Debrief from './Debrief.svelte';
  import FailurePanel from './Failures.svelte';
  import Home from './Home.svelte';
  import Loading from './Loading.svelte';
  import Logbook, { type BookPart } from './Logbook.svelte';
  import { lightAt, MapStage } from './map-stage.ts';
  import { navigate } from './nav.ts';
  import Over from './Over.svelte';
  import Pause from './Pause.svelte';
  import Photo from './Photo.svelte';
  import Radio from './Radio.svelte';
  import Replay from './Replay.svelte';
  import PicturePicker from './Picture.svelte';
  import Pins from './Pins.svelte';
  import Profile from './Profile.svelte';
  import { loadPrefs, type Prefs, readPrefs, savePrefs, STEPS, TEXT_SIZE } from './prefs.ts';
  import Result from './Result.svelte';
  import Ring from './Ring.svelte';
  import Settings, { type SettingsPart } from './Settings.svelte';
  import { cloudDot, cloudState, onCloudChange, unsaved } from '../lib/cloud/state.ts';
  import { holdChanges } from '../platform/changes.ts';
  import Setup, { type SetupPart } from './Setup.svelte';
  import School from './School.svelte';
  import Share, { type Sharing } from './Share.svelte';
  import Keys from './parts/Keys.svelte';
  import Tablet from './Tablet.svelte';
  import Task from './Task.svelte';
  import Teacher from './Teacher.svelte';
  import Tries from './Tries.svelte';
  import StationPanel from './Stations.svelte';
  import WeatherPicker from './Weather.svelte';

  type Screen =
    | 'home'
    | 'setup'
    | 'school'
    | 'challenges'
    | 'logbook'
    | 'settings'
    | 'loading'
    | 'flight'
    | 'debrief'
    | 'replay'
    | 'photo'
    | 'report'
    | 'message';

  /** Pages with something to choose on the map. */
  type Mapped = 'setup' | 'school' | 'challenges' | 'logbook';
  /** `user` is the home with the saved data open; Dropbox sends the player back to it. */
  let { begin }: { begin: 'home' | 'user' | Mapped } = $props();
  const homely = $derived(begin === 'home' || begin === 'user');

  const base = (import.meta.env.BASE_URL + '/').replace('//', '/');
  const NOTHING: Progress = { loaded: 0, network: 0, total: 50, stage: 'files' };

  let screen = $state<Screen>(untrack(() => (begin === 'user' ? 'settings' : begin)));
  /** The page can be seen before it can answer. */
  let live = $state(false);
  /** The camera is on its way from one page to another. */
  let moving = $state(false);
  let waiting = $state(false);

  // What is chosen. The page is also built where there is no window to ask.
  let prefs = $state<Prefs>(readPrefs(null, false));
  let plan = $state<FlightPlan>(readPlan(null));
  let hour = $state<number>(26.2);
  let cold = $state(false);
  let paint = $state<string>(CARDINAL_PAINT[0]!.id);
  let weather = $state<WeatherChoice>(readChoice(null));
  let view = $state<ViewSettings>(readView(null, false));
  let sound = $state<SoundSettings>({ on: true, volume: 0.7, radio: true, talk: false });
  let part = $state<SetupPart>('from');
  let over = $state<string | null>(null);
  /** A flight that came with a link or a file, until something else is planned. */
  let shared = $state.raw<{ ghost: Ghost | null; points: number | null; text: string } | null>(
    null,
  );
  /** Its help for the pilot, for this flight only. */
  let givenHelp = $state<Help | null>(null);
  /** The own flight, on its way into a link. */
  let sharing = $state.raw<Sharing | null>(null);
  let rival = $state<HTMLElement>();
  let sign = $state<HTMLElement>();
  let signFar = $state<HTMLElement>();
  /** The lesson that is open in the school, and whether the present flight is one. */
  let lesson = $state.raw<Lesson>(LESSONS[0]!);
  let taught = $state(false);
  /** The drawing before a lesson is open. */
  let briefing = $state(false);
  let passed = $state.raw<ReadonlySet<string>>(new Set());
  /** The challenge that is open, those of today and this week, and whether the flight is one. */
  let today = $state.raw(dayOf(CHALLENGES, new Date()));
  let week = $state.raw(weekOf(CHALLENGES, new Date()));
  let chosenTask = $state.raw<Chosen>({ task: today.challenge, key: today.key });
  let tasked = $state(false);
  let counts = $state(false);
  let flights = $state.raw<Flight[]>([]);
  /** How the challenge ended, and the best points before it. */
  let finished = $state.raw<Finished | null>(null);
  let bestTask = $state.raw<{ points: number; ghost: Ghost | null } | null>(null);
  let rivalFar = $state<HTMLElement>();
  /** What is open in the logbook. */
  let bookPart = $state<BookPart>('flights');
  let bookFlight = $state<string | null>(null);
  let bookAirport = $state('KSFO');
  let bookLicense = $state<string>(LICENSES[0]!.id);
  const book = $derived(readBook(flights));
  /** The flight that was laid aside, and whether the present one goes on from it. */
  let kept = $state.raw<Awaited<ReturnType<typeof readKept>>>(null);
  let resuming = $state.raw<KeptFlight | null>(null);
  /** A license that was earned a moment ago. */
  let earned = $state<string | null>(null);
  /** The tablet lies over the picture. */
  let tabletOn = $state(false);
  let tablet = $state<Tablet>();

  let root = $state<HTMLElement>();
  let mapCanvas = $state<HTMLCanvasElement>();
  let film = $state<HTMLVideoElement>();
  let way = $state<HTMLVideoElement>();
  let pins = $state<Pins>();
  let stage: MapStage | undefined;
  let share = $state(0);
  let size = $state({ w: 1440, h: 900 });

  // The flight.
  let flight = $state(0);
  let maps = $state(0);
  let canvas = $state<HTMLCanvasElement>();
  let simulator: Simulator | undefined;
  let progress = $state<Progress>(NOTHING);
  let hud = $state.raw<HudState | null>(null);
  let hint = $state.raw<Hint | null>(null);
  let ring = $state<Ring>();
  let aim = $state<HTMLElement>();
  let middle = $state<HTMLElement>();
  let falling = $state(false);
  let skip: (() => void) | null = null;
  let report = $state.raw<BenchReport | null>(null);
  let message = $state('');
  let stats = $state(false);
  /** The list of skies is open in flight, and what came of the last question for live weather. */
  let changing = $state(false);
  let tab = $state<'weather' | 'picture'>('weather');
  let news = $state('');
  let fresh = $state(false);
  /** The sky of this flight came from the weather service. */
  let credited = $state(false);
  let effects = $state.raw<Effects | null>(null);
  let map = $state<boolean | null>(null);
  let levers = $state<boolean | null>(null);
  let told = $state(false);
  let telling = 0;
  /** The last landing of this flight, and whether its news is still on the screen. */
  let landed = $state.raw<Landed | null>(null);
  let newLanding = $state(false);
  let fading = 0;
  let seen = false;
  let best = $state<number | null>(null);
  let debrief = $state<Debrief>();
  const points = $derived(landed && scoreLanding(landed.landing, CARDINAL_LANDING));

  const paused = $derived(screen === 'flight' && !!hud?.paused && !hud.over);
  const ended = $derived(screen === 'flight' && !!hud?.over);
  /** The lesson waits for an answer; arrow keys and controller then belong to its panel. */
  const asked = $derived(
    screen === 'flight' &&
      !hud?.over &&
      ((!!hud?.lesson && ['talk', 'missed', 'passed'].includes(hud.lesson.phase)) ||
        (!!hud?.task && hud.task.phase !== 'fly')),
  );
  /** The map with something to choose on it. */
  const mapped = $derived(['setup', 'school', 'challenges', 'logbook'].includes(screen));
  /** The page to which the flight goes back, by the name that buttons give it. */
  const homeName = $derived(taught ? 'school' : tasked ? 'challenges' : 'map');
  // A lesson speaks of speed, height and compass: outside they have to be there.
  const step = $derived(
    hud?.inside ? prefs.inside : Math.max(prefs.outside, hud?.lesson || hud?.task ? 2 : 0),
  );
  const units = $derived(hud?.lesson || hud?.task ? 'aviation' : prefs.units);
  const calm = () => prefs.moves === 'less';
  /** The whole interface grows with the window. */
  const scale = $derived(
    (size.w < 720 ? 1 : Math.max(0.8, Math.min(size.w / 1440, size.h / 900, 2))) *
      TEXT_SIZE[prefs.text],
  );

  const skyOfChoice = (c: WeatherChoice): Weather =>
    c.source === 'own' ? fromOwn(c.own) : SKIES[c.id];
  const wind = $derived<Wind>(windOf(skyOfChoice(weather)));
  const route = $derived.by(() => {
    const [a, b] = [spotOf(plan.from), spotOf(plan.to)];
    // The route drawer says it leg by leg.
    if (!a || !b || part === 'route' || plan.via?.length) return null;
    const { nm, course } = wayBetween(a, b);
    return {
      minutes: `${minutesOf(a, b, wind)} min`,
      more: `${nm.toFixed(0)} nm, course ${String(Math.round(course) % 360 || 360).padStart(3, '0')}°`,
    };
  });

  // ---- The way ------------------------------------------------------------------------------------

  /** The map knows its heights. */
  let known = $state(false);
  let spaces = $state(true);
  /** Radio beacons that lie on the map. */
  let beacons = $state.raw<Via[]>([]);
  const groundAt = (lat: number, lon: number) => {
    const r = stage?.relief;
    if (!r) return 0;
    const { u, v } = r.at(lat, lon);
    return r.ground(u, v);
  };
  const stops = $derived(stopsOf(plan));
  /** The way is looked at on the map only while one plans. */
  const planning = $derived(screen === 'setup' && known && stops.length > 1);
  const cruise = $derived(plan.cruiseFt ?? (planning ? goodHeight(stops, groundAt) : 2500));
  const legs = $derived(legsOf(stops, skyOfChoice(weather), cruise));
  const totals = $derived(totalsOf(legs));
  const profile = $derived<WayProfile | null>(planning ? profileOf(stops, cruise, groundAt) : null);
  const bands = $derived<Band[]>(profile ? bandsOf(profile, AIRSPACE) : []);

  async function readBeacons() {
    if (beacons.length) return;
    const { vors } = (await STATIONS['bay']?.()) ?? { vors: [] };
    const all = vors.map((v): Via => ({
      ...{ id: v.id, name: `${v.name} VOR`, kind: 'vor' },
      ...{ lat: v.at[0]!, lon: v.at[1]! },
    }));
    // Those outside of the map cannot be flown over.
    beacons = all.filter((v) => !!readPlan({ from: 'gate', via: [v] }).via);
  }
  const reachable = $derived([...PASSED, ...beacons]);

  /** Draws the way, the airspace around it and the wind at its height. */
  function drawWay() {
    const r = stage?.relief;
    if (!r?.ready) return;
    const open = screen === 'setup' && part === 'route';
    const shown = screen === 'setup' && !!profile && (open || !!plan.via?.length);
    if (shown) r.route(null, null);
    r.plan(
      shown
        ? profile!.slices.map((s) => ({
            ...r.at(s.lat, s.lon),
            ...{ h: Math.max(s.flownFt, s.groundFt + 60) * 0.3048, low: s.low },
          }))
        : null,
    );
    const met = new Set(bands.filter((b) => b.through).map((b) => b.space));
    r.airspace(
      open && spaces
        ? AIRSPACE.map((a) => ({
            ...{ color: SPACE_INK[a.kind], ring: a.ring, met: met.has(a) },
            ...{ low: a.lowFt * 0.3048, high: a.highFt * 0.3048 },
          }))
        : null,
    );
    const air = { x: 0, z: 0 };
    windAt(skyOfChoice(weather), cruise * 0.3048, air);
    r.wind(screen === 'setup' && ['route', 'sky'].includes(part) ? air : null, cruise * 0.3048);
  }
  $effect(() => {
    // Whatever changes the way draws it anew.
    void [profile, bands, spaces, part, weather, screen, known];
    untrack(drawWay);
  });
  $effect(() => {
    if (screen === 'setup' && part === 'route') void readBeacons();
  });

  function setVia(via: Via[], look = true) {
    setPlan({ via }, look);
  }
  function addVia(v: Via, find = false) {
    const via = plan.via ?? [];
    if (via.length >= MOST_VIA || via.some((x) => x.id === v.id)) return;
    const { id, name, lat, lon, kind } = v;
    const k = bestPlace(stops, !!plan.to, v);
    setVia(via.toSpliced(k, 0, { id, name, lat, lon, ...(kind && { kind }) }), find);
  }
  function moveVia(k: number, x: number, y: number) {
    const [r, via] = [stage?.relief, plan.via ?? []];
    const at = r?.under(x, y);
    const old = via[k];
    if (!at || !old || at.u < 0.01 || at.v < 0.01 || at.u > 0.99 || at.v > 0.99) return;
    const { lat, lon } = r!.degrees(at);
    // A place with a name does not move: one's own point takes over.
    const own = /^PT\d+$/.test(old.id) ? old : ownPoint(lat, lon, via);
    setVia(via.with(k, { ...own, lat, lon }), false);
  }
  /** Shows a place of the profile on the map. */
  function standAt(s: Slice | null) {
    const r = stage?.relief;
    if (!r?.ready || !profile) return;
    const at = s ?? profile.slices[0]!;
    const next =
      profile.slices[Math.min(profile.slices.length - 1, profile.slices.indexOf(at) + 1)]!;
    const turn = next === at ? r.craft.turn : wayBetween(at, next).course;
    Object.assign(r.craft, { ...r.at(at.lat, at.lon), h: at.flownFt * 0.3048, turn, show: 1 });
  }

  // ---- The map ------------------------------------------------------------------------------------

  function shine(atOnce = false) {
    const w = skyOfChoice(weather);
    const cloud = Math.max(w.cover, w.middle * 0.8, w.high * 0.3);
    stage?.relief?.light(lightAt(timeOf(hour), cloud, w.fog), atOnce);
  }

  /** Shows what is planned: where it begins, the way, and the view of both. */
  function chart(seconds: number) {
    const r = stage?.relief;
    if (!stage || !r?.ready) return Promise.resolve();
    const a = spotOf(plan.from)!;
    const b = spotOf(plan.to);
    const from = r.at(a.lat, a.lon);
    if (screen === 'logbook') return bookChart(seconds);
    r.bows([]);
    const start = resuming
      ? startOfKept(resuming.now)
      : screen === 'school'
        ? prepare(lesson).start
        : screen === 'challenges'
          ? prepareTask(chosenTask.task).start
          : startOf(plan, wind);
    const h = start.at.height;
    Object.assign(r.craft, {
      ...from,
      ...r.at(start.at.lat / DEG, start.at.lon / DEG),
      ...{ h, turn: start.heading / DEG, show: 1 },
    });
    void r.near(0, a.airport ? a.id.toLowerCase() : near(a.id), nearAt(a.id));
    if (b) void r.near(1, b.id.toLowerCase(), r.at(b.lat, b.lon));
    const open = screen === 'setup' && part === 'route';
    const bow = b && !open && !plan.via?.length;
    r.route(bow ? { ...from, h } : null, bow ? r.at(b.lat, b.lon) : null);
    const left = size.w > 720 ? 480 * scale : 0;
    const whole = screen === 'setup' && (open || !!plan.via?.length);
    const sight = whole
      ? stage.sightOver(stops, { left, bottom: (open ? 250 : 90) * scale })
      : stage.sightOf(plan.from, plan.to, { left, bottom: 90 * scale });
    if (screen !== 'setup') {
      // A lesson begins somewhere of its own, and a card stands at the right.
      const right = size.w > 1000 ? 390 * scale : 0;
      const at = r.at(start.at.lat / DEG, start.at.lon / DEG);
      Object.assign(sight, at, { sx: (right - left) / 2 });
    }
    return stage.travel(sight, seconds);
  }
  /** All flights over the map: the open one, or everything there is. */
  function bookChart(seconds: number) {
    const r = stage!.relief!;
    r.route(null, null);
    r.craft.show = 0;
    const ways = new Map<string, { a: string; b: string; lit: boolean }>();
    for (const f of flights) {
      const b = f.landings.at(-1)?.airport ?? null;
      if (!spotOf(f.from) || !spotOf(b) || f.from === b) continue;
      const lit =
        bookPart === 'airports'
          ? f.from === bookAirport || b === bookAirport
          : bookPart !== 'flights' || f.id === (bookFlight ?? flights[0]?.id);
      const key = `${f.from} ${b}`;
      ways.set(key, { a: f.from, b: b!, lit: lit || !!ways.get(key)?.lit });
    }
    const at = (id: string) => {
      const s = spotOf(id)!;
      return r.at(s.lat, s.lon);
    };
    const left = size.w > 720 ? 480 * scale : 0;
    const right = size.w > 1000 ? 420 * scale : 0;
    const f = flights.find((x) => x.id === bookFlight) ?? flights[0];
    const one =
      bookPart === 'airports'
        ? [bookAirport, null]
        : bookPart === 'flights' && f && spotOf(f.from)
          ? [f.from, spotOf(f.landings.at(-1)?.airport ?? null)?.id ?? null]
          : null;
    const room = { left, bottom: 90 * scale };
    const sight = one
      ? stage!.sightOf(one[0]!, one[1] === one[0] ? null : one[1]!, room)
      : stage!.sightOver(
          SPOTS.filter((s) => s.airport),
          room,
        );
    if (bookPart === 'airports') sight.dist *= 1.7;
    r.bows(
      [...ways.values()].map(({ a, b, lit }) => ({ from: at(a), to: at(b), lit })),
      sight.dist,
    );
    if (one) void r.near(0, one[0]!.toLowerCase(), at(one[0]!));
    return stage!.travel({ ...sight, sx: (right - left) / 2 }, seconds);
  }
  /** Places in the air share the sharper picture of what lies below them. */
  const near = (id: string) => ({ final: 'ksfo', coast: 'khaf' })[id] ?? id;
  function nearAt(id: string) {
    const s = spotOf({ final: 'KSFO', coast: 'KHAF' }[id] ?? id)!;
    return stage!.relief!.at(s.lat, s.lon);
  }

  function openPart(next: SetupPart) {
    const before = part;
    part = next;
    // The route is looked at from above, everything else from the side.
    if (next !== before && [next, before].includes('route')) {
      if (stage) stage.swing = next !== 'route';
      void chart(1.4);
    }
  }

  /** Mouse on the map: dragging moves it, the wheel comes closer. */
  let grab: { u: number; v: number } | null = null;
  /** Where the button went down, until the hand has moved. */
  let pressed: { x: number; y: number } | null = null;
  function seize(e: PointerEvent) {
    const r = stage?.relief;
    if (!mapped || moving || !r?.ready) return;
    stage!.stop();
    stage!.swing = false;
    grab = r.under(e.clientX, e.clientY);
    pressed = { x: e.clientX, y: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function drag(e: PointerEvent) {
    const r = stage?.relief;
    if (pressed && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > 5) pressed = null;
    const now = grab && !pressed && r?.under(e.clientX, e.clientY);
    if (!grab || !r || !now) return;
    const inside = (v: number) => Math.min(1, Math.max(0, v));
    r.pose.u = inside(r.pose.u + grab.u - now.u);
    r.pose.v = inside(r.pose.v + grab.v - now.v);
  }
  /** A click beside all places puts one of one's own on the way. */
  function release() {
    const [at, r] = [grab, stage?.relief];
    if (pressed && at && r && screen === 'setup' && part === 'route') {
      const { lat, lon } = r.degrees(at);
      if (at.u > 0.01 && at.v > 0.01 && at.u < 0.99 && at.v < 0.99) {
        addVia(ownPoint(lat, lon, plan.via ?? []));
      }
    }
    grab = pressed = null;
  }
  function zoom(e: WheelEvent) {
    const r = stage?.relief;
    if (!mapped || moving || !r?.ready) return;
    stage!.swing = false;
    const dist = Math.min(150_000, Math.max(4000, r.pose.dist * Math.exp(e.deltaY * 0.0022)));
    const tall = 1.6 + 1.7 * Math.min(1, dist / 26_000);
    void stage!.travel({ dist }, 0.35, { air: 0, dim: 0, tall });
  }

  async function mapReady() {
    if (!stage || stage.ready || stage.failed) return;
    waiting = true;
    while (stage && !stage.ready && !stage.failed) await new Promise((ok) => setTimeout(ok, 50));
    waiting = false;
  }

  // ---- From page to page --------------------------------------------------------------------------

  const ADDRESS = {
    ...{ home: base, setup: `${base}fly/`, school: `${base}school/` },
    ...{ challenges: `${base}challenges/`, logbook: `${base}logbook/` },
  };
  const TITLE = {
    ...{ home: 'Skyrenity', setup: 'Fly · Skyrenity', school: 'Flight School · Skyrenity' },
    ...{ challenges: 'Challenges · Skyrenity', logbook: 'Logbook · Skyrenity' },
  };
  function address(to: keyof typeof ADDRESS, push: boolean) {
    document.title = TITLE[to];
    if (push && location.pathname !== ADDRESS[to]) history.pushState(null, '', ADDRESS[to]);
  }

  async function show(next: Screen) {
    screen = next;
    await tick();
    // Whoever uses keys or a controller goes on from the main button.
    if (root?.dataset['hands'] !== 'mouse') {
      root?.querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: true });
    }
  }

  async function toSetup(push = true, to: Mapped = 'setup') {
    if (moving) return;
    if (screen === 'home') await mapReady();
    moving = true;
    address(to, push);
    if (to === 'school') openSchool();
    else if (to === 'challenges') openChallenges();
    else if (to === 'logbook') await openLogbook();
    else if (screen !== 'setup') loadPlan();
    shine(true);
    if (screen === 'home') {
      await stage?.rise(() => film?.style.setProperty('opacity', '0'));
      film?.pause();
      shine();
    }
    stage?.run(true);
    moving = false;
    await show(to);
    if (stage) stage.swing = true;
    void chart(1.9);
  }

  async function toHome(push = true) {
    if (moving) return;
    address('home', push);
    if (screen === 'settings') return show('home');
    if (screen !== 'setup') loadPlan();
    moving = true;
    if (stage) stage.swing = false;
    await stage?.sink();
    if (film) {
      film.style.opacity = '1';
      playFilm();
    }
    await new Promise((ok) => setTimeout(ok, 350));
    if (way) way.style.opacity = '0';
    stage?.run(false);
    moving = false;
    await show('home');
  }

  function playFilm() {
    if (film && !calm() && !drawsSlowly() && !document.hidden) void film.play().catch(() => {});
  }

  function back() {
    if (sharing) return closeShare();
    if (briefing) return closeBriefing();
    if (falling) return skip?.();
    if (moving) return stage?.stop();
    if (mapped) void toHome();
    else if (asked) simulator?.pause(true);
    else if (screen === 'settings') leaveSettings();
    else if (screen === 'photo') leavePhoto();
    else if (screen === 'replay') leaveReplay();
    else if (screen === 'debrief') {
      if (hud?.over) void end();
      else intoFlight();
    } else if (paused) simulator?.pause(false);
  }

  /** Flights or settings have come from a file, or were removed. */
  async function changed() {
    prefs = loadPrefs(prefersCalm());
    view = loadView();
    sound = loadSettings();
    // A lesson, a challenge or a flight from a link has a plan of its own.
    const own = !shared && !['school', 'challenges'].includes(screen);
    if (own) loadPlan();
    await Promise.all([readPassed(), lookForKept()]);
    if (own && mapped && stage?.ready) {
      shine();
      void chart(1.2);
    }
  }

  let settingsFrom: 'home' | 'flight' = 'home';
  function openSettings() {
    settingsFrom = screen === 'flight' ? 'flight' : 'home';
    sound = loadSettings();
    void show('settings');
  }
  function leaveSettings() {
    settingsPart = 'picture';
    if (settingsFrom === 'home') address('home', true);
    void show(settingsFrom);
  }

  // ---- Cloud save ----------------------------------------------------------------------------------

  let settingsPart = $state<SettingsPart>(untrack(() => (begin === 'user' ? 'saved' : 'picture')));
  /** Something waits that Google saves only after a click. */
  let cloudWaits = $state(false);
  function seeCloud() {
    const s = cloudState();
    const old = s?.provider === 'google' && !(s.token && s.token.expires > Date.now());
    cloudWaits = cloudDot(s) === 'auth' || (old && unsaved(s));
  }
  /** Flights or settings came in from another computer. In flight they wait until it is over. */
  let cameIn = false;
  function broughtIn() {
    if (simulator) cameIn = true;
    else void changed();
  }
  $effect(() => {
    // The network is left alone while somebody flies.
    holdChanges(screen === 'loading' || !!hud);
    if (hud || !cameIn) return;
    cameIn = false;
    untrack(() => void changed());
  });

  // ---- Back in time, replay, photo -----------------------------------------------------------------

  /** The flight goes on from an earlier moment; a landing after it has not happened. */
  function goOn() {
    landed = simulator?.landings.at(-1) ?? null;
    newLanding = false;
    screen = 'flight';
    (document.activeElement as HTMLElement | null)?.blur();
  }
  function goBack(seconds: number) {
    simulator?.back(seconds);
    goOn();
  }
  function takeOver() {
    const at = hud?.replay?.at;
    if (at === undefined) return;
    simulator?.back(0, at);
    goOn();
  }
  function watch(from?: number) {
    simulator?.startReplay(from);
    void show('replay');
  }
  function leaveReplay() {
    simulator?.leaveReplay();
    void show('flight');
  }

  let photoFrom: 'flight' | 'replay' = 'flight';
  let photoHour = $state(0);
  let photoSky = $state('fair');
  let photoLook = $state<ViewSettings['look']>('natural');
  /** Of this picture only; the flight keeps its own. */
  let photoEffects = $state<Effects>(effectsOf('natural', readView(null, false).effects, false));
  function lookOfPhoto(look: ViewSettings['look'], change: Partial<Effects> = {}) {
    const own = $state.snapshot(view.effects);
    const from = look === photoLook ? $state.snapshot(photoEffects) : effectsOf(look, own, calm());
    photoLook = look;
    photoEffects = { ...from, ...change };
    simulator?.setPicture(look, { ...from, ...change }, true);
  }
  let busy = $state(false);
  function openPhoto() {
    photoFrom = screen === 'replay' ? 'replay' : 'flight';
    // None of the hours is chosen: the picture begins with the light of the flight.
    photoHour = 0;
    photoSky = weather.source === 'preset' ? weather.id : '';
    photoLook = view.look;
    photoEffects = effectsOf(view.look, $state.snapshot(view.effects), prefersCalm());
    simulator?.startPhoto();
    void show('photo');
  }
  function leavePhoto() {
    simulator?.leavePhoto();
    showPicture();
    void show(photoFrom);
  }
  async function savePhoto(words: string) {
    if (busy || !simulator) return;
    busy = true;
    const file = await simulator.takePicture(3840, words).catch(() => null);
    busy = false;
    if (!file) return;
    saveFile(file, 'skyrenity', 'jpg');
  }
  /** Where the aircraft is, in words. */
  const caption = $derived.by(() => {
    if (!hud) return '';
    const here = { lat: hud.latDeg, lon: hud.lonDeg };
    const near = SPOTS.filter((s) => !['final', 'coast'].includes(s.id)).toSorted(
      (a, b) => wayBetween(here, a).nm - wayBetween(here, b).nm,
    )[0]!;
    return near.name;
  });

  // ---- After a landing ---------------------------------------------------------------------------

  /** One approach is practiced again and again: points of the tries, the latest last. */
  const training = $derived(!!plan.final && !taught);
  let tries = $state.raw<number[]>([]);
  /** What spoiled the last try, and until when it stands on the screen while one flies again. */
  let fault = $state.raw<Fault | null>(null);
  let recalled = $state(false);
  let recalling = 0;
  async function readTries(l: Landed) {
    const { from, runway, final } = simulator!.beganWith.plan;
    const raw = await allFlights().catch(() => []);
    const flights = flightsOf(join(raw.flatMap((r) => readEntry(r) ?? [])));
    const before = triesOf(flights, { from, runway, final: final ?? 0, help: l.landing.help })
      // This one is in the logbook as well, or will be in a moment.
      .filter((x) => !same(x, l.landing));
    if (landed !== l) return;
    tries = [...before, l.landing].map((x) => scoreLanding(x, CARDINAL_LANDING)?.total ?? 0);
  }
  /** The approach has begun anew: what was learned comes along. */
  function tryAgain() {
    newLanding = false;
    landed = null;
    recalled = !!fault;
    clearTimeout(recalling);
    recalling = window.setTimeout(() => (recalled = false), 14_000);
  }

  function hasLanded(l: Landed) {
    landed = l;
    void seeLicenses();
    if (training) {
      fault = faultOf(l, CARDINAL_LANDING);
      tries = [];
      void readTries(l);
    }
    // In a lesson its own words come first; the landing is still in the pause.
    newLanding = !hud?.lesson && !hud?.task;
    seen = false;
    clearTimeout(fading);
    // Whoever practices decides alone when to go on.
    if (training && !l.landing.go) return;
    fading = window.setTimeout(() => (newLanding = false), l.landing.go ? 8000 : 20_000);
  }

  /** Points of the best landing with the same help before this one. */
  async function bestBefore(l: Landed): Promise<number | null> {
    const raw = await allFlights().catch(() => []);
    const flights = flightsOf(join(raw.flatMap((r) => readEntry(r) ?? [])));
    const own = simulator?.landings.map((x) => x.landing) ?? [];
    const others = flights
      .flatMap((f) => f.landings)
      .concat(own.slice(0, -1))
      // The present flight is in the logbook already.
      .filter((x) => x.help === l.landing.help && !same(x, l.landing));
    const all = others.flatMap((x) => scoreLanding(x, CARDINAL_LANDING)?.total ?? []);
    return all.length ? Math.max(...all) : null;
  }
  const same = (a: Landed['landing'], b: Landed['landing']) =>
    a.t === b.t && a.past === b.past && a.sink === b.sink;

  async function openDebrief() {
    if (!landed || !simulator) return;
    simulator.pause(true);
    document.exitPointerLock?.();
    seen = true;
    newLanding = false;
    best = null;
    void bestBefore(landed).then((b) => (best = b));
    maps++;
    await show('debrief');
    openMap(true);
  }

  /** From the debrief back into the aircraft. */
  function intoFlight() {
    stage?.close();
    screen = 'flight';
    (document.activeElement as HTMLElement | null)?.blur();
    simulator?.pause(false);
  }
  /** The landing once more, from half a minute before the touch. */
  function watchLanding() {
    if (!landed || !simulator) return;
    stage?.close();
    watch(simulator.began + landed.landing.t - 25);
  }
  function flyAgain(ghost?: Ghost | null) {
    const strip = landed?.strip;
    if (!strip || !simulator) return;
    landed = null;
    simulator.approach(strip, ghost);
    // From now on it is this approach that is practiced.
    plan = { ...simulator.beganWith.plan };
    tryAgain();
    intoFlight();
  }
  function flyAgainst() {
    const own = landed && simulator?.landingPath(landed);
    flyAgain(own ? Ghost.of(own.path) : null);
  }

  function showLanding() {
    const r = stage?.relief;
    if (!r || !landed) return;
    const w = skyOfChoice(weather);
    r.light(lightAt(simulator?.time ?? timeOf(hour), w.cover, w.fog), true);
    r.craft.show = 0;
    const s = landed.strip;
    if (!s) {
      const { latDeg, lonDeg } = simulator!.place;
      Object.assign(r.craft, { ...r.at(latDeg, lonDeg), h: 0, show: 1 });
      void stage!.travel({ ...r.at(latDeg, lonDeg), h: 0, dist: 9000, tilt: 40 }, 1.6);
      return;
    }
    const a = spotOf(s.airport)!;
    void r.near(0, a.id.toLowerCase(), r.at(a.lat, a.lon));
    stage!.showLanding(landed, { right: size.w > 720 ? 300 * scale : 0 });
    debrief?.tell();
  }

  // ---- The school ---------------------------------------------------------------------------------

  const nextLesson = $derived(LESSONS.find((l) => !passed.has(l.id)));
  const schoolText = $derived(
    nextLesson
      ? `Lesson ${LESSONS.indexOf(nextLesson) + 1} of ${LESSONS.length}: ${nextLesson.name.toLowerCase()}`
      : `All ${LESSONS.length} lessons passed`,
  );
  async function readPassed() {
    const raw = await allFlights().catch(() => []);
    flights = flightsOf(raw.flatMap((r) => readEntry(r) ?? []));
    passed = lessonsOf(flights);
  }
  /** The map shows a lesson with its own place, hour and weather. */
  function openSchool() {
    forgetShared();
    if (!chosen) lesson = nextLesson ?? lesson;
    const setup = setupOf(lesson, paint);
    ({ hour, weather, cold } = setup);
    plan = planOf(lesson);
    givenHelp = setup.help;
  }
  /** Somebody has picked a lesson; otherwise the next one is open. */
  let chosen = false;
  function pickLesson(l: Lesson) {
    chosen = true;
    lesson = l;
    openSchool();
    shine();
    if (stage) stage.swing = true;
    void chart(1.6);
  }
  /** Whoever has passed a lesson knows its drawing. */
  function startLesson() {
    if (!DRAWINGS[lesson.id] || passed.has(lesson.id)) return start();
    openBriefing();
  }
  function openBriefing() {
    briefing = true;
    void tick().then(() => root?.querySelector<HTMLElement>('[data-layer] [data-first]')?.focus());
  }
  function closeBriefing() {
    briefing = false;
    void tick().then(() => root?.querySelector<HTMLElement>('[data-first]')?.focus());
  }
  function backToSchool(next: boolean) {
    if (next) lesson = LESSONS[LESSONS.indexOf(lesson) + 1] ?? lesson;
    chosen = true;
    void end();
  }
  // Not the display itself, which is new many times a second: somebody may be typing.
  const taskPhase = $derived(hud?.task?.phase);
  $effect(() => {
    const on = asked && !paused;
    // One question may follow another: the result, and then the next start.
    void taskPhase;
    void finished;
    void tick().then(() => {
      if (on) root?.querySelector<HTMLElement>('[data-layer] [data-first]')?.focus();
      else if (screen === 'flight' && !paused && !ended && !changing) {
        (document.activeElement as HTMLElement | null)?.blur();
      }
    });
  });

  // ---- Challenges ---------------------------------------------------------------------------------

  const challengeText = $derived(`Today: ${today.challenge.name.toLowerCase()}`);
  /** The map shows a challenge with its own place, hour and weather. The help is the player's. */
  function openChallenges() {
    forgetShared();
    const now = new Date();
    [today, week] = [dayOf(CHALLENGES, now), weekOf(CHALLENGES, now)];
    // Another day has begun, or another week.
    if (chosenTask.key && ![today.key, week.key].includes(chosenTask.key)) {
      chosenTask = { task: today.challenge, key: today.key };
    }
    const setup = setupOfTask(chosenTask.task, prefs.help, paint);
    ({ plan, hour, weather, cold } = setup);
    givenHelp = null;
  }
  function pickTask(c: Chosen) {
    chosenTask = c;
    openChallenges();
    shine();
    if (stage) stage.swing = true;
    void chart(1.6);
  }
  async function startTask(counting: boolean) {
    counts = counting;
    const { task, key } = chosenTask;
    const best = bestOf(flights, { id: task.id, level: levelFor(prefs.help), key });
    const run = best?.run ? await readGhost(best.run) : null;
    bestTask = best && { points: best.points!, ghost: run };
    start();
  }
  /** A challenge is over: its result goes into the logbook, unless it was practice. */
  async function hasFinished(r: Finished) {
    finished = r;
    const before = bestTask;
    if (!r.valid) return;
    const line: Finished['line'] = { ...r.line, points: r.points };
    const better = !r.lost && (!before || r.points > before.points);
    if (!r.lost || line.counts) simulator?.keepTask(line);
    void seeLicenses();
    // The way takes a moment to pack; the result is safe already.
    const mine = simulator;
    const run = better && r.run ? await ghostText(r.run).catch(() => null) : null;
    if (run && mine === simulator && finished === r) mine?.keepTask({ ...line, run });
  }
  /** Once more, from the pause, the result or a key: against the best run so far. */
  function taskAgain() {
    const r = finished;
    if (r?.valid && !r.lost && (!bestTask || r.points > bestTask.points)) {
      bestTask = { points: r.points, ghost: r.run };
    }
    finished = null;
    counts = false;
    landed = null;
    simulator?.setGhost(chosenTask.task.leader ? undefined : (bestTask?.ghost ?? null));
  }

  // ---- The logbook --------------------------------------------------------------------------------

  const bookText = $derived.by(() => {
    const landed = book.touches[0];
    if (!flights.length) return 'Your flights, landings and licenses';
    const hours = `${hoursOf(flights).toFixed(1)} hours`;
    const last = landed ? `, last landing ${landed.points} points` : '';
    return `${titleOf(book) ?? `${flights.length} ${flights.length === 1 ? 'flight' : 'flights'}`}, ${hours}${last}`;
  });
  const visited = $derived(
    new Set(
      screen === 'logbook' && bookPart !== 'flights'
        ? flights.flatMap((f) => [
            ...(f.air ? [] : [f.from]),
            ...f.landings.flatMap((l) => l.airport ?? []),
          ])
        : [],
    ),
  );
  async function openLogbook() {
    forgetShared();
    loadPlan();
    await readPassed();
    if (!flights.some((f) => f.id === bookFlight)) bookFlight = null;
  }
  function turnBook(change: () => void) {
    change();
    if (stage) stage.swing = true;
    void chart(1.5);
  }
  /** Lessons and challenges have pages of their own; a free flight opens on the map as it was. */
  function flyLine({ flight: f }: Line) {
    if (f.lesson) return practice({ lesson: f.lesson });
    if (f.challenge) return practice({ challenge: f.challenge.id });
    void toSetup().then(() => {
      setPlan({ from: spotOf(f.from) ? f.from : 'gate', runway: f.runway, to: f.to, via: [] });
      if (f.final) setPlan({ final: f.final, runway: f.runway });
    });
  }
  function practice(go: Skill['go']) {
    if (go === 'map') return void toSetup();
    if ('lesson' in go) {
      const skill = LICENSES.flatMap((l) => l.skills).find((s) => s.go === go);
      // Of several lessons the first one that is still missing.
      const first = LESSONS.find((l) => l.id === go.lesson)!;
      const open = skill && LESSONS.slice(LESSONS.indexOf(first)).find((l) => !passed.has(l.id));
      lesson = open ?? first;
      chosen = true;
      return void toSetup(true, 'school');
    }
    chosenTask = { task: CHALLENGES.find((c) => c.id === go.challenge)!, key: null };
    void toSetup(true, 'challenges');
  }
  async function removeLine(id: string) {
    await removeFlights([id]).catch(() => {});
    await readPassed();
    bookFlight = null;
    void chart(1.2);
  }

  /** Looks whether the last landing, lesson or challenge was all that was missing for a license. */
  let held: ReadonlySet<string> | null = null;
  async function seeLicenses() {
    // The line of the flight is on its way into the storage.
    await new Promise((ok) => setTimeout(ok, 400));
    const raw = await allFlights().catch(() => []);
    const now = heldBy(readBook(flightsOf(raw.flatMap((r) => readEntry(r) ?? []))));
    const fresh = held && now.find((id) => !held!.has(id));
    held = new Set(now);
    if (!fresh) return;
    earned = LICENSES.find((l) => l.id === fresh)!.name;
    bookPart = 'licenses';
    bookLicense = fresh;
    setTimeout(() => (earned = null), 12_000);
  }

  // ---- A flight for later --------------------------------------------------------------------------

  const keptText = $derived(kept && wordsOfKept(kept.kept.now));
  async function lookForKept() {
    kept = await readKept(load('resume')).catch(() => null);
  }
  /** Writes down how the flight stands. One that the player has saved is never written over by another. */
  function keepFlight(asked: boolean): boolean {
    const now = simulator?.situation;
    const old = load('resume') as KeptFlight | null;
    if (!now || !setupText || (!asked && old?.asked && old.now?.line?.id !== now.line.id)) {
      return false;
    }
    const kept: KeptFlight = {
      ...{ version: 1, saved: Date.now(), now, setup: setupText },
      asked: asked || (!!old?.asked && old.now?.line?.id === now.line.id),
    };
    return save('resume', kept);
  }
  /** The flight as a link would hold it; made while there is time, because a page closes at once. */
  let setupText = '';
  async function noteSetup() {
    if (simulator && !taught && !tasked) setupText = await writeFlight(flown());
  }
  /** It is over, so there is nothing to go on with. */
  function forgetKept(id = simulator?.situation?.line.id ?? lineId) {
    const old = load('resume') as KeptFlight | null;
    if (!old || old.now?.line?.id !== id) return;
    save('resume', null);
    kept = null;
  }
  let lineId = '';
  $effect(() => {
    if (screen !== 'flight' && screen !== 'loading') return;
    const every = setInterval(() => {
      lineId = simulator?.situation?.line.id ?? lineId;
      if (screen === 'flight') void noteSetup().then(() => keepFlight(false));
    }, 15_000);
    return () => clearInterval(every);
  });
  $effect(() => {
    if (ended && !taught && !tasked) untrack(() => forgetKept(lineId));
  });
  async function saveAndLeave() {
    lineId = simulator?.situation?.line.id ?? lineId;
    await noteSetup();
    if (!keepFlight(true)) return simulator?.tell('This flight could not be saved');
    forgetShared();
    leaving = true;
    await end();
    leaving = false;
    await lookForKept();
  }
  let leaving = false;
  async function goOnFlying() {
    const k = kept;
    if (!k || moving) return;
    if (screen !== 'setup') await toSetup();
    if (screen !== 'setup') return;
    forgetShared();
    ({ plan, hour, weather, paint } = k.setup);
    cold = !k.kept.now.flying && !k.kept.now.running;
    givenHelp = k.setup.help;
    resuming = k.kept;
    shine();
    void chart(0.6);
    start();
  }

  // ---- Shared flights ------------------------------------------------------------------------------

  /** Opens a flight from a link or a file. What it brings is kept only when somebody changes it. */
  async function openFlight(text: string) {
    const f = await readFlight(text);
    if (!f) return false;
    if (f === 'newer') {
      const words = 'This flight needs a newer version. Reload the page, then open it again.';
      shared = { ghost: null, points: null, text: words };
      return true;
    }
    const { setup, ghost, points, damaged } = f;
    ({ plan, hour, weather, cold, paint } = setup);
    givenHelp = setup.help;
    const words = damaged
      ? 'The ghost in it is damaged. The flight itself works.'
      : !ghost
        ? 'It is ready to fly.'
        : points === null
          ? `With a ghost to fly against, ${clock(ghost.end)} long.`
          : `With a ghost to fly against: ${points} points.`;
    shared = { ghost, points, text: words };
    // Out of the address, but still there after the page is loaded again.
    history.replaceState({ flight: text }, '', location.pathname + location.search);
    if (stage && screen === 'setup') {
      shine();
      void chart(1.6);
    }
    return true;
  }
  const clock = (t: number) =>
    `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

  function forgetShared() {
    if (!shared) return;
    shared = null;
    givenHelp = null;
    history.replaceState(null, '', location.pathname + location.search);
  }
  /** Back to what the player had planned. */
  function dropShared() {
    forgetShared();
    loadPlan();
    shine();
    void chart(1.6);
  }
  function loadPlan() {
    givenHelp = null;
    weather = readChoice(load('weather'));
    const kept = (load('flight') ?? {}) as Record<string, unknown>;
    plan = readPlan(kept);
    hour = HOURS.find((h) => h.id === kept['hour'])?.id ?? 26.2;
    cold = kept['cold'] === true;
    paint = CARDINAL_PAINT.find((p) => p.id === kept['paint'])?.id ?? CARDINAL_PAINT[0]!.id;
  }
  async function openFile(file: File | undefined) {
    if (!file || screen !== 'setup' || moving) return;
    // No flight is that large; reading it would only take long.
    const text = file.size < 2e6 ? readFlightFile(await file.text()) : null;
    if (!text || !(await openFlight(text))) {
      shared = { ghost: null, points: null, text: 'This file holds no shared flight.' };
    }
  }

  /** The flight in words: way, hour and sky. */
  function wordsOf({ plan: p, hour: h, weather: w }: FlightSetup) {
    const [from, to] = [spotOf(p.from)!.name, spotOf(p.to)?.name];
    const start = p.final ? `Approach to ${from}` : to ? `${from} to ${to}` : from;
    const when = HOURS.find((x) => x.id === h)?.name;
    const sky = { own: 'own weather', live: 'live weather', preset: nameOf(w) }[w.source];
    return [p.runway ? `${start}, runway ${p.runway}` : start, when, sky]
      .filter(Boolean)
      .join(' · ');
  }
  function offer(title: string, setup: FlightSetup, ghost: Ghost | null, points: number | null) {
    sharing = { title, text: wordsOf(setup), setup: $state.snapshot(setup), ghost, points };
  }
  const planned = (): FlightSetup => ({
    ...{ plan, hour, weather, cold, paint },
    help: givenHelp ?? prefs.help,
  });
  /** The present flight as it began, with the weather it really has. */
  function flown(): FlightSetup {
    const s = simulator!;
    const { plan: p, utc, cold: dark } = s.beganWith;
    return {
      ...planned(),
      ...{ plan: p, cold: dark, help: { ...s.help } },
      hour: hour === NOW ? hourOf(utc) : hour,
      weather:
        weather.source === 'live' ? { ...weather, source: 'own', own: toOwn(s.weather) } : weather,
    };
  }
  const sharePlan = () => offer('Share this flight', planned(), null, null);
  function shareFlight() {
    if (simulator) offer('Share this flight', flown(), Ghost.of(simulator.path), null);
  }
  function shareLanding() {
    const way = landed && simulator?.landingPath(landed);
    if (!way) return shareFlight();
    const { strip } = landed!;
    const setup = flown();
    setup.plan = { from: strip!.airport, runway: strip!.name, to: null, final: way.final };
    setup.cold = false;
    offer('Share this landing', setup, Ghost.of(way.path), points?.total ?? null);
  }
  function closeShare() {
    sharing = null;
    void tick().then(() => root?.querySelector<HTMLElement>('[data-first]')?.focus());
  }

  // ---- Choices ------------------------------------------------------------------------------------

  /** What a lesson brings along is not the plan of the player. */
  const keepPlan = () =>
    taught ||
    tasked ||
    screen === 'challenges' ||
    save('flight', { ...$state.snapshot(plan), hour, cold, paint });
  function setPlan(change: Partial<FlightPlan>, look = true) {
    // Another start is another flight, and the ghost does not belong to it.
    if (change.from || change.runway || change.final !== undefined) {
      change.final ??= null;
      forgetShared();
    }
    if (change.final) Object.assign(change, { to: null, via: [] });
    else if (change.to || change.via?.length) change.final = null;
    // What makes no sense together sorts itself out as it does for a plan from outside.
    plan = readPlan({ ...$state.snapshot(plan), ...change });
    keepPlan();
    if (!look) return;
    if (stage) stage.swing = part !== 'route';
    void chart(1.6);
  }
  function setPrefs(change: Partial<Prefs>) {
    prefs = { ...prefs, ...change };
    // What one picks oneself counts from then on.
    if (change.help) givenHelp = null;
    savePrefs($state.snapshot(prefs));
    if (!simulator) return;
    if (change.help) simulator.setHelp($state.snapshot(prefs.help));
    if (change.mouse !== undefined) simulator.setMouse(prefs.mouse);
    if (change.half !== undefined) simulator.setHalf(prefs.half);
  }
  function setView(v: ViewSettings) {
    view = v;
    showPicture();
    simulator?.setHead(v.head);
  }
  function pickLook(look: ViewSettings['look']) {
    saveView({ ...$state.snapshot(view), look });
    setView({ ...view, look });
  }
  function setHour(h: number) {
    hour = h;
    keepPlan();
    if (simulator) simulator.setTime(timeOf(h));
    else shine();
  }
  function setWeather(c: WeatherChoice) {
    weather = c;
    if (!taught && !tasked) save('weather', $state.snapshot(c));
    if (simulator) void change(c);
    else shine();
  }

  const nameOf = (c: WeatherChoice) => SKY_LIST.find((s) => s.id === c.id)?.name ?? c.id;
  /** The sky that was picked. Without an answer from outside it is the last one from the list. */
  async function skyOf(c: WeatherChoice, latDeg: number, lonDeg: number): Promise<Weather> {
    news = '';
    if (c.source === 'live') {
      try {
        const w = await askLive(latDeg, lonDeg);
        credited = true;
        news = `Live weather: wind ${Math.round(windOf(w).kt)} kt, ${Math.round((15 + w.warmK) * 1.8 + 32)} °F`;
        return w;
      } catch {
        news = `Live weather is out of reach, so the sky stays "${nameOf(c)}"`;
        return SKIES[c.id];
      }
    }
    return skyOfChoice(c);
  }
  /** Picked in flight: the sky changes over the next half minute. */
  async function change(c: WeatherChoice) {
    const s = simulator;
    if (!s) return;
    const w = await skyOf(c, s.place.latDeg, s.place.lonDeg);
    // Somebody may have picked another one while the answer was on its way.
    if (s !== simulator || weather.source !== c.source || weather.id !== c.id) return;
    if (c.source === 'live' && news.startsWith('Live weather is')) return;
    s.setWeather(w, c.source === 'live');
  }
  /** Hands look and effects to the flight. */
  function showPicture() {
    const v = $state.snapshot(view);
    effects = effectsOf(v.look, v.effects, prefersCalm());
    // While the flight stands still nothing glides: the new look is there at once.
    simulator?.setPicture(v.look, effects, screen !== 'flight' || paused);
  }

  // ---- The flight ---------------------------------------------------------------------------------

  async function fly(switches: Switches) {
    // Measured flights and fixed views come from an address that asks for them.
    const plain = !!switches.bench || !!switches.at;
    if (moving || (!mapped && !plain)) return;
    const ready = screen === 'school' ? prepare(lesson) : null;
    const task = screen === 'challenges' ? prepareTask(chosenTask.task) : null;
    taught = !!ready;
    tasked = !!task;
    finished = null;
    progress = NOTHING;
    share = 0;
    hud = null;
    earned = null;
    setupText = lineId = '';
    const resume = resuming?.now ?? null;
    credited = changing = false;
    map = levers = null;
    landed = null;
    newLanding = recalled = false;
    fault = null;
    stats = switches.stats;
    flight++;
    void show('loading');
    if (stage) stage.swing = false;
    const settled = plain ? Promise.resolve() : closeUp();
    await tick();
    const number = flight;
    try {
      const [{ Simulator }, sky] = await Promise.all([
        import('../app/simulator.ts'),
        // An address that names a sky, and a measured flight, ask nobody.
        switches.sky || switches.bench
          ? SKIES.fair
          : skyOf($state.snapshot(weather), spotOf(plan.from)!.lat, spotOf(plan.from)!.lon),
      ]);
      if (number !== flight || !canvas) return;
      const start =
        ready?.start ?? task?.start ?? (resume ? startOfKept(resume) : startOf(plan, windOf(sky)));
      const from = spotOf(plan.from)!;
      const down = !plain && !calm() && !!stage?.ready;
      const up = new Promise<void>((ok) => {
        simulator = new Simulator(
          canvas!,
          switches,
          {
            ...{ start, fall: down },
            plan: {
              from: from.id,
              runway: runwayOf(plan, windOf(sky))?.name ?? null,
              to: plan.to,
              final: plan.final,
              ...(plan.via && { via: $state.snapshot(plan.via) }),
              ...(plan.cruiseFt && { cruiseFt: plan.cruiseFt }),
            },
            ghost: task
              ? (task.leader ?? bestTask?.ghost ?? null)
              : ready
                ? null
                : (shared?.ghost ?? null),
            lesson: ready,
            challenge: task && { ready: task, key: chosenTask.key, counts },
            sky: weather.source === 'preset' ? weather.id : weather.source,
            timeUtc: resume?.utc ?? timeOf(hour),
            resume,
            mouse: prefs.mouse,
            help: { ...$state.snapshot(givenHelp ?? prefs.help) },
            ...{ weather: sky, live: weather.source === 'live' },
            cold: cold && start.flying === null,
          },
          {
            hud: (h) => {
              hud = h;
              if (training && landed && !simulator?.landings.length) tryAgain();
              if (finished && h.task?.phase === 'ready') taskAgain();
            },
            // These two are moved directly: this happens for every picture.
            gauge: (g: Gauge) => ring?.move(g),
            ghost: showRival,
            sign: showSign,
            tablet: (picture) => {
              if (!picture) return void (tabletOn = false);
              if (!tabletOn) document.exitPointerLock?.();
              tabletOn = true;
              void tick().then(() => tablet?.show(picture));
            },
            finished: (r) => void hasFinished(r),
            passed: (id) => {
              passed = new Set([...passed, id]);
              void seeLicenses();
            },
            aim: (at, yoke) => {
              if (!aim || !middle) return;
              middle.style.opacity = at && yoke ? '1' : '0';
              aim.style.opacity = at ? '1' : '0';
              if (at) aim.style.translate = `${at.x * 100}cqw ${at.y * 100}cqh`;
            },
            hint: (h) => (hint = h),
            progress: (p) => {
              progress = p;
              // Never goes back, even when more turns out to be needed.
              share = Math.max(share, Math.min(1, p.loaded / Math.max(1, p.total)));
              if (stage?.ready && !falling) stage.relief!.reveal(0.3 + share * 5.4);
            },
            ready: ok,
            landed: hasLanded,
            report: (r) => {
              report = r;
              screen = 'report';
            },
            lost: () =>
              tellOff('The graphics chip stopped responding. Reload the page to fly again.'),
          },
        );
      });
      const mine = simulator!;
      mine.setHalf(prefs.half);
      if (import.meta.env.DEV) Object.assign(window, { simulator });
      await mine.start();
      await up;
      if (mine !== simulator) return;
      await settled;
      if (mine !== simulator) return;
      if (down) await fall(mine, start);
      if (mine !== simulator) return;
      aloft(mine, cold && start.flying === null);
      resuming = null;
      void noteSetup();
      void seeLicenses();
    } catch (e) {
      if (number !== flight) return;
      drop();
      tellOff(
        e instanceof Error && e.message === 'WebGL2 is not available'
          ? 'This browser cannot draw the world: WebGL2 is missing or switched off. A current version of Chrome or Edge on a computer should work.'
          : 'The flight could not start. Check the connection, then reload the page.',
      );
      if (import.meta.env.DEV) console.warn(e);
    }
  }

  /** While files arrive, the map comes closer and lights up around the start. */
  function closeUp() {
    const r = stage?.relief;
    if (!stage || !r?.ready) return Promise.resolve();
    r.route(null, null);
    const at = { u: r.craft.u, v: r.craft.v };
    r.reveal(0.3, at);
    const left = size.w > 720 ? 460 * scale : 0;
    return stage.travel(
      { ...at, h: 0, dist: 86_000, turn: 8, tilt: 60, sx: -left / 2, sy: 0 },
      1.7,
    );
  }

  async function fall(s: Simulator, start: ReturnType<typeof startOf>) {
    const r = stage!.relief!;
    falling = true;
    const { lat, lon, height } = start.at;
    const at = { ...r.at(lat / DEG, lon / DEG), h: height };
    let done = false;
    skip = () => {
      done = true;
      stage?.stop();
    };
    await stage!.fall(at, start.heading / DEG, (t, part) => {
      if (done) return;
      mapCanvas!.style.opacity = part.toFixed(3);
      // A little earlier than it is seen, so that its first pictures are finished.
      if (part < 1 || t > 2.6) s.fall(t);
    });
    skip = null;
    s.fall(null);
    falling = false;
  }

  /** The next place of the plan, while nothing else leads the way. */
  const nextPlace = $derived.by(() => {
    const r = hud?.route;
    if (!r || hud?.lesson || hud?.task) return null;
    return r.next === null ? null : r.places[r.next]!;
  });
  const signOver = $derived(
    hud?.lesson?.sign ?? hud?.task?.sign ?? (step > 1 && !hud?.inside ? nextPlace : null),
  );

  function showSign(at: { x: number; y: number; meters: number } | null) {
    if (!sign) return;
    sign.style.opacity = at && at.meters > 60 ? '1' : '0';
    if (!at) return;
    sign.style.translate = `${at.x * 100}cqw ${at.y * 100}cqh`;
    const far = wayText(at.meters);
    if (signFar!.textContent !== far) signFar!.textContent = far;
  }
  /** The ghost has a tag, because far away it is only a dot. */
  function showRival(at: { x: number; y: number; meters: number } | null) {
    if (!rival) return;
    const near = !at || at.meters < 120 || (step === 0 && !hud?.inside && screen === 'flight');
    rival.style.opacity = near ? '0' : '1';
    if (!at || near) return;
    rival.style.translate = `${at.x * 100}cqw ${at.y * 100}cqh`;
    const far = wayText(at.meters);
    if (rivalFar!.textContent !== far) rivalFar!.textContent = far;
  }
  function wayText(m: number) {
    if (units === 'metric') {
      return m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
    }
    const nm = m / 1852;
    return nm < 0.45 ? `${Math.round(m / 0.3048 / 50) * 50} ft` : `${nm.toFixed(1)} nm`;
  }

  function aloft(s: Simulator, dark: boolean) {
    stage?.close();
    if (mapCanvas) mapCanvas.style.opacity = '';
    screen = 'flight';
    (document.activeElement as HTMLElement | null)?.blur();
    effects = effectsOf(view.look, $state.snapshot(view.effects), prefersCalm());
    if (dark) {
      s.showChecklist(true);
      s.tell('Follow the checklist, or press 3 to start the engine');
    }
    // What the live weather is shows for a moment at the beginning.
    fresh = true;
    setTimeout(() => (fresh = false), 8000);
  }

  function tellOff(text: string) {
    message = text;
    void show('message');
  }

  function drop() {
    simulator?.dispose();
    simulator = undefined;
    hud = null;
    hint = null;
    changing = tabletOn = false;
  }

  /** From the pause: first what the last landing was like, then back to the map. */
  function endFlight() {
    if (landed && !seen) void openDebrief();
    else void end();
  }

  /** The flight is over: back to the map. */
  async function end() {
    landed = null;
    if (!leaving && !taught && !tasked) forgetKept();
    drop();
    flight++;
    maps++;
    await Promise.all([readPassed(), lookForKept()]);
    if (taught) openSchool();
    else if (tasked) openChallenges();
    await show(taught ? 'school' : tasked ? 'challenges' : 'setup');
    taught = tasked = false;
    openMap(true);
  }

  function openMap(shown: boolean) {
    if (!mapCanvas || !way) return;
    stage?.close();
    known = false;
    stage = new MapStage(
      mapCanvas,
      way,
      base,
      () => {
        if (['setup', 'logbook'].includes(screen) && stage?.relief)
          pins?.place(stage.relief, size.w, size.h);
        const strip = landed?.strip;
        if (screen === 'debrief' && strip) debrief?.place((m) => stage!.screenOf(strip, m));
      },
      calm,
    );
    const mine = stage;
    const at = spotOf(plan.from)!;
    const first = at.airport ? at.id.toLowerCase() : near(at.id);
    void mine.open(shown && !landed ? first : undefined).then(() => {
      if (mine !== stage || mine.failed) return;
      shine(true);
      known = true;
      if (shown && screen === 'debrief') {
        mine.run(true);
        return showLanding();
      }
      if (!shown || !mapped) return;
      mine.swing = true;
      Object.assign(mine.relief!.pose, { dist: 125_000, tilt: 58 });
      mine.run(true);
      void chart(1.6);
    });
  }

  function start() {
    const s = readSwitches(location.search);
    if (prefs.rich) s.mode = 'rich';
    if (screen === 'school') s.view = lesson.view === 'inside' ? 'cockpit' : 'outside';
    else if (chosenTask.task.view === 'inside' && screen === 'challenges') s.view = 'cockpit';
    else if (resuming) s.view = resuming.now.inside ? 'cockpit' : 'outside';
    else if (prefs.seat || (cold && spotOf(plan.from)?.airport)) s.view ??= 'cockpit';
    s.paint ??= paint;
    void fly(s);
  }

  function openWeather(on: boolean) {
    // Weather and light of a challenge are the same for everybody.
    if (on && hud?.task) return simulator?.tell('Not in a challenge');
    changing = on;
    // The mouse may belong to the aircraft; it is needed here now.
    if (on) document.exitPointerLock?.();
    else (document.activeElement as HTMLElement | null)?.blur();
  }

  /** The lists that keys open in flight, for hands on a controller. They stay open afterwards. */
  function openList(list: 'checklist' | 'stations' | 'failures', on: boolean) {
    if (list === 'checklist') simulator?.showChecklist(on);
    else if (list === 'stations') simulator?.showStations(on);
    else simulator?.showFailures(on);
  }

  function tellStep(d: number) {
    const now = (step + d + STEPS.length) % STEPS.length;
    setPrefs(hud?.inside ? { inside: now } : { outside: now });
    map = levers = null;
    told = true;
    clearTimeout(telling);
    telling = window.setTimeout(() => (told = false), 1700);
  }

  const typing = (e: Event) => e.target instanceof HTMLInputElement && e.target.type === 'text';
  function keys(e: KeyboardEvent) {
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (falling && ['Enter', 'Space', 'Escape'].includes(e.code)) {
      e.preventDefault();
      return skip?.();
    }
    if (e.code === 'KeyI') stats = !stats;
    if (screen === 'photo' && e.code === 'Escape') {
      // The pause that comes back must not hear the same key.
      e.stopImmediatePropagation();
      return leavePhoto();
    }
    if (screen !== 'flight' || ended) return;
    if (e.code === 'Escape' && changing) openWeather(false);
    else if (e.code === 'Escape' && hud?.radio?.open && !paused) simulator?.openRadio(false);
    else if (e.code === 'Escape' && tabletOn && !paused) simulator?.showTabletOutside(false);
    else if (e.code === 'Escape' && !paused && !simulator?.leaning) {
      document.exitPointerLock?.();
      simulator?.pause(true);
      // The menu must not hear the same key.
      e.stopImmediatePropagation();
    }
    if (paused) return;
    if (e.code === 'Backspace' && !changing) {
      e.preventDefault();
      return goBack(10);
    }
    if (e.code === 'Enter' && newLanding && !asked && !changing) {
      e.preventDefault();
      return void openDebrief();
    }
    // On a button Enter presses that one.
    if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !changing && hud?.radio) {
      if (e.target instanceof HTMLButtonElement) e.target.blur();
      e.preventDefault();
      // Enter opens the list, once more and one can type.
      const line = document.querySelector<HTMLInputElement>('.radio form input');
      if (!line) return simulator?.openRadio();
      document.exitPointerLock?.();
      return line.focus();
    }
    if (e.code === 'KeyJ') openWeather(!changing);
    if (e.code === 'KeyU') {
      pickLook(view.look === 'cinematic' ? 'natural' : 'cinematic');
      simulator?.tell(view.look === 'cinematic' ? 'Cinematic look' : 'Natural look');
    }
    if (e.code === 'KeyZ') map = !(map ?? (step > 3 && !hud?.inside));
    if (e.code === 'KeyY') levers = !(levers ?? (step > 3 && !hud?.inside));
    if (e.code === 'Tab' && !changing) {
      e.preventDefault();
      tellStep(e.shiftKey ? -1 : 1);
    }
  }

  $effect(() => {
    // Whoever flies on has done with it.
    if (screen === 'flight' && !paused) sharing = null;
  });

  // The menu opens with what the keys have changed in flight.
  $effect(() => {
    if (!paused) return;
    untrack(() => {
      const s = simulator;
      if (s && givenHelp) givenHelp = { ...s.help };
      else if (s) prefs = { ...prefs, help: { ...s.help } };
      if (s) prefs = { ...prefs, mouse: s.mouse };
      document.exitPointerLock?.();
      void tick().then(() => root?.querySelector<HTMLElement>('[data-first]')?.focus());
    });
  });
  $effect(() => {
    if (ended) void tick().then(() => root?.querySelector<HTMLElement>('[data-first]')?.focus());
  });

  onMount(() => {
    prefs = loadPrefs(prefersCalm());
    view = loadView();
    sound = loadSettings();
    loadPlan();
    if (begin === 'school') openSchool();
    if (begin === 'challenges') openChallenges();
    void lookForKept();
    void readPassed().then(() => {
      if (screen === 'logbook' && stage?.ready) void chart(1.6);
      if (screen !== 'school' || chosen) return;
      openSchool();
      if (stage?.ready) void chart(1.6);
    });

    const measure = () => {
      size = { w: root!.clientWidth, h: root!.clientHeight };
      stage?.resize();
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('keydown', keys);
    const leave = navigate({
      root: () => root,
      on: () =>
        !falling &&
        screen !== 'photo' &&
        (screen === 'flight' ? paused || ended || asked : screen !== 'loading'),
      buttons: () => screen === 'photo',
      back,
    });
    const linked = () => {
      if (location.hash && screen === 'setup') void openFlight(location.hash.slice(1));
    };
    window.addEventListener('hashchange', linked);
    const walk = () => {
      // A link that was pasted into the address is no way back.
      if (location.hash && screen === 'setup') return;
      const to = location.pathname.endsWith('/fly/')
        ? 'setup'
        : location.pathname.endsWith('/school/')
          ? 'school'
          : location.pathname.endsWith('/challenges/')
            ? 'challenges'
            : location.pathname.endsWith('/logbook/')
              ? 'logbook'
              : 'home';
      if (location.pathname.endsWith('/user/')) {
        settingsPart = 'saved';
        return openSettings();
      }
      if (screen === 'loading' || screen === 'flight') return location.reload();
      if (to === 'home') void toHome(false);
      else void toSetup(false, to);
    };
    window.addEventListener('popstate', walk);
    // Whoever closes the page in flight finds the flight again.
    const close = () => {
      if (['flight', 'debrief', 'settings'].includes(screen)) keepFlight(false);
    };
    window.addEventListener('pagehide', close);
    seeCloud();
    const stopCloud = onCloudChange(seeCloud);
    window.addEventListener('skyrenity:brought-in', broughtIn);
    // Only somebody who has connected a cloud loads the code for it. A measured flight never does.
    const quiet = new URLSearchParams(location.search);
    if (cloudState() && !quiet.has('bench') && !quiet.has('state')) {
      void import('../lib/cloud/index.ts').then((c) => c.startAutoSave());
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && screen === 'home') playFilm();
    });

    const s = readSwitches(location.search);
    live = true;
    if (begin === 'setup' && (s.bench || s.at)) {
      if (s.hour === null) hour = 19.7;
      void fly(s);
    } else {
      openMap(!homely);
      const kept = (history.state as { flight?: unknown } | null)?.flight;
      const text = location.hash.slice(1) || kept;
      if (begin === 'setup' && typeof text === 'string') void openFlight(text);
      if (homely) playFilm();
      const look = setInterval(() => {
        if (screen === 'loading') return;
        share = stage?.share ?? 0;
        if (share >= 1) clearInterval(look);
      }, 120);
    }
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('keydown', keys);
      window.removeEventListener('popstate', walk);
      window.removeEventListener('pagehide', close);
      window.removeEventListener('skyrenity:brought-in', broughtIn);
      stopCloud();
      window.removeEventListener('hashchange', linked);
      leave();
      stage?.close();
      simulator?.dispose();
    };
  });
</script>

<main
  class="game"
  data-screen={screen}
  bind:this={root}
  ondragover={(e) => {
    if (screen === 'setup') e.preventDefault();
  }}
  ondrop={(e) => {
    if (screen !== 'setup') return;
    e.preventDefault();
    void openFile(e.dataTransfer?.files[0]);
  }}
  style:--scale={scale}
  style:--ring={Math.min(size.h / 900, size.w / 1200)}
>
  {#key flight}
    <canvas
      bind:this={canvas}
      class={[
        'world',
        screen !== 'flight' &&
          screen !== 'report' &&
          screen !== 'replay' &&
          screen !== 'photo' &&
          !falling &&
          !(screen === 'settings' && hud) &&
          'unseen',
      ]}
    ></canvas>
  {/key}
  <!-- A canvas whose drawing was given back cannot be used again. -->
  {#key maps}
    <canvas
      bind:this={mapCanvas}
      class="map"
      onpointerdown={seize}
      onpointermove={drag}
      onpointerup={release}
      onwheel={zoom}
    ></canvas>
  {/key}
  {#if screen === 'home' || (screen === 'settings' && !hud) || moving || homely}
    <video
      bind:this={film}
      class={['film', screen !== 'home' && !(screen === 'settings' && !hud) && !moving && 'away']}
      src={`${base}home/bay.mp4`}
      poster={`${base}home/bay.avif`}
      preload={homely ? 'auto' : 'none'}
      muted
      loop
      playsinline
      aria-hidden="true"
      tabindex="-1"
    ></video>
  {/if}
  <video
    bind:this={way}
    class="film"
    style:opacity="0"
    muted
    playsinline
    preload="none"
    aria-hidden="true"
    tabindex="-1"
  ></video>

  {#if screen === 'setup' && !moving}
    <Pins
      bind:this={pins}
      from={plan.from}
      to={plan.to}
      {over}
      way={route}
      more={part === 'route' ? reachable : null}
      via={plan.via ?? []}
      onmove={moveVia}
      onpick={(id) => {
        const airport = !!spotOf(id)?.airport;
        if (part === 'route') {
          const v = reachable.find((x) => x.id === id);
          if (v && id !== plan.from && id !== plan.to) addVia(v);
          return;
        }
        if (part === 'to' && id !== plan.from && airport) setPlan({ to: id });
        else if (part !== 'to') {
          setPlan({ from: id, runway: null, to: plan.to === id ? null : plan.to });
        }
      }}
    />
  {/if}

  {#if screen === 'logbook' && !moving}
    {@const f = flights.find((x) => x.id === bookFlight) ?? flights[0]}
    <Pins
      bind:this={pins}
      from={bookPart === 'airports' ? bookAirport : bookPart === 'flights' && f ? f.from : ''}
      to={bookPart === 'flights' ? (f?.landings.at(-1)?.airport ?? null) : null}
      {over}
      way={null}
      more={null}
      via={[]}
      lit={visited}
      onmove={() => {}}
      onpick={(id) => {
        if (!spotOf(id)?.airport) return;
        turnBook(() => ([bookPart, bookAirport] = ['airports', id]));
      }}
    />
  {/if}

  <div class="ui" class:moving inert={!live && begin !== 'home'}>
    {#if screen === 'home'}
      <Home
        {base}
        {live}
        {share}
        {waiting}
        school={schoolText}
        challenges={challengeText}
        logbook={bookText}
        settings={cloudWaits ? 'Your cloud save waits for a click, under Saved data' : null}
        kept={keptText}
        onkept={() => void goOnFlying()}
        onlogbook={() => void toSetup(true, 'logbook')}
        onfly={() => void toSetup()}
        onschool={() => void toSetup(true, 'school')}
        onchallenges={() => void toSetup(true, 'challenges')}
        onsettings={openSettings}
      />
    {:else if screen === 'setup'}
      <Setup
        {plan}
        {part}
        {wind}
        {hour}
        {weather}
        {cold}
        {paint}
        {shared}
        {totals}
        route={{
          ...{ stops, legs, totals, beacons, spaces, ends: !!plan.to },
          onadd: addVia,
          onremove: (k) => setVia((plan.via ?? []).toSpliced(k, 1), false),
          onearlier: (k) => {
            const via = [...(plan.via ?? [])];
            via.splice(k - 1, 0, ...via.splice(k, 1));
            setVia(via, false);
          },
          onspaces: (on) => (spaces = on),
          onover: (id) => (over = id),
          onto: () => openPart('to'),
        }}
        help={givenHelp ?? prefs.help}
        onpart={openPart}
        onplan={setPlan}
        onhour={setHour}
        onweather={setWeather}
        onhelp={(help) => setPrefs({ help })}
        oncold={(v) => {
          cold = v;
          keepPlan();
        }}
        onpaint={(id) => {
          paint = id;
          keepPlan();
        }}
        onover={(id) => (over = id)}
        onshare={sharePlan}
        onfile={(f) => void openFile(f)}
        kept={keptText}
        onkept={() => void goOnFlying()}
        ondrop={dropShared}
        onfly={start}
        onhome={() => {
          sharing = null;
          void toHome();
        }}
      />
      {#if part === 'route' && profile}
        <Profile
          {profile}
          {legs}
          {totals}
          bands={spaces ? bands : []}
          {cruise}
          chosen={!!plan.cruiseFt}
          onheight={(ft) => setPlan({ cruiseFt: ft ?? undefined }, false)}
          onat={standAt}
        />
      {/if}
    {:else if screen === 'school'}
      {#if briefing}
        <Briefing
          name={lesson.name}
          drawing={DRAWINGS[lesson.id]!}
          onfly={() => {
            briefing = false;
            start();
          }}
          onback={closeBriefing}
        />
      {:else}
        <School
          {lesson}
          {passed}
          onpick={pickLesson}
          onstart={startLesson}
          ondrawing={DRAWINGS[lesson.id] ? openBriefing : null}
          onhome={() => void toHome()}
        />
      {/if}
    {:else if screen === 'challenges'}
      <Challenges
        chosen={chosenTask}
        {today}
        {week}
        {flights}
        help={prefs.help}
        onpick={pickTask}
        onhelp={(help) => setPrefs({ help })}
        onstart={(c) => void startTask(c)}
        onhome={() => void toHome()}
      />
    {:else if screen === 'logbook'}
      <Logbook
        {book}
        part={bookPart}
        flight={bookFlight}
        airport={bookAirport}
        license={bookLicense}
        onpart={(part) => turnBook(() => (bookPart = part))}
        onflight={(id) => turnBook(() => (bookFlight = id))}
        onairport={(id) => turnBook(() => (bookAirport = id))}
        onlicense={(id) => (bookLicense = id)}
        onagain={flyLine}
        onremove={(id) => void removeLine(id)}
        onfrom={(id) =>
          void toSetup().then(() => setPlan({ from: id, runway: null, to: null, via: [] }))}
        onskill={practice}
        onfly={() => void toSetup()}
        onhome={() => void toHome()}
      />
    {:else if screen === 'settings'}
      <div class="veil"></div>
      <Settings
        {prefs}
        {view}
        {sound}
        flying={!!hud}
        onprefs={setPrefs}
        onview={setView}
        onsound={(s) => {
          sound = s;
          simulator?.setSound(s);
        }}
        first={settingsPart}
        onchanged={() => void changed()}
        ondone={leaveSettings}
      />
    {:else if screen === 'loading'}
      <Loading
        from={spotOf(plan.from)!.name}
        to={spotOf(plan.to)?.name ?? null}
        {progress}
        {share}
        gone={falling}
      />
    {:else if screen === 'message'}
      <div class="box panel" role="alert">
        <h2>No flight right now</h2>
        <p>{message}</p>
        <p><a href={base}>Back to the start</a></p>
      </div>
    {/if}
  </div>

  {#if screen === 'debrief' && landed}
    <Debrief
      bind:this={debrief}
      {landed}
      {best}
      units={prefs.units}
      open={!!hud && !hud.over}
      onmoment={(m) => landed?.strip && stage?.standOn(landed.strip, m)}
      onagain={() => flyAgain()}
      onghost={flyAgainst}
      onshare={shareLanding}
      onwatch={watchLanding}
      onflyon={intoFlight}
      ondone={end}
    />
  {/if}

  {#if screen === 'replay' && hud?.replay}
    <div class="ui">
      <Replay
        replay={hud.replay}
        over={!!simulator?.cause}
        onplay={(c) => simulator?.play(c)}
        ontake={takeOver}
        onphoto={openPhoto}
        ondone={leaveReplay}
      />
    </div>
  {/if}
  {#if screen === 'photo' && hud?.photo}
    <div class="ui">
      <Photo
        photo={hud.photo}
        hour={photoHour}
        sky={photoSky}
        look={photoLook}
        effects={photoEffects}
        oneffect={(name, v) => lookOfPhoto(photoLook, { [name]: v })}
        {caption}
        {busy}
        onset={(c) => simulator?.setPhoto(c)}
        onhour={(h) => {
          photoHour = h;
          simulator?.photoLight({ utc: timeOf(h) });
        }}
        onsky={(id) => {
          photoSky = id;
          simulator?.photoLight({ sky: SKIES[id as keyof typeof SKIES] });
        }}
        onlook={(look) => lookOfPhoto(look)}
        onsave={savePhoto}
        ondone={leavePhoto}
      />
    </div>
  {/if}

  {#if (screen === 'flight' || screen === 'replay') && effects?.bars}
    <div class="bars" aria-hidden="true"></div>
  {/if}
  <div class="glass" aria-hidden="true">
    <div
      class="rival"
      bind:this={rival}
      hidden={!(screen === 'replay' || (screen === 'flight' && !paused && !ended))}
    >
      <i></i><span>{chosenTask.task.leader && tasked ? 'Your partner' : 'Ghost'}</span>
      <b bind:this={rivalFar}></b>
    </div>
    <div
      class="rival sign"
      bind:this={sign}
      hidden={!(screen === 'flight' && !paused && !ended && signOver)}
    >
      <i></i><span>{signOver?.name}</span>
      <b bind:this={signFar}></b>
    </div>
    <div class="aim" bind:this={aim} hidden={screen !== 'flight'}></div>
    <div class="middle" bind:this={middle} hidden={screen !== 'flight'}></div>
  </div>

  {#if screen === 'flight' && hud}
    {#if !paused && !ended}
      <Ring
        bind:this={ring}
        {hud}
        {step}
        to={hud.lesson ? hud.lesson.sign : hud.task ? hud.task.sign : nextPlace}
        {units}
        always={hud.lesson?.show}
        {map}
        {levers}
        {told}
        {base}
      />
      {#if hint}
        <p
          class={['hint panel', hint.x > 0.7 && 'left', hint.y > 0.8 && 'above']}
          style:left={`${hint.x * 100}%`}
          style:top={`${hint.y * 100}%`}
        >
          <b>{hint.name}</b> <span>{hint.state}</span>
        </p>
      {/if}
    {/if}
    <div class="ui">
      {#if hud.check}
        <CheckPanel
          check={hud.check}
          onstep={(step) => simulator?.showChecklist(true, step)}
          onswitch={(emergency) => simulator?.switchChecklist(emergency)}
          onshow={(part) => simulator?.show(part)}
          onclose={() => simulator?.showChecklist(false)}
        />
      {/if}
      {#if hud.radio && !paused && !ended && !changing && !newLanding}
        <Radio
          radio={hud.radio}
          talk={hud.talk}
          hands={hud.hands}
          beside={!!hud.check}
          ontoggle={() => simulator?.openRadio()}
          onsay={(k) => simulator?.sayRadio(k)}
          ontalk={(on) => simulator?.holdTalk(on)}
          ontype={(text) => simulator?.typeRadio(text) ?? false}
        />
      {/if}
      {#if hud.stations}
        <StationPanel
          lines={hud.stations}
          ontune={(key) => simulator?.tune(key)}
          onclose={() => simulator?.showStations(false)}
        />
      {/if}
      {#if hud.failures}
        <FailurePanel
          view={hud.failures}
          onrate={(rate) => simulator?.failBy(rate)}
          onset={(name, on) => simulator?.fail(name, on)}
          onshow={() => simulator?.showChance()}
          onrepair={() => simulator?.repair()}
          onclose={() => simulator?.showFailures(false)}
        />
      {/if}
      {#if !paused && !ended}
        <div class="notes" role="status">
          {#if hud.stall}<p class="warn">Stall horn: nose down, more power</p>{/if}
          {#if hud.tooFast}<p class="warn">Too fast: less power, nose up gently</p>{/if}
          {#if hud.brake}<p>{hud.parked ? 'Parking brake' : 'Brakes'}</p>{/if}
          {#if hud.click}<p>Click to steer with the mouse</p>{/if}
          {#if hud.note}<p>{hud.note}</p>{/if}
          {#if recalled && fault && !landed}
            <p>This time: <Keys text={fault.fix} hands={hud.hands} /></p>
          {/if}
          {#if earned}<p>You have earned it: <b>{earned}</b></p>{/if}
          {#if news && (changing || fresh)}<p>{news}</p>{/if}
        </div>
      {/if}
      {#if hud.lesson && !paused && !ended && !changing}
        <Teacher
          lesson={hud.lesson}
          hands={hud.hands}
          ongo={() => simulator?.goOn()}
          onstep={() => simulator?.stepAgain()}
          onagain={() => simulator?.again()}
          onflyon={() => simulator?.leaveLesson()}
          onschool={backToSchool}
        />
      {/if}
      {#if hud.task && !paused && !ended}
        {#if finished && hud.task.phase === 'over'}
          <Result
            result={finished}
            task={chosenTask.task}
            best={bestTask?.points ?? null}
            counted={!!finished.line.counts}
            landed={!!landed && !finished.lost}
            onagain={() => simulator?.again()}
            ondebrief={() => void openDebrief()}
            onflyon={() => simulator?.leaveTask()}
            onend={end}
          />
        {:else}
          <Task
            view={hud.task}
            task={chosenTask.task}
            {counts}
            best={bestTask?.points ?? null}
            ghost={!!bestTask?.ghost && !chosenTask.task.leader}
            ongo={() => simulator?.goTask()}
          />
        {/if}
      {/if}
      {#if tabletOn && !paused && !ended && !hud.inside}
        <Tablet
          bind:this={tablet}
          label={nextPlace ? `Map. Next is ${nextPlace.name}.` : 'Map around the aircraft.'}
          ontouch={(x, y) => simulator?.touchTablet(x, y)}
          onpush={(x, y) => simulator?.pushTablet(x, y)}
          onzoom={(by) => simulator?.zoomTablet(by)}
          onclose={() => simulator?.showTabletOutside(false)}
        />
      {/if}
      {#if training && newLanding && landed && !landed.landing.go && !paused && !ended && !changing}
        <Tries
          points={points?.total ?? null}
          {tries}
          {fault}
          hands={hud.hands}
          onagain={() => simulator?.again()}
          onmore={() => void openDebrief()}
        />
      {:else if newLanding && landed && !paused && !ended && !changing}
        <div class="landed panel" role="status">
          {#if points}
            <b>{points.total}</b>
            <p>
              points at {spotOf(landed.landing.airport)?.name}, runway {landed.landing.runway}
              <span><kbd>Enter</kbd> shows how it was</span>
            </p>
          {:else}
            <p>
              Down in one piece, but beside a runway <span><kbd>Enter</kbd> shows how it was</span>
            </p>
          {/if}
        </div>
      {/if}
      {#if changing && !paused}
        <div class="quick panel scrolls" data-layer>
          <div class="tabs" role="group" aria-label="What to change">
            {#each ['weather', 'picture'] as const as t (t)}
              <button type="button" class="item" aria-pressed={tab === t} onclick={() => (tab = t)}>
                {t === 'weather' ? 'Weather' : 'Picture'}
              </button>
            {/each}
          </div>
          {#if tab === 'weather'}
            <WeatherPicker choice={weather} onpick={setWeather} />
          {:else}
            <PicturePicker {view} onpick={setView} />
          {/if}
          <button type="button" class="plain" onclick={() => openWeather(false)}>Close (J)</button>
        </div>
      {/if}
      {#if paused}
        <Pause
          {base}
          {hour}
          {weather}
          help={givenHelp ?? prefs.help}
          {news}
          onshare={taught || tasked ? null : shareFlight}
          home={homeName}
          fixed={!!hud.task}
          onstep={hud.lesson && !asked ? () => simulator?.stepAgain() : null}
          onresume={() => simulator?.pause(false)}
          onagain={() => simulator?.again()}
          past={simulator?.past ?? 0}
          onback={goBack}
          onwatch={() => watch()}
          onphoto={openPhoto}
          onkeep={!taught && !tasked && simulator?.situation ? () => void saveAndLeave() : null}
          lists={{ checklist: !!hud.check, stations: !!hud.stations, failures: !!hud.failures }}
          onlist={openList}
          onsettings={openSettings}
          onend={endFlight}
          ondebrief={landed ? () => void openDebrief() : null}
          onhour={setHour}
          onweather={setWeather}
          onhelp={(help) => setPrefs({ help })}
        />
      {:else if ended && simulator?.cause}
        <Over
          cause={simulator.cause}
          ago={simulator.past - (simulator.cause.began - simulator.began)}
          past={simulator.past}
          home={homeName}
          note={tasked && !finished?.line.counts
            ? 'Whoever goes back in time flies on for practice.'
            : tasked
              ? 'That was your try for today. From here on it is practice.'
              : null}
          onback={goBack}
          onwatch={() => watch(simulator!.cause!.began - 6)}
          onagain={() => simulator?.again()}
          onend={end}
        />
      {/if}
    </div>
    {#if stats}
      <div class="stats">
        <p>
          {hud.fps.toFixed(0)} fps · graphics {hud.gpuMs.toFixed(1)} ms · main {hud.mainMs.toFixed(
            1,
          )} ms · level {hud.level} · {hud.help}
        </p>
        <p>{hud.line}</p>
        {#each hud.parts as [name, ms] (name)}
          <p>{name}: {ms.toFixed(2)} ms</p>
        {/each}
      </div>
    {/if}
  {/if}

  {#if hud && ['flight', 'replay', 'photo'].includes(screen)}
    <p class="credit">
      Map: U.S. Geological Survey, USDA, © OpenStreetMap contributors{credited &&
      weather.source === 'live'
        ? ' · Weather: Open-Meteo.com'
        : ''}
    </p>
  {/if}

  {#if screen === 'report' && report}
    <pre class="stats" id="report">{JSON.stringify(report, null, 1)}</pre>
  {/if}
  {#if sharing && (screen !== 'flight' || paused)}
    <div class="ui">
      <Share {sharing} address={`${location.origin}${ADDRESS.setup}`} ondone={closeShare} />
    </div>
  {/if}
</main>

<style>
  .world {
    touch-action: none;
  }
  .unseen,
  .away {
    visibility: hidden;
  }
  .map {
    touch-action: none;
    visibility: hidden;
  }
  .film {
    transition: opacity 0.35s;
  }
  .ui {
    transition: opacity 0.2s;
  }
  .ui.moving {
    opacity: 0;
    pointer-events: none;
  }
  .veil {
    position: absolute;
    inset: 0;
    background: #0b11144d;
  }
  .box {
    position: absolute;
    top: 50%;
    left: 50%;
    width: min(440px, 100% - 28px);
    padding: 26px 28px 28px;
    translate: -50% -50%;
  }
  .box p {
    margin: 9px 0 18px;
  }
  .box p:last-child {
    margin-bottom: 0;
  }
  .box .go {
    padding: 9px 20px 11px;
    margin-right: 10px;
    font-size: 18px;
  }
  .box .plain {
    padding: 9px 16px 11px;
    font-size: 17px;
  }
  .glass {
    position: absolute;
    inset: 0;
    overflow: hidden;
    container-type: size;
    pointer-events: none;
  }
  .aim {
    position: absolute;
    top: -16px;
    left: -16px;
    width: 32px;
    height: 32px;
    border: 3px solid #fff;
    border-radius: 50%;
    box-shadow:
      0 0 0 1px #0008,
      inset 0 0 0 1px #0008;
    opacity: 0;
  }
  .rival {
    position: absolute;
    top: -46px;
    left: 0;
    padding: 1px 9px 3px;
    border-radius: var(--r-item);
    background: #0f181c8c;
    color: #b9f7e3;
    font-size: calc(14px * var(--scale));
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    opacity: 0;
    transform: translateX(-50%);
  }
  .rival i {
    position: absolute;
    top: 100%;
    left: 50%;
    height: 10px;
    border-left: 1px solid #b9f7e399;
  }
  .rival b {
    font-weight: 600;
  }
  .rival.sign {
    color: var(--amber);
  }
  .sign i {
    border-color: #ffcf8799;
  }
  .middle {
    position: absolute;
    top: calc(50% - 3px);
    left: calc(50% - 3px);
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 0 0 1px #0008;
    opacity: 0;
  }
  .hint {
    position: absolute;
    width: max-content;
    max-width: 18rem;
    padding: 0.2rem 0.7rem 0.3rem;
    border-radius: var(--r-item);
    pointer-events: none;
    translate: 1.1rem 1.1rem;
  }
  .hint.left {
    translate: calc(-100% - 0.8rem) 1.1rem;
  }
  .hint.above {
    translate: 1.1rem calc(-100% - 0.6rem);
  }
  .hint.left.above {
    translate: calc(-100% - 0.8rem) calc(-100% - 0.6rem);
  }
  .hint b {
    display: block;
    font-weight: 600;
  }
  .hint span {
    font-variant-numeric: tabular-nums;
  }
  .notes {
    position: absolute;
    top: 176px;
    left: 50%;
    display: grid;
    gap: 8px;
    justify-items: center;
    pointer-events: none;
    translate: -50% 0;
  }
  .notes p {
    padding: 7px 18px 9px;
    border-radius: var(--r-button);
    background: var(--panel);
    font-size: 18px;
    font-weight: 600;
    text-align: center;
  }
  .notes .warn {
    background: var(--bad);
    color: #fff;
    font-size: 21px;
  }
  .landed {
    position: absolute;
    bottom: 118px;
    left: 50%;
    display: flex;
    gap: 16px;
    align-items: center;
    padding: 10px 22px 12px;
    line-height: 1.35;
    white-space: nowrap;
    translate: -50% 0;
  }
  .landed b {
    font-size: 42px;
    font-weight: 600;
    letter-spacing: -0.03em;
    line-height: 1;
  }
  .landed span {
    display: block;
    color: var(--soft);
    font-size: 15px;
  }
  .landed kbd {
    padding: 0 6px 1px;
    border: 1px solid #fff8ec59;
    border-radius: 5px;
    font: inherit;
    font-weight: 600;
  }
  .quick {
    position: absolute;
    top: 40px;
    right: 40px;
    width: 380px;
    max-width: calc(100% - 28px);
    max-height: calc(100% - 80px);
    padding: 12px 14px 16px;
  }
  .tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    margin-bottom: 10px;
  }
  .tabs .item {
    display: block;
    font-weight: 600;
    text-align: center;
  }
  .quick > .plain {
    margin: 12px 11px 0;
  }
  /* Two black bars that leave a picture 2.39 times as wide as high. */
  .bars {
    --bar: max(0px, (100dvh - 100vw / 2.39) / 2);
    position: absolute;
    inset: 0;
    border: solid #000;
    border-width: var(--bar) 0;
    pointer-events: none;
  }
  .credit,
  .stats {
    position: absolute;
    text-shadow: 0 1px 2px #000a;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .credit {
    bottom: 5px;
    left: 50%;
    font-size: 11.5px;
    white-space: nowrap;
    translate: -50% 0;
  }
  .stats {
    top: 0.5rem;
    left: 0.5rem;
    max-height: 95vh;
    overflow: auto;
    padding: 0.5rem 0.75rem;
    background: #0a0c10cc;
    font-size: 0.8rem;
    line-height: 1.35;
  }
</style>
