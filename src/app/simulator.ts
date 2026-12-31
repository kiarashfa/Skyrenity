import { loadSettings, loadTone, saveSettings, type SoundSettings } from '../audio/settings.ts';
import { type EarState, Listener } from '../audio/listening/listener.ts';
import { Sound } from '../audio/sound.ts';
import { Head } from '../camera/head.ts';
import { type Effects, effectsOf, type LookName } from '../camera/effects.ts';
import { loadView, prefersCalm } from '../camera/settings.ts';
import { Shake } from '../camera/shake.ts';
import { Lean } from '../camera/lean.ts';
import {
  type CameraPose,
  ChaseCamera,
  cockpitCamera,
  pictureAngle,
  SEAT_VIEW,
} from '../camera/shots.ts';
import { FALL, FALL_FLIES, fallPose } from '../camera/ways.ts';
import { Devices, emptyMap, parseMap, plainName } from '../input/devices.ts';
import { Gamepads, type PadAction } from '../input/gamepad.ts';
import { Keyboard } from '../input/keyboard.ts';
import { type Grip, Pointer } from '../input/pointer.ts';
import { loadHangars } from '../data/airfields/index.ts';
import { AIRLINES } from '../data/airlines.ts';
import { RadioRoom, type RadioView } from './radio.ts';
import { loadWays } from '../data/traffic.ts';
import { loadTerminals, loadYards } from '../data/terminals/index.ts';
import { apronOf } from '../traffic/apron.ts';
import { Ways } from '../traffic/ways.ts';
import { TrafficDesk } from './traffic.ts';
import letters from '../styles/fonts/hanken-grotesk.woff2?url';
import { CARDINAL_LINES, CARDINAL_PAINT, MARK } from '../data/aircraft/cessna-177b-paint.ts';
import { CARDINAL_CHECKLISTS, type CheckState } from '../data/aircraft/cessna-177b-checklists.ts';
import { CARDINAL_SYSTEMS } from '../data/aircraft/cessna-177b-systems.ts';
import { CREW, type Person, personOf } from '../data/aircraft/crew.ts';
import { chosenFittings } from '../data/aircraft/cessna-177b-fittings.ts';
import type { Fittings } from '../render/aircraft/fittings.ts';
import { CARDINAL_TRIM, CARDINAL_WEAR } from '../data/aircraft/cessna-177b-trim.ts';
import { CARDINAL_PANEL } from '../data/aircraft/cessna-177b-panel.ts';
import { CARDINAL_TONE, CARDINAL_VOICE } from '../data/aircraft/cessna-177b-sound.ts';
import { type Files, getData, isMissing, openAssets, traffic } from '../platform/data.ts';
import { makeRoom } from '../platform/data-store.ts';
import { packPlace, PACKS } from '../platform/packs.ts';
import { load } from '../platform/store.ts';
import type { Switches } from '../platform/switches.ts';
import { loadExterior } from '../render/aircraft/load.ts';
import type { CockpitPose } from '../render/cockpit/cockpit.ts';
import { GpsMap, PAPER_INKS } from '../render/cockpit/gps-map.ts';
import { GpsScreen } from '../render/cockpit/gps-screen.ts';
import type { WingAir } from '../render/weather/wing.ts';
import { TabletScreen } from '../render/cockpit/tablet-screen.ts';
import { AIRSPACE } from '../data/map/airspace.ts';
import { SIGHTS } from '../data/map/sights.ts';
import { Tablet } from './tablet.ts';
import type { Situation } from './kept.ts';
import {
  CONTROL_PARTS,
  type ControlPart,
  type Found,
  type MovedPart,
  MOVES,
} from '../render/cockpit/controls.ts';
import { loadCockpit } from '../render/cockpit/load.ts';
import { frameDivider, Governor, LEVELS } from '../render/quality.ts';
import { type Shot, WorldView } from '../render/view.ts';
import type { Mover, Player } from '../traffic/live.ts';
import { latToV } from '../sim/math/mercator.ts';
import { Assist, noWishes, settleInAir } from '../sim/flight/assist.ts';
import {
  type Help,
  HELP,
  type HelpLevel,
  levelFor,
  levelOf,
  LEVELS as HELP_LEVELS,
} from '../sim/flight/help.ts';
import { FlightModel, indicated, weigh } from '../sim/flight/model.ts';
import { FlightRecorder, type Row } from '../sim/flight/recorder.ts';
import { CARDINAL_LANDING } from '../data/aircraft/cessna-177b-landing.ts';
import { FlightWatch, type Landed } from '../game/flight-watch.ts';
import { fromStrip, onStrip, pathAbove, type Strip } from '../game/runways.ts';
import { type Cause, causeOf } from '../game/cause.ts';
import {
  directed,
  fromStand,
  fromWing,
  type Path,
  type ReplayCamera,
  standFor,
} from '../camera/replay-shots.ts';
import { History, Memory } from '../sim/memory.ts';
import { FlightLog } from './flight-log.ts';
import { makerOf, type PadMaker } from '../data/pad-names.ts';
import { faultOf } from '../game/fault.ts';
import { approachTo, type FlightPlan, STRIPS, windOf } from './flight-plan.ts';
import { Avionics } from '../sim/nav/avionics.ts';
import type { Ils, Vor } from '../sim/nav/stations.ts';
import { geoOf, NM, wayTo } from '../sim/nav/waves.ts';
import { STATIONS } from '../data/stations/index.ts';
import { Instruments } from '../sim/systems/instruments.ts';
import { Systems } from '../sim/systems/systems.ts';
import { attitudeToQuat, mixQuat, type Quat, quatToAttitude, rotate } from '../sim/math/frames.ts';
import { DEG, EARTH_A, type Geo, geoDeg } from '../sim/math/geo.ts';
import type { ParkedKind } from '../world/airfields.ts';
import type { CityIndex } from '../world/city.ts';
import { loadBoats } from '../render/life/boats.ts';
import { loadCars } from '../render/life/cars.ts';
import type { HarborIndex } from '../world/harbors.ts';
import { loadParked } from '../render/airports/airfields.ts';
import { loadGear } from '../render/airports/gear.ts';
import { loadTreeShapes } from '../render/trees/trees.ts';
import type { TreeIndex } from '../world/trees.ts';
import { loadLandmarks } from '../render/city/landmarks.ts';
import type { LampIndex } from '../world/lamps.ts';
import { loadList } from '../world/lists.ts';
import type { RoadIndex } from '../world/roads.ts';
import { loadLand } from '../world/land.ts';
import { canPackGround, loadGround } from '../render/terrain/ground.ts';
import { type AirportStore, openAirports } from '../world/airport-store.ts';
import { bent, moonDirection, moonShare, starsToLocal, sunDirection } from '../world/sun.ts';
import type { PackIndex } from '../world/tiles.ts';
import { PoseKeeper } from './aircraft-pose.ts';
import { PhotoCamera, type PhotoState, picture } from './photo.ts';
import { type BenchReport, type BenchScene, type Pose, SCENES, spread } from './bench.ts';
import { Ears, WARN } from './ears.ts';
import { LiveWorld } from './live-world.ts';
import { Ghost, type GhostPoint } from '../game/ghost.ts';
import { pathOf } from './ghost-path.ts';
import { LessonRun, type LessonView, powerOf } from '../game/lesson.ts';
import { ChallengeRun, type TaskResult, type TaskView } from '../game/challenge.ts';
import type { Flight } from '../game/logbook.ts';
import { GALLON, LessonWatch, type Watched } from './lesson-watch.ts';
import { type ReadyTask, turnedWeather } from './task.ts';
import type { Ready } from './school.ts';
import { windAt, windFrom } from '../world/air-flow.ts';
import { placesOn } from './route.ts';
import type { Place } from '../sim/nav/gps.ts';
import { askLive } from '../world/live-weather.ts';
import { KNOT, SKIES, type Weather } from '../world/weather.ts';
import { saveFlight } from './save-flight.ts';
import { type CheckView, Checklists } from './checklists.ts';
import { type FailureView, Trouble } from './trouble.ts';
import type { FailureRate } from '../data/aircraft/cessna-177b-failures.ts';
import type { Circuit } from '../sim/systems/data.ts';
import type { FailureName } from '../sim/systems/failures.ts';
import { CabinSounds } from './cabin-sounds.ts';
import { GpsUnit } from './gps-unit.ts';
import { Hands } from './hands.ts';
import { StartUp } from './start-up.ts';
import { AIRCRAFT, FUEL, LOAD, type Start } from './starts.ts';

export interface HudState {
  speedKt: number;
  altitudeFt: number;
  headingDeg: number;
  climbFpm: number;
  /** Wind without its gusts: where it comes from, degrees, and its speed. */
  windFrom: number;
  windKt: number;
  /** How fast the air rises here apart from gusts, ft/min, while it is shown; otherwise null. */
  airFpm: number | null;
  /** Angle of the wing to the air and what is left of it before the stall, degrees, and lift against weight. */
  wing: { angleDeg: number; leftDeg: number; load: number } | null;
  /** Position of the power lever, 0 to 1. */
  power: number;
  rpm: number;
  flapsDeg: number;
  brake: boolean;
  /** The parking brake is set. */
  parked: boolean;
  /** Seen from the seat. */
  inside: boolean;
  /** The wing is close to its largest angle. */
  stall: boolean;
  /** Close to the speed the airframe must not pass. */
  tooFast: boolean;
  /** Name of the help the pilot gets. */
  help: string;
  /** What the co-pilot leaves to the pilot. */
  own: { trim: boolean; engine: boolean };
  /** From -1 to 1, nose up positive. */
  trim: number;
  /** Position of the propeller lever, 0 to 1. */
  propeller: number;
  cowlFlaps: boolean;
  /** Where the aircraft is: degrees, and compass north from true north. */
  latDeg: number;
  lonDeg: number;
  northDeg: number;
  /** It is night outside. */
  dark: boolean;
  paused: boolean;
  /** Why the flight is over, or null. */
  over: string | null;
  /** The replay that runs, or null. */
  replay: ReplayState | null;
  /** The lesson that goes on, and the place its sign stands over, degrees. */
  lesson: (LessonView & { sign: { name: string; lat: number; lon: number } | null }) | null;
  /** The challenge that goes on, and the place its sign or next ring stands over, degrees. */
  task: (TaskView & { sign: { name: string; lat: number; lon: number } | null }) | null;
  /** The places still to come and those behind, degrees, or null without a plan. */
  route: RouteState | null;
  /** What flies now: keys, or a controller and its maker. */
  hands: 'keys' | PadMaker;
  /** The camera of the photo mode, and how far the aircraft is, or null. */
  photo: (PhotoState & { meters: number }) | null;
  /** The radio, or null where there is none: in lessons and challenges. */
  radio: RadioView | null;
  /** Talking with a microphone. */
  talk: EarState;
  /** Something that just happened, shown for a moment. */
  note: string | null;
  /** The open checklist, or null. */
  check: CheckView | null;
  /** What the autopilot does, or null while it is off. */
  pilot: string | null;
  /** Stations around the aircraft while their list is open, or null. */
  stations: StationLine[] | null;
  /** What can be broken, while that list is open, or null. */
  failures: FailureView | null;
  /** The mouse flies, but the browser waits for a click first. */
  click: boolean;
  fps: number;
  gpuMs: number;
  mainMs: number;
  level: number;
  parts: [string, number][];
  line: string;
}

/** The plan of the GPS for the display. */
export interface RouteState {
  from: { lat: number; lon: number } | null;
  places: { name: string; lat: number; lon: number }[];
  /** Number of the place that is flown to, or null when the last one lies behind. */
  next: number | null;
}

/** One line in the list of stations. */
export interface StationLine {
  /** Names it for `tune`. */
  key: string;
  name: string;
  mhz: string;
  nm: number;
  /** Magnetic direction to it, or of the runway, degrees. */
  course: number;
  landing: boolean;
  /** NAV 1 is tuned to it. */
  tuned: boolean;
}

export interface Progress {
  /** Megabytes that are here, how many of them came over the network, and all that are needed. */
  loaded: number;
  network: number;
  total: number;
  /** What the pilot waits for: files, or the graphics chip that gets everything ready. */
  stage: 'files' | 'picture';
}

/** A replay: seconds of the recorder, and what happened when. */
export interface ReplayState {
  from: number;
  to: number;
  at: number;
  playing: boolean;
  speed: number;
  camera: ReplayCamera;
  marks: { at: number; text: string }[];
}

/** Readings that must move smoothly. */
export type Gauge = Pick<HudState, 'speedKt' | 'altitudeFt' | 'headingDeg' | 'climbFpm'>;

/** Pack of the models and pictures that all regions share. */
const SHARED = 'assets-core';
/** Bytes of the ground around a start place, until they have been added up. */
const GUESS = 21e6;
/** The first picture waits this long for files that fail, ms. */
const PATIENCE = 8000;
const STEP = 1 / 240;
const DAY = 86_400_000;
/** The weather outside is asked for again after this time, ms. */
const NEWS = 15 * 60_000;
/** Share of gusts and wind that is left on a gentle day. */
const GENTLE = 0.45;
/** Hectopascals in an inch of mercury. */
const HPA_INHG = 33.8639;
const FLAPS = [0, 0.5, 1];
/** The first row of a flight is written by then, s; the one before it is of another place. */
const SETTLED = 0.05;
/** Power for one click of the mouse wheel. */
const NOTCH = 0.05;
/** How far the aim may lie from the nose. */
const ASIDE = 38 * DEG;
const ABOVE = 18 * DEG;

const HELP_NAMES = { relaxed: 'Relaxed', assisted: 'Assisted', real: 'Real' } as const;
const helpName = (h: Help): string => {
  const level = levelOf(h);
  return level ? HELP_NAMES[level] : 'Own mix';
};
/** Share of the picture height that the mouse moves for full yoke. */
const YOKE_TRAVEL = 0.28;

const MOVED = Object.keys(MOVES) as MovedPart[];

const limit = (v: number, most: number) => Math.max(-most, Math.min(most, v));
const share = (v: number) => Math.max(0, Math.min(1, v));

/** How a challenge ended. */
export interface Finished extends TaskResult {
  /** Nobody went back in time. */
  valid: boolean;
  level: HelpLevel;
  /** The way it was flown. */
  run: Ghost | null;
  /** Its line for the logbook, still without points. */
  line: NonNullable<Flight['challenge']>;
}

/** What only the keyboard can ask for. */
type OwnAction =
  | ('mouse' | 'save' | 'help' | 'sound' | 'landingLight' | 'air')
  | (
      | 'controls'
      | 'checklist'
      | 'startUp'
      | 'yokes'
      | 'seat'
      | 'pilot'
      | 'stations'
      | 'gps'
      | 'tablet'
      | 'failures'
    );

/** Words beside the mouse: what it points at, how that stands, and what can be done. */
export interface Hint {
  x: number;
  y: number;
  name: string;
  state: string;
}

/** One moment of the flight, for drawing between two steps. */
interface Moment {
  at: Geo;
  attitude: Quat;
}

/** What belongs to a moment and lies in no object of its own. */
interface Aside {
  timeUtc: number;
  night: number;
  fuelAtStart: number;
  ownPressure: boolean;
  landingLight: boolean | null;
}

/** When aircraft have their landing lights on. */
const LANDING_LIGHTS: ReadonlySet<string> = new Set([
  'approach',
  'landing',
  'takeoff',
  'climb',
  'pattern',
]);

/** Starts everything, runs the loop and connects the modules. */
export class Simulator {
  private view!: WorldView;
  private keys!: Keyboard;
  private pointer!: Pointer;
  private pads!: Gamepads;
  private devices!: Devices;
  private readonly recorder = new FlightRecorder();
  private readonly watch = new FlightWatch(
    STRIPS,
    CARDINAL_LANDING,
    { kg: AIRCRAFT.mass.maxKg, flaps: AIRCRAFT.controls.flapsMax },
    () => helpName(this.assist.help),
    (l) => {
      l.landing.level = levelFor(this.assist.help);
      if (this.view.isDark) l.landing.night = true;
      this.log.write('open');
      this.on.landed(l);
    },
  );
  private readonly log = new FlightLog(this.watch, () => ({
    rewinds: this.rewinds,
    fuel: Math.max(0, this.fuelAtStart - this.fuelNow),
    night: Math.round(this.night),
    help: helpName(this.assist.help),
  }));
  private fuelAtStart = 0;
  /** Seconds of night in the air. */
  private night = 0;
  /** Where the mouse points: heading and angle of climb, rad. */
  private readonly aim = { heading: 0, climb: 0 };
  /** The mouse as a yoke, when nobody holds the aircraft for the pilot: right and back positive. */
  private readonly yoke = { x: 0, y: 0 };
  private note: { text: string; until: number } | null = null;
  private model!: FlightModel;
  private world!: LiveWorld;
  private readonly chase = new ChaseCamera();
  private readonly head = new Head();
  private readonly seeing = loadView();
  private headMoves = this.seeing.head;
  private readonly push = { x: 0, y: 0, z: 0 };
  private readonly zoom = { inside: 1, outside: 1 };
  private readonly keeper = new PoseKeeper();
  private readonly instruments = new Instruments();
  private readonly systems = new Systems(CARDINAL_SYSTEMS, FUEL);
  private readonly avionics = new Avionics();
  private readonly trouble = new Trouble(this.systems);
  private readonly gps: GpsUnit;
  private screen: GpsScreen | null = null;
  private readonly tablet: Tablet;
  private tabletScreen: TabletScreen | null = null;
  /** The tablet lies over the picture, outside of the cockpit. */
  private tabletOut = false;
  private readonly tabletAge = { drawn: 9, looked: 0 };
  /** The finger pushes the map of the tablet. */
  private pushing = false;
  /** Seconds since the map was drawn, and since the ground was looked at for it. */
  private readonly mapAge = { drawn: 9, looked: 0 };
  private readonly assist = new Assist();
  private readonly wish = noWishes();
  private readonly hands: Hands;
  private readonly handed = () =>
    new Hands({
      systems: this.systems,
      assist: this.assist,
      wish: this.wish,
      instruments: this.instruments,
      avionics: this.avionics,
      gps: this.gps,
      sensed: () => this.sensed(),
      landingLight: {
        read: () => this.landingLight ?? this.view.isDark,
        write: (on) => (this.landingLight = on),
      },
      pressure: (pa) => {
        this.ownPressure = true;
        this.setPressure(pa);
      },
    });
  private readonly startUp = new StartUp();
  private readonly checklists = new Checklists(CARDINAL_CHECKLISTS);
  private check: CheckView | null = null;
  private checking = false;
  /** All controls are lit up. */
  private showing = false;
  /** A control that a checklist points at, and until when. */
  private pointed: { part: ControlPart; until: number } | null = null;
  private readonly lean = new Lean();
  /** Place of the controller's hand in the picture, or null while its sticks fly and look. */
  private padHand: { x: number; y: number } | null = null;
  private padDown = false;
  private padNotch = 0;
  private under: Found | null = null;
  private held: ControlPart | null = null;
  /** It was taken with the other button. */
  private heldBack = false;
  private hinted = '';
  /** The pilot has set the altimeter by hand. */
  private ownPressure = false;
  private readonly ears = new Ears();
  private readonly hearing = loadSettings();
  private sound: Sound | null = null;
  private readonly cabin: CabinSounds;
  /** Files of the own aircraft. */
  private files: Files | null = null;
  private sounding: Promise<Sound | null> | null = null;
  private now: Moment;
  private before: Moment;
  private over: string | null = null;
  private why: Cause | null = null;
  /** The last half hour, moment by moment, to go back to. */
  private history!: History<Aside>;
  private replay:
    (ReplayState & { now: Memory; aside: Aside; over: string | null; inside: boolean }) | null =
    null;
  /** Seconds that the flight waits after going back, until the hands are ready. */
  private ready = 0;
  /** The lesson of this flight. It goes back in time like everything else. */
  private readonly school = {
    run: null as LessonRun | null,
    /** Or the challenge. */
    task: null as ChallengeRun | null,
    watch: new LessonWatch(),
  };
  /** The most help the pilot had in this challenge, and whether its weather has turned. */
  private easiest: HelpLevel = 'real';
  private turned = false;
  /** The step whose view and failures have been set up. */
  private prepared = -1;
  private rewinds = 0;
  private governor: Governor;
  private inside: boolean;
  private paused = false;
  /** The landing light as the pilot has switched it; before that it is on in the dark. */
  private landingLight: boolean | null = null;
  /** A still view or a measured path: nothing is flown. */
  private fixed = false;
  private timeUtc: number;
  /** Time that the clock still has to run through after a jump, ms. */
  private timeOwed = 0;
  private raf = 0;
  private last = 0;
  /** Seconds since the picture before, also while the flight stands still. */
  private elapsed = 0;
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
    private readonly begin: {
      start: Start;
      /** Where it begins and where it goes, for the logbook. */
      plan: FlightPlan;
      /** The camera comes down from the map: nothing is drawn until `fall` is called. */
      fall: boolean;
      timeUtc: number;
      mouse: boolean;
      help: Help;
      /** The sky to begin with; `live` keeps it like the weather outside. */
      weather: Weather;
      live: boolean;
      /** Name of that sky. */
      sky: string;
      /** Engine off and everything dark, when the flight begins on the ground. */
      cold: boolean;
      /** Somebody's run from the same start, to fly against. */
      ghost: Ghost | null;
      lesson: Ready | null;
      /** A challenge, the day or week it belongs to, and whether this is the one try that counts. */
      challenge: { ready: ReadyTask; key: string | null; counts: boolean } | null;
      /** A flight that was laid aside and goes on from `start`. Only the first start belongs to it. */
      resume: Situation | null;
    },
    private readonly on: {
      hud: (h: HudState) => void;
      /**
       * Place of the aim, or of the yoke, in the picture: 0 to 1 from the top left. Called for
       * every picture.
       */
      aim: (at: { x: number; y: number } | null, yoke: boolean) => void;
      /** What the mouse points at in the cockpit. */
      hint: (h: Hint | null) => void;
      progress: (p: Progress) => void;
      /** What the display outside the cockpit shows, for every picture. */
      gauge: (g: Gauge) => void;
      /** Place of the ghost in the picture and how far it is, for every picture; null when it is not seen. */
      ghost: (at: { x: number; y: number; meters: number } | null) => void;
      /** The same for the sign of a lesson, or its next ring. */
      sign: (at: { x: number; y: number; meters: number } | null) => void;
      /** The tablet over the picture has been drawn anew, or is closed. */
      tablet: (picture: OffscreenCanvas | null) => void;
      /** A challenge is over. */
      finished: (r: Finished) => void;
      /** A lesson was passed for the first time on this flight. */
      passed: (id: string) => void;
      ready: () => void;
      /** A landing is over: the aircraft taxis, or it has taken off again. */
      landed: (l: Landed) => void;
      report: (r: BenchReport) => void;
      lost: () => void;
    },
  ) {
    this.gps = new GpsUnit(
      this.avionics,
      () => this.systems.gyros.field.declination,
      switches.gps ?? 'dash',
    );
    this.tablet = new Tablet(
      this.avionics,
      {
        at: () => this.now.at,
        velocity: () => this.model.velocity,
        heading: () => quatToAttitude(this.now.attitude).heading,
        north: () => this.systems.gyros.field.declination,
        ground: (g) => this.world.groundHeight(g),
        wind: () => windOf(this.view.weather),
      },
      SIGHTS,
      AIRSPACE,
    );
    this.hands = this.handed();
    this.cabin = new CabinSounds({
      hands: this.hands,
      systems: this.systems,
      avionics: this.avionics,
      side: (part) => {
        const at = this.view.cockpit.middle(part);
        return at ? limit((at.x - AIRCRAFT.eye.y) / 0.55, 1) : 0;
      },
    });
    const scene = switches.bench ? SCENES[switches.bench] : undefined;
    const { start } = begin;
    this.now = scene
      ? moment(scene.at(0))
      : moment({ at: start.at, attitude: { heading: start.heading, pitch: 0, bank: 0 } });
    if (switches.at && !scene) {
      const [lat, lon, height, heading, pitch = 0] = switches.at as [
        number,
        number,
        number,
        number,
        number?,
      ];
      this.now = moment({
        at: geoDeg(lat, lon, height),
        attitude: { heading: heading * DEG, pitch: pitch * DEG, bank: 0 },
      });
      this.fixed = true;
    }
    this.assist.help = begin.help;
    this.before = this.now;
    const hour = switches.hour === null ? null : Date.UTC(2026, 5, 21) + switches.hour * 3_600_000;
    this.timeUtc = scene?.timeUtc ?? hour ?? begin.timeUtc;
    this.inside = scene?.inside ?? switches.view === 'cockpit';
    this.governor = new Governor(switches.mode);
    if (scene) this.fixed = true;
    if (scene) this.bench = { scene, name: switches.bench!, start: -1, run: new BenchRun() };
  }

  async start(): Promise<void> {
    // Asked first, so that nothing is downloaded for a picture that cannot be drawn.
    const probe = document.createElement('canvas').getContext('webgl2');
    if (!probe) {
      throw new Error('WebGL2 is not available');
    }
    // A picture that stands still and a measured flight make no sound.
    if (!this.fixed) this.sounding = Sound.start(CARDINAL_VOICE, loadTone(CARDINAL_TONE));
    const { address, index: contents } = packPlace(this.switches.pack);
    const every = setInterval(() => this.tellProgress(), 100);
    this.stopTelling = () => clearInterval(every);
    await makeRoom(this.switches.pack, SHARED);
    const [index, assets] = await Promise.all([
      getData(address + contents).then((r) => r.json() as Promise<PackIndex>),
      openAssets(SHARED),
    ]);
    const stations = STATIONS[this.switches.pack]?.();
    if (stations) {
      this.avionics.use(await stations);
      this.gps.use(this.avionics.stations);
      this.tablet.use(this.avionics.stations);
    }
    const voices = assets('voices');
    const ears = assets('listening');
    this.earFile = (file) => {
      const url = ears(file);
      return isMissing(SHARED, url) ? Promise.reject(new Error(`No ${file}`)) : getData(url);
    };
    void this.sounding?.then((sound) => {
      if (!sound || this.disposed) return;
      this.radio.voice.use(sound.context, async (reader) => {
        const url = voices(`${reader}.bin`);
        // An older edition of the shared files has no voices.
        if (isMissing(SHARED, url)) throw new Error(`No voice of ${reader}`);
        return (await getData(url)).arrayBuffer();
      });
    });
    const s = this.switches;
    const models = assets(`aircraft/${AIRCRAFT.id}`);
    const [
      fields,
      exterior,
      cabin,
      scans,
      land,
      city,
      roads,
      marks,
      trees,
      leaves,
      parked,
      harbors,
      lamps,
      hulls,
      cars,
      stars,
      hangars,
    ] = await Promise.all([
      openAirports(address, index.airports).then(async (f) => {
        await f.store.around(this.now.at);
        return f;
      }),
      loadExterior(models),
      loadCockpit(models),
      loadGround(assets('scenery/ground'), canPackGround(probe)),
      loadLand(address, index.land),
      loadList<CityIndex>(address, index.city),
      loadList<RoadIndex>(address, index.roads),
      loadLandmarks(address, index.landmarks),
      loadList<TreeIndex>(address, index.trees),
      loadTreeShapes(assets('scenery/trees'), canPackGround(probe)),
      loadParked(assets('aircraft/parked')),
      loadList<HarborIndex>(address, index.harbors),
      loadList<LampIndex>(address, index.lamps),
      loadBoats(assets('vehicles/boats')),
      loadCars(assets('vehicles/cars')),
      getData(assets('scenery/sky')('stars.bin'))
        .then((r) => r.arrayBuffer())
        .catch(() => null),
      loadHangars(),
    ]);
    this.airports = fields.store;
    this.closeAirports = fields.dispose;
    if (this.disposed) return fields.dispose();
    const craft = {
      model: exterior,
      lines: CARDINAL_LINES,
      cabin,
      faces: CARDINAL_PANEL,
      unit: this.gps.name,
      center: weigh(AIRCRAFT, LOAD).cg,
      eye: AIRCRAFT.eye,
    };
    this.view = new WorldView(
      this.canvas,
      { index, address },
      this.airports.near,
      craft,
      {
        scans,
        land,
        city,
        roads,
        marks,
        trees,
        leaves,
        fields,
        parked,
        airlines: AIRLINES,
        hangars,
        letters,
        harbors,
        lamps,
        hulls,
        cars,
        stars,
      },
      {
        order: s.order,
        aa: s.aa ?? 'msaa2',
        packed: s.tiles === 'bc1',
        clouds: s.clouds,
        steps: s.steps,
        pixels: s.pixels,
        wide: s.color === 'wide',
        weather: this.firstSky(),
        off: s.off,
      },
    );
    // Lines and markings on the airports follow as soon as the networks are here.
    const { terrain } = this.view;
    void loadWays().then((files) => {
      if (this.disposed) return;
      const all = files.map((f) => new Ways(f));
      terrain.paintAprons(all.map(apronOf));
      const url = assets('airports')('bridge.mesh');
      // An older edition of the shared files has no bridges.
      const bridge = isMissing(SHARED, url)
        ? null
        : getData(url).then(
            (r) => r.arrayBuffer(),
            () => null,
          );
      const things = assets('gear');
      const gear = isMissing(SHARED, things('gear.mesh'))
        ? null
        : loadGear(things, s.tiles === 'bc1').catch(() => null);
      return Promise.all([loadTerminals(), loadYards(), bridge, gear]).then(
        ([fields, yards, model, shapes]) => {
          if (this.disposed) return;
          this.view.airfields.furnish(
            fields.map((field) => {
              const own = all.find((w) => w.ident === field.ident);
              const gates = (own?.stands ?? [])
                .map((g, stand) => ({ ...g, stand, name: g.name.length < 5 ? g.name : '' }))
                .filter((g) => g.place > 2);
              const lanes = own?.lanes() ?? [];
              return { field, gates, lanes, yard: yards[field.ident] };
            }),
            ...([model, shapes, (g: Geo) => this.world.groundHeight(g)] as const),
          );
        },
      );
    });
    if (this.view.cockpit.hasScreen) {
      this.screen = new GpsScreen(new GpsMap(this.view.terrain.ground));
      this.view.cockpit.screen.value = this.screen.texture;
    }
    this.tabletScreen = new TabletScreen(new GpsMap(this.view.terrain.ground, PAPER_INKS, 480));
    this.view.cockpit.tabletScreen.value = this.tabletScreen.texture;
    this.files = models;
    this.dress({ paint: s.paint, trim: s.trim, wear: s.wear, fittings: s.fit, crew: s.crew });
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
    // A measured flight looks the same for everybody.
    const look = s.look ?? (this.bench ? 'natural' : this.seeing.look);
    const own = this.bench ? { natural: {}, cinematic: {} } : this.seeing.effects;
    this.setPicture(look, effectsOf(look, own, prefersCalm()), true);
    this.view.timers.enabled = true;
    this.view.timers.onValue = (name, ms) => this.measured(name, ms);
    this.keys = new Keyboard((code) => this.key(code));
    this.keys.half = this.half;
    this.pointer = new Pointer(this.canvas, this.fixed ? null : this.grip);
    this.pointer.flying = this.begin.mouse && !this.fixed;
    this.pads = new Gamepads(
      // While the flight stands still, a controller works the menu.
      (action) => {
        if (!this.paused || action === 'pause') this.act(action);
      },
      () => this.tell('Controller ready'),
    );
    this.devices = new Devices(
      parseMap(load('controls')) ?? emptyMap(),
      (action) => this.act(action),
      (used, idle) => {
        const names = (ids: string[]) => ids.map(plainName).join(' and ');
        const parts = [
          used.length ? `${names(used)} ready.` : '',
          idle.length ? `Not set up yet: ${names(idle)}.` : '',
        ];
        this.tell(parts.filter(Boolean).join(' '));
      },
    );
    this.watcher.observe(this.canvas);
    window.addEventListener('pagehide', this.leave);
    this.updateSun();
    this.world = new LiveWorld(this.view.terrain.ground, this.airports.near, this.view);
    this.setPressure(this.view.weather.pressureHpa * 100);
    this.live = this.begin.live && !this.switches.sky && !this.bench;
    this.model = new FlightModel(AIRCRAFT, this.world, LOAD);
    this.kinds = parked.index.kinds;
    this.openTraffic();
    const { model, assist, wish, yoke, aim, systems, avionics, instruments } = this;
    this.history = new History([
      ...[model, assist, wish, yoke, aim, systems, avionics, instruments],
      ...[this.trouble, this.checklists, this.startUp, this.watch, this.school],
      ...this.radio.memory,
    ]);
    await this.load();
    this.sound = await this.sounding;
    if (this.disposed) return;
    this.asleep = this.begin.fall && !this.fixed;
    this.setVolume();
    if (!this.fixed) this.restart();
    this.on.ready();
    if (this.missing) this.tell('No connection: some of the ground is missing');
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  /** The sky follows the weather outside. */
  private live = false;
  private asked = 0;

  private firstSky(): Weather {
    if (this.bench) return SKIES[this.bench.scene.sky ?? 'fair'];
    return this.switches.sky ? SKIES[this.switches.sky] : this.begin.weather;
  }

  /** Turns the sky into another one, slowly enough to watch it. */
  setWeather(w: Weather, live = false): void {
    this.live = live;
    this.asked = performance.now();
    this.view.setWeather(w);
    if (!this.ownPressure || this.assist.help.engine) {
      this.ownPressure = false;
      this.setPressure(w.pressureHpa * 100);
    }
  }

  private setPressure(pa: number): void {
    this.instruments.settingPa = pa;
    this.view.cockpit.setPressure(pa / 100 / HPA_INHG);
  }

  /** Look and camera effects; they change within half a second. */
  setPicture(look: LookName, effects: Effects, atOnce = false): void {
    this.view.setLook(look, effects, atOnce);
    this.shaking = effects.shake;
  }
  private shaking = 0;
  private readonly shake = new Shake();

  /** Whoever closes the page keeps the flight in the logbook. */
  private readonly leave = () => this.log.write(this.ending);

  /** Middle of the flight, for asking about the weather there. */
  get place(): { latDeg: number; lonDeg: number } {
    return { latDeg: this.now.at.lat / DEG, lonDeg: this.now.at.lon / DEG };
  }

  /** Asks for the weather outside now and then. Without an answer the sky stays as it is. */
  private followWeather(now: number): void {
    if (!this.live) return;
    this.asked ||= now;
    if (now - this.asked < NEWS) return;
    this.asked = now;
    const { latDeg, lonDeg } = this.place;
    void askLive(latDeg, lonDeg)
      .then((w) => {
        if (this.live && !this.disposed) this.setWeather(w, true);
      })
      .catch(() => {});
  }

  private readonly watcher = new ResizeObserver(() => this.view.resize());

  private stopTelling = (): void => {};
  private stage: Progress['stage'] = 'files';
  /** The flight begins without all of its ground. */
  private missing = false;

  private tellProgress(): void {
    const loaded = traffic.all / 1e6;
    const planned = this.view?.planned ? this.view.planned + this.airports.planned : GUESS;
    const first = [this.switches.pack, SHARED].reduce((s, p) => s + (PACKS[p]?.first ?? 0), 0);
    // Some ground is read twice, for the trees on it, so the sum can come out a little higher.
    const total = Math.max((first + planned) / 1e6, loaded);
    const network = traffic.network / 1e6;
    this.on.progress({ loaded, network, total, stage: this.stage });
  }

  private async load(): Promise<void> {
    const start = performance.now();
    this.view.lamps.rehearsal = true;
    const compiled = this.view.compile();
    let [before, moved] = [traffic.all, start];
    for (;;) {
      if (this.disposed) return;
      const done = this.view.prepare(this.shot(0, 1));
      if (traffic.all !== before) [before, moved] = [traffic.all, performance.now()];
      // Without a connection the flight begins with what there is, if it is anything at all.
      const lost = traffic.failed > 0 && performance.now() - moved > PATIENCE;
      if (lost && this.view.terrain.stats.loaded > 0) {
        this.missing = true;
        break;
      }
      if (done || lost || performance.now() - start > 300_000) break;
      // Timers go on in a hidden page, unlike animation frames.
      await new Promise((r) => setTimeout(r, 16));
    }
    if (this.view.terrain.stats.loaded === 0) throw new Error('The map data could not be loaded.');
    this.stage = 'picture';
    this.tellProgress();
    await compiled;
    // Draws both views once, so that every shader is ready before the flight begins.
    const { inside } = this;
    for (const v of [!inside, inside]) {
      this.inside = v;
      this.cut = true;
      // First with every lamp of the night, then as the hour is.
      for (let k = 0; k < 6; k++) {
        this.view.lamps.rehearsal = k < 3;
        this.view.draw(this.shot(0, 1));
      }
    }
    // Otherwise the first seconds of the flight would stand still behind this work.
    await this.view.caughtUp();
    this.stopTelling();
  }

  private static readonly KEYS: Record<string, PadAction | OwnAction> = {
    KeyC: 'view',
    KeyP: 'pause',
    KeyR: 'restart',
    KeyF: 'flapsDown',
    KeyV: 'flapsUp',
    KeyM: 'mark',
    KeyK: 'save',
    KeyN: 'mouse',
    KeyL: 'help',
    KeyX: 'cowlFlaps',
    KeyO: 'sound',
    KeyH: 'landingLight',
    KeyB: 'air',
    Digit1: 'controls',
    Digit2: 'checklist',
    Digit3: 'startUp',
    Digit4: 'yokes',
    Digit5: 'pilot',
    Digit6: 'stations',
    Digit7: 'gps',
    Digit8: 'failures',
    Digit9: 'tablet',
    Escape: 'seat',
  };

  private key(code: string): void {
    // While the radio is open the numbers are calls.
    const number = /^(?:Digit|Numpad)([1-6])$/.exec(code)?.[1];
    if (number && this.radio.isOpen && !this.replay) return this.radio.say(Number(number) - 1);
    const action = Simulator.KEYS[code];
    if (action) this.act(action);
    else if (this.bench) return;
    else if (code === 'BracketRight') this.shiftTime(20);
    else if (code === 'BracketLeft') this.shiftTime(-20);
  }

  private act(action: PadAction | OwnAction): void {
    // A replay has buttons of its own.
    if (this.bench || this.replay || this.photo) return;
    const { wish, pointer } = this;
    if (action === 'radio') return this.openRadio();
    if (action === 'view') {
      this.showTabletOutside(false);
      this.inside = !this.inside;
      this.cut = true;
    } else if (action === 'pause') this.pause(!this.paused);
    else if (action === 'sound') {
      this.hearing.on = !this.hearing.on;
      saveSettings(this.hearing);
      this.setVolume();
      this.tell(!this.sound ? 'No sound here' : this.hearing.on ? 'Sound on' : 'Sound off');
    } else if (action === 'landingLight') {
      this.landingLight = !(this.landingLight ?? this.view.isDark);
      this.tell(this.landingLight ? 'Landing light on' : 'Landing light off');
    } else if (action === 'hand') {
      if (!this.inside) return this.tell('The hand works in the cockpit');
      this.padHand = this.padHand ? null : { x: 0.5, y: 0.6 };
      this.tell(
        this.padHand ? 'Hand: right stick moves, bottom button takes, pad turns' : 'Hand away',
      );
    } else if (action === 'seat') this.lean.back();
    else if (action === 'controls' || action === 'yokes') {
      if (!this.inside) return this.tell('This works in the cockpit. C changes the view.');
      if (action === 'controls') this.showing = !this.showing;
      else this.hideYokes(!this.view.cockpit.yokesHidden);
    } else if (action === 'checklist') this.showChecklist(!this.checking);
    else if (action === 'startUp') this.startEngine();
    else if (action === 'pilot') this.switchPilot();
    else if (action === 'stations') this.showStations(!this.listing);
    else if (action === 'gps') this.lookAtGps();
    else if (action === 'tablet') this.lookAtTablet();
    else if (action === 'failures') {
      if (this.school.task) return this.tell('Not in a challenge');
      this.showFailures(!this.breaking);
    } else if (action === 'air') {
      this.seeAir(this.view.air ? 'wing' : this.view.wingAir ? null : 'air');
    } else if (action === 'lookAhead') pointer.look.x = pointer.look.y = 0;
    else if (this.fixed) return;
    else if (action === 'restart') this.restart();
    else if (action === 'flapsDown') wish.flaps = FLAPS.find((f) => f > wish.flaps) ?? 1;
    else if (action === 'flapsUp') wish.flaps = FLAPS.findLast((f) => f < wish.flaps) ?? 0;
    else if (action === 'mark') this.tell(`Moment ${this.recorder.mark()} marked`);
    else if (action === 'save') {
      const help = helpName(this.assist.help);
      saveFlight(this.recorder.file(AIRCRAFT.id, this.model.mass.kg, help));
      this.tell('Flight saved to a file');
    } else if (action === 'cowlFlaps') {
      if (this.assist.help.engine) return;
      wish.cowlFlaps = wish.cowlFlaps > 0.5 ? 0 : 1;
      this.tell(wish.cowlFlaps ? 'Cowl flaps open' : 'Cowl flaps closed');
    } else if (action === 'help') {
      // One's own mix goes on to the first level.
      const level = levelOf(this.assist.help);
      const next = HELP_LEVELS[(level ? HELP_LEVELS.indexOf(level) + 1 : 0) % HELP_LEVELS.length]!;
      this.assist.setHelp(HELP[next], this.model);
      this.handLevers();
      this.aimAhead();
      this.recorder.note('help', HELP_NAMES[next]);
      this.tell(HELP_NAMES[next]);
    } else {
      pointer.setFlying(!pointer.flying);
      this.aimAhead();
      this.tell(pointer.flying ? 'Flying with the mouse' : 'Flying with keys');
    }
  }

  /** Shows the moving air around, the air at the wing, or neither. */
  private seeAir(what: 'air' | 'wing' | null): void {
    this.view.air = what === 'air' ? this.world.flow : null;
    this.view.wingAir = what === 'wing' ? this.wingAir() : null;
    const words = {
      air: 'Seeing the air: orange rises, blue sinks. Again for the wing.',
      wing: this.inside
        ? 'Lift and flow at the wing. C looks from outside.'
        : 'Lift and flow at the wing: green holds, red has let go',
    };
    this.tell(what ? words[what] : 'Air hidden', 3500);
  }
  /** What the flight model knows of the air at wing and tail. */
  private wingAir(): WingAir {
    const { wing, tailplane, mass, data } = this.model;
    return {
      ...{ sets: [wing, tailplane], cg: mass.cg, half: data.wing.halfSpan },
      ...{ whirl: Math.max(0, ...wing.circulation), wind: this.world.flow.steady },
    };
  }

  /** The head is close to the panel, and the key to go back is taken. */
  get leaning(): boolean {
    return this.lean.target !== null;
  }

  /** Stops the flight, or goes on with it. */
  pause(on: boolean): void {
    if (this.over || this.replay || this.falling !== null || this.asleep) return;
    this.paused = on;
    if (on) this.radio.hush();
    this.publish();
  }

  /** Every landing since the start, the latest last. */
  get landings(): readonly Landed[] {
    return this.watch.landings;
  }

  /** How far before a runway an approach can begin, m: where hills stand there, the way is shorter. */
  private wayTo(strip: Strip): number {
    const free = (way: number) => {
      for (let past = -way; past < -500; past += 150) {
        const above = pathAbove(past, strip.length);
        const at = fromStrip(strip, { past, side: 0, above });
        // Close to the runway the way is low by itself.
        if (at.height - this.world.groundHeight(at) < Math.min(50, above * 0.6)) return false;
      }
      return true;
    };
    return [3400, 2600, 1900, 1300].find(free) ?? 1300;
  }

  /**
   * Flies the approach to a runway once more, at once: the ground around it is still here. The ghost
   * of the same approach comes along, or another one.
   */
  approach(strip: Strip, ghost?: Ghost | null): void {
    const { plan } = this.begin;
    const same = plan.from === strip.airport && plan.runway === strip.name && plan.final !== null;
    const final = same ? plan.final! : this.wayTo(strip);
    this.begin.ghost = ghost ?? (same ? this.begin.ghost : null);
    this.begin.start = approachTo(strip, final);
    this.begin.plan = { from: strip.airport, runway: strip.name, to: null, final };
    this.begin.cold = false;
    this.begin.lesson = this.begin.challenge = null;
    this.again();
  }

  /** What this flight began with, for a link to it. */
  get beganWith(): { plan: FlightPlan; utc: number; cold: boolean } {
    const { plan, cold } = this.begin;
    return { plan, cold, utc: this.beganUtc };
  }
  private beganUtc = 0;
  get weather(): Readonly<Weather> {
    return this.view.weather;
  }

  /** Second of the recorder at which this flight began, also when that is no longer remembered. */
  private get zero(): number {
    return this.recorder.happened.findLast((e) => e.kind === 'start')?.timeS ?? 0;
  }

  /** This flight as the run of a ghost, from its start until now. */
  get path(): GhostPoint[] {
    const { zero, recorder } = this;
    const from = zero + SETTLED;
    return pathOf(recorder, { zero, from, to: recorder.now }, AIRCRAFT.controls.flapsMax);
  }

  /** The last part of a landing as the run of a ghost, and how far before the runway it begins. */
  landingPath(l: Landed): { final: number; path: GhostPoint[] } | null {
    const { strip, landing } = l;
    if (!strip) return null;
    const { zero, recorder } = this;
    const { plan } = this.begin;
    const same = plan.from === strip.airport && plan.runway === strip.name && plan.final !== null;
    const final = same ? plan.final! : this.wayTo(strip);
    const touch = zero + landing.t;
    const oldest = Math.max(zero + SETTLED, recorder.oldest);
    let from = touch;
    while (from > oldest) {
      const row = recorder.at(from);
      if (!row || onStrip(strip, recorder.place(row)).past <= -final) break;
      from = Math.max(oldest, from - 0.25);
    }
    // Until the aircraft has slowed down, but not a second takeoff.
    const to = Math.min(recorder.now, touch + 20);
    const path = pathOf(recorder, { zero: from, from, to }, AIRCRAFT.controls.flapsMax);
    return { final, path };
  }

  /** Follows the lesson: what it sees, and what a new step brings with it. */
  private teach(dt: number): void {
    const { run, watch } = this.school;
    if (!run) return;
    const { model, systems, wish } = this;
    const { step } = run;
    // A new round begins somewhere else.
    const moved = run.fresh && step.place && this.begin.lesson!.strip;
    if (moved) this.putInAir(approachTo(moved, step.place!.final, step.place!.side));
    const target = run.target ?? run.places.targets[run.n];
    const at = target && this.view.locate(target.at);
    const seen = !!at && Math.abs(at.x - 0.5) < 0.2 && Math.abs(at.y - 0.5) < 0.32;
    const now = watch.measure({ ...this.watched(this.begin.lesson!.strip), seen });
    run.update(now, model.position, this.recorder.now, dt, (among) => {
      const { touched } = this.watch;
      return touched && faultOf(touched.landed, CARDINAL_LANDING, among);
    });
    if (moved) this.history.step(this.recorder.now, () => this.aside, true);
    if (run.phase === 'fly') wish.throttle = powerOf(step, now, wish.throttle, dt);
    if (run.phase === 'passed') {
      if (this.prepared !== Infinity) {
        this.prepared = Infinity;
        this.log.passed(run.data.id);
        this.on.passed(run.data.id);
        this.publish();
      }
      return;
    }
    if (run.n === this.prepared) return;
    this.prepared = run.n;
    const { view, fail } = run.step;
    if (view && this.inside !== (view === 'inside')) this.act('view');
    if (fail) systems.failures.set(fail as FailureName, true);
    this.publish();
  }

  /** The player has read a message of the lesson. */
  goOn(): void {
    this.school.run?.goOn();
    this.publish();
  }
  /** This step of the lesson once more, or from where it has to begin. */
  stepAgain(): void {
    const { run } = this.school;
    if (!run) return;
    // What was learned from the last try is not forgotten on the way back.
    const { fix, phase } = run;
    this.back(0, run.backTo);
    run.fix = fix;
    // The words before a round were read already.
    if (phase === 'missed') run.goOn();
    this.prepared = -1;
  }
  /** The flight goes on without a lesson. */
  leaveLesson(): void {
    this.school.run = null;
    this.publish();
  }

  /** Somebody has to answer first: the flight stands still. */
  private get waiting(): boolean {
    const { run, task } = this.school;
    return !!run?.waits || !!task?.waits;
  }

  /** Follows the challenge: what it sees, its weather, and its end. */
  private judge(dt: number): void {
    const { task, watch } = this.school;
    const c = this.begin.challenge;
    if (!task || !c || task.phase === 'over') return;
    const leader = this.ghostNow(1);
    const now = {
      ...watch.measure(this.watched(c.ready.strip)),
      ...(leader && { leaderFt: leader.meters / 0.3048 }),
    };
    task.update(now, this.model.position, dt);
    if (task.phase === 'ready') return;
    const order: readonly HelpLevel[] = HELP_LEVELS;
    const level = levelFor(this.assist.help);
    if (order.indexOf(level) < order.indexOf(this.easiest)) this.easiest = level;
    const { turns } = task.data;
    if (turns && !this.turned && task.time >= turns.after) {
      this.turned = true;
      this.setWeather(turnedWeather(task.data)!);
      this.tell(turns.say, 6000);
    }
    if (this.over) task.lose(this.over);
    if ((task.phase as string) === 'over') this.closeTask();
  }

  /** The pilot is ready: the clock runs. */
  goTask(): void {
    const { task } = this.school;
    const c = this.begin.challenge;
    if (!task || !c || task.phase !== 'ready') return;
    task.go();
    this.easiest = levelFor(this.assist.help);
    // From now on the try of the day is used up.
    if (c.counts) this.log.challenge({ ...this.taskLine, points: null });
    this.publish();
  }
  private get taskLine() {
    const c = this.begin.challenge!;
    const { key, counts } = c;
    const line = { id: c.ready.task.id, level: this.easiest, points: null as number | null };
    return { ...line, ...(key && { key }), ...(counts && { counts }) };
  }
  private closeTask(): void {
    const { task } = this.school;
    const result = task?.result;
    if (!result) return;
    // Whoever went back in time has practiced.
    const valid = this.rewinds === 0;
    const run = result.lost ? null : Ghost.of(this.path);
    this.on.finished({ ...result, valid, level: this.easiest, run, line: this.taskLine });
    this.publish();
  }
  /** Writes the result into the logbook, with the way when it is a new best. */
  keepTask(line: NonNullable<Flight['challenge']>): void {
    this.log.challenge(line);
  }
  /** Who flies along from the next start on. */
  setGhost(ghost: Ghost | null | undefined): void {
    if (ghost !== undefined) this.begin.ghost = ghost;
  }
  leaveTask(): void {
    this.school.task = null;
    this.publish();
  }

  /** What the rules of lessons and challenges look at. */
  private watched(strip: Strip | null): Watched {
    const { model, systems, avionics, instruments, wish, pointer } = this;
    return {
      ...{ model, systems, avionics, instruments, gauge: this.gauge(), seen: false },
      ...{ landings: this.watch.landings, power: wish.throttle, brake: wish.brake },
      sinceTouch: this.watch.touched?.since ?? null,
      ...{ propeller: this.assist.controls.propeller, cowl: this.assist.controls.cowlFlaps },
      ...{ strip, inside: this.inside, leaning: this.leaning },
      look: pointer.look.x + (this.pads.state?.look.x ?? 0),
    };
  }

  /** Rings and the sign of the lesson in the picture. */
  private showSign(): void {
    const { run: lesson, task } = this.school;
    const run = this.replay || this.over ? null : (lesson ?? task);
    const rings = run?.rings ?? [];
    this.view.showRings(rings);
    const target = run === task ? (rings[0] ? null : task?.places.sign) : lesson?.target;
    const at = run ? (target?.at ?? rings[0]?.at) : this.nextPlace;
    const place = at ? this.view.locate(at) : null;
    if (!at || !place) return this.on.sign(null);
    const p = this.now.at;
    const north = (at.lat - p.lat) * EARTH_A;
    const east = (at.lon - p.lon) * EARTH_A * Math.cos(p.lat);
    this.on.sign({ ...place, meters: Math.hypot(north, east) });
  }
  /** Where the sign over the next place of the plan stands. */
  private get nextPlace(): Geo | null {
    const next = this.replay || this.over ? null : (this.routeState?.next ?? null);
    const place = next === null ? null : this.avionics.gps.plan[next];
    if (!place) return null;
    const at = geoOf(place.at);
    return { ...at, height: this.world.groundHeight(at) + (place.kind === 'airport' ? 40 : 150) };
  }
  private get lessonView(): HudState['lesson'] {
    const { run } = this.school;
    if (!run) return null;
    const t = run.target;
    const ring = run.rings[0];
    const at = t?.at ?? ring?.at;
    const sign = at && { name: t?.name ?? 'Ring', lat: at.lat / DEG, lon: at.lon / DEG };
    return { ...run.view, sign: sign ?? null };
  }

  private get taskView(): HudState['task'] {
    const { task } = this.school;
    if (!task) return null;
    const ring = task.rings[0];
    const sign = ring ? { name: `Ring ${task.gate + 1}`, at: ring.at } : task.places.sign;
    const at = sign?.at;
    const place = at && { name: sign!.name, lat: at.lat / DEG, lon: at.lon / DEG };
    return { ...task.view, sign: place ?? null };
  }

  /** Where the ghost is now, and how clearly it is seen, 0 to 1. */
  private ghostNow(blend: number) {
    const { ghost } = this.begin;
    if (!ghost || this.fixed || this.asleep) return null;
    const r = this.replay;
    // Between two steps, like the aircraft itself.
    const t = (r ? r.at : this.recorder.now - (1 - blend) * STEP) - this.zero;
    const g = ghost.at(Math.max(0, t));
    if (!g) return null;
    const { at } = this.now;
    const north = (g.at.lat - at.lat) * EARTH_A;
    const east = (g.at.lon - at.lon) * EARTH_A * Math.cos(at.lat);
    const meters = Math.hypot(north, east, g.at.height - at.height);
    // Both begin at the same place: until they part, only the own aircraft is there.
    const apart = share((meters - 14) / 26);
    const left = share(1 - (t - ghost.end) / 4);
    const { heading, pitch, bank, flaps } = g;
    return {
      ...{ at: g.at, meters, show: apart * left },
      attitude: attitudeToQuat({ heading, pitch, bank }),
      flaps: flaps * AIRCRAFT.controls.flapsMax,
    };
  }

  /** Why the flight is over, in full. */
  get cause(): Cause | null {
    return this.why;
  }
  /** Seconds of the recorder at which this flight began. */
  get began(): number {
    const start = this.recorder.happened.findLast((e) => e.kind === 'start');
    return Math.max(this.recorder.oldest, start?.timeS ?? 0);
  }
  /** Seconds one can go back. */
  get past(): number {
    return this.recorder.now - this.began;
  }

  private get aside(): Aside {
    const { timeUtc, night, fuelAtStart, ownPressure, landingLight } = this;
    return { timeUtc, night, fuelAtStart, ownPressure, landingLight };
  }

  /** Goes back in time and flies on from there. Without `to` it is so many seconds before now. */
  back(seconds: number, to = this.recorder.now - seconds): void {
    if (this.fixed || this.asleep || this.falling !== null) return;
    const was = this.replay ? this.replay.to : this.recorder.now;
    this.leaveReplay();
    const found = this.history.restore(to);
    if (!found) return;
    Object.assign(this, found.more);
    this.recorder.cut(found.t);
    this.over = this.why = null;
    this.paused = false;
    this.owed = 0;
    this.rewinds++;
    this.ready = 1.6;
    this.prepared = -1;
    this.afterJump();
    this.aimAhead();
    this.tell(`Back ${Math.max(1, Math.round(was - found.t))} seconds`);
    this.publish();
  }

  /** The aircraft is somewhere else at once: nothing may glide there. */
  private afterJump(): void {
    const { model } = this;
    this.now = this.before = { at: { ...model.position }, attitude: model.attitude };
    this.cut = true;
    this.world.flow.reset();
    this.ears.reset(model);
    this.head.reset();
    this.cabin.reset(model);
    this.updateSun();
  }

  /** Shows the flight once more, from a second of the recorder on. */
  startReplay(from?: number): void {
    if (this.fixed || this.asleep || this.past < 2) return;
    this.lean.back();
    const { began } = this;
    const to = this.recorder.now;
    const words = { touchdown: 'Touchdown', mark: '', end: 'End', help: '', start: '' };
    this.replay ??= {
      ...{ from: began, to, at: began, playing: true, speed: 1, camera: 'director' as const },
      marks: this.recorder.happened
        .filter((e) => e.timeS >= began && (words[e.kind] || e.kind === 'mark'))
        .map((e) => ({ at: e.timeS, text: words[e.kind] || e.text })),
      now: new Memory([this.model, this.instruments]),
      ...{ aside: this.aside, over: this.over, inside: this.inside },
    };
    this.over = null;
    this.paused = false;
    this.play({ at: from ?? Math.max(began, to - 60), playing: true });
  }

  /** Changes a replay: place, speed, camera, or whether it runs. */
  play(change: Partial<Pick<ReplayState, 'at' | 'playing' | 'speed' | 'camera'>>): void {
    const r = this.replay;
    if (!r) return;
    // From the end it begins anew.
    if (change.playing && change.at === undefined && r.at >= r.to - 0.05) change.at = r.from;
    if (change.at !== undefined) change.at = Math.max(r.from, Math.min(r.to, change.at));
    Object.assign(r, change);
    if (change.at !== undefined) {
      this.showMoment(r.at);
      this.afterJump();
    }
    if (change.camera) this.cut = true;
    this.publish();
  }

  /** Back to how things stand; the flight stays paused. */
  leaveReplay(): void {
    const r = this.replay;
    if (!r) return;
    this.replay = null;
    r.now.restore();
    Object.assign(this, r.aside);
    this.over = r.over;
    this.inside = r.inside;
    this.shownBy = '';
    this.paused = r.over === null;
    this.afterJump();
    this.publish();
  }

  /** Puts a recorded moment into the aircraft. Everything that looks at it then sees that moment. */
  private showMoment(t: number): void {
    const row = this.recorder.at(t);
    const r = this.replay;
    if (!row || !r) return;
    const { model: m } = this;
    const [a, b] = [this.recorder.at(t - 0.07)!, this.recorder.at(t + 0.07)!];
    const dt = Math.max(0.03, b.timeS - a.timeS);
    Object.assign(m.position, this.recorder.place(row));
    m.attitude = attitudeToQuat({
      heading: row.headingDeg * DEG,
      pitch: row.pitchDeg * DEG,
      bank: row.bankDeg * DEG,
    });
    m.velocity.x = (b.eastM - a.eastM) / dt;
    m.velocity.y = row.climbMps;
    m.velocity.z = -(b.northM - a.northM) / dt;
    m.rates.x = row.rollRateDegS * DEG;
    m.rates.y = row.pitchRateDegS * DEG;
    m.rates.z = row.yawRateDegS * DEG;
    m.heightOverGround = row.aboveGroundM;
    m.airspeed = row.trueKt * KNOT;
    m.alpha = row.attackDeg * DEG;
    m.beta = row.slipDeg * DEG;
    m.loadFactor = row.load;
    m.wing.stallMargin = row.stallMarginDeg * DEG;
    m.aileronLeft = row.aileronDeg * DEG;
    m.aileronRight = -row.aileronDeg * DEG;
    m.elevator = row.elevatorDeg * DEG;
    m.rudder = row.rudderDeg * DEG;
    m.flaps = row.flapsDeg * DEG;
    Object.assign(m.controls, {
      ...{ pitch: row.handPitch, roll: row.handRoll, yaw: row.handYaw },
      ...{ throttle: row.throttle, propeller: row.propellerLever, trim: row.trim },
      flaps: m.flaps / AIRCRAFT.controls.flapsMax,
    });
    [row.noseLegM, row.leftLegM, row.rightLegM].forEach((bent, k) => {
      const w = m.wheels[k];
      if (!w) return;
      w.compression = bent;
      w.onGround = bent > 0.001 && row.wheelsDown > 0;
      w.load = bent * w.data.stiffness;
    });
    const spin = (row.rpm * Math.PI) / 30;
    if (m.propeller) {
      m.propeller.speed = spin;
      m.propeller.thrust = 3200 * row.throttle * Math.max(0, 1 - row.trueKt / 220);
      m.propeller.streamSpeed = 14 * row.throttle;
    }
    if (m.engine) {
      m.engine.intake = row.intakeInHg;
      m.engine.fuelKgS = row.rpm > 400 ? 0.004 + 0.007 * row.throttle : 0;
    }
    this.now = this.before = { at: { ...m.position }, attitude: m.attitude };
    this.timeUtc = r.aside.timeUtc - (r.to - t) * 1000;
  }

  /** The picture of a replay, or null when the usual cameras show it. */
  private replayShot(at: Geo, attitude: Quat) {
    const r = this.replay;
    if (!r) return null;
    const kind = directed(r.camera, r.at - r.from);
    if (kind === 'wing') return fromWing(at, attitude);
    if (kind !== 'flyby' && kind !== 'ground') return null;
    const path: Path = {
      at: (t) => this.recorder.place(this.recorder.at(t)!),
      ground: (g) => this.world.groundHeight(g),
      ...{ from: r.from, to: r.to },
      sun: sunDirection(this.timeUtc, at.lat, at.lon),
    };
    const stand = standFor(r.at, kind, path);
    if (this.standing !== stand.from) this.cut = true;
    this.standing = stand.from;
    return fromStand(stand, at, r.at, kind);
  }
  private standing = 0;
  private shownBy = '';

  private photo: {
    camera: PhotoCamera;
    /** What is as before when the photographer has gone. */
    was: { timeUtc: number; sky: Weather; inside: boolean; mouse: boolean; playing: boolean };
    look: { x: number; y: number };
  } | null = null;
  private snapping = false;

  /** Stops everything and gives the camera into the player's hands. */
  startPhoto(): void {
    if (this.photo || this.fixed || this.asleep || this.falling !== null) return;
    const { replay, inside, timeUtc } = this;
    const was = {
      ...{ timeUtc, inside, mouse: this.pointer.flying, playing: replay?.playing ?? false },
      sky: structuredClone(this.view.weather) as Weather,
    };
    if (replay) replay.playing = false;
    else if (!this.over) this.paused = true;
    // From the seat there is little to photograph: it begins behind the aircraft.
    this.inside = false;
    const { eye, look, angle } = this.shot(0, 1);
    this.pointer.setFlying(false);
    this.pointer.take();
    this.photo = {
      ...{ camera: new PhotoCamera({ eye, look }, angle), was },
      look: { ...this.pointer.look },
    };
    this.publish();
  }

  setPhoto(change: Partial<PhotoState>): void {
    if (!this.photo) return;
    Object.assign(this.photo.camera.state, change);
    this.publish();
  }

  /** Another hour or sky for the picture only. */
  photoLight(change: { utc?: number; sky?: Weather }): void {
    if (!this.photo) return;
    if (change.utc !== undefined) {
      this.timeUtc = change.utc;
      this.updateSun();
    }
    if (change.sky) this.view.setWeather(change.sky, true);
  }

  leavePhoto(): void {
    const { photo } = this;
    if (!photo) return;
    this.photo = null;
    const { was } = photo;
    this.view.setPhoto(null);
    this.inside = was.inside;
    this.timeUtc = was.timeUtc;
    this.updateSun();
    this.view.setWeather(was.sky, true);
    this.pointer.look.x = this.pointer.look.y = 0;
    this.pointer.setFlying(was.mouse);
    if (this.replay) this.replay.playing = was.playing;
    this.cut = true;
    this.publish();
  }

  private walk(dt: number): void {
    const { photo, pointer, keys, now } = this;
    if (!photo) return;
    const pad = this.pads.state;
    const k = keys.value;
    const { wheel } = pointer.take();
    const { x, y } = pointer.look;
    photo.camera.move(
      {
        ahead: k.power - (pad?.pitch ?? 0),
        right: k.yaw + (pad?.roll ?? 0),
        up: k.propeller + (pad?.power ?? 0),
        turn: photo.look.x - x + (k.roll - (pad?.look.x ?? 0) * 0.5) * dt,
        nod: y - photo.look.y + (-k.pitch + (pad?.look.y ?? 0)) * dt,
        ...{ wheel, fast: k.fast > 0 },
      },
      dt,
      now.at,
      (g) => this.world.groundHeight(g),
    );
    photo.look = { x, y };
  }

  /** `taps` are the points of the blur for each pixel; none while a picture is getting ready. */
  private photoShot(taps = 56) {
    const { photo } = this;
    if (!photo) return null;
    const { camera } = photo;
    this.view.setPhoto(taps ? camera.sharp(this.now.at, taps) : null, camera.state.push, true);
    return { ...this.shot(0, 1), ...camera.pose(), inside: false };
  }

  /** Draws the picture once more, large and with everything it has, and gives it as a file. */
  async takePicture(across: number, caption: string): Promise<Blob | null> {
    if (!this.photo || this.snapping) return null;
    this.snapping = true;
    const next = () => new Promise((r) => requestAnimationFrame(r));
    try {
      this.view.setQuality(LEVELS[0]!);
      this.view.photograph(across);
      // Finer ground still has to come, and clouds become smooth over some pictures.
      for (let k = 0; k < 40; k++) {
        this.view.draw(this.photoShot(0)!);
        await next();
        if (this.disposed || !this.photo) return null;
        if (k > 18 && this.view.terrain.settled) break;
      }
      // The sharp picture is kept beside the canvas, and a short blur costs little.
      this.view.draw(this.photoShot(6)!);
      await this.view.finishPhoto(260, next);
      return await picture(this.canvas, caption);
    } finally {
      this.snapping = false;
      if (!this.disposed) {
        this.view.photograph(null);
        this.view.setQuality(LEVELS[this.governor.level]!);
        this.last = performance.now();
      }
    }
  }

  /** Chooses between seat and outside for a replay. */
  private seatOf(r: ReplayState): void {
    const kind = directed(r.camera, r.at - r.from);
    if (kind === this.shownBy) return;
    this.shownBy = kind;
    this.inside = kind === 'cockpit';
    this.cut = true;
  }

  again(): void {
    if (!this.fixed) this.restart();
    this.publish();
  }

  setHelp(help: Help): void {
    this.assist.setHelp({ ...help }, this.model);
    this.handLevers();
    this.aimAhead();
    this.recorder.note('help', helpName(help));
  }

  get help(): Help {
    return this.assist.help;
  }
  get mouse(): boolean {
    return this.pointer.flying;
  }

  /** The mouse flies the aircraft, or it looks around. */
  /** Keys pull the yoke half way first. */
  setHalf(on: boolean): void {
    this.half = on;
    if (this.keys) this.keys.half = on;
  }
  private half = false;
  /** What flies now, so that words can name its buttons: keys, or the maker of the controller. */
  private flownBy: HudState['hands'] = 'keys';
  private watchHands(): void {
    const { state: s, id } = this.pads;
    const keys = this.keys.take();
    const used =
      s && (s.press || Math.max(...[s.pitch, s.roll, s.yaw, s.power].map(Math.abs)) > 0.3);
    if (used) this.flownBy = makerOf(id);
    else if (keys) this.flownBy = 'keys';
  }

  setMouse(on: boolean): void {
    this.pointer.setFlying(on);
    this.aimAhead();
  }

  setSound(s: SoundSettings): void {
    const { talk } = this.hearing;
    Object.assign(this.hearing, s);
    this.setVolume();
    // A refused microphone is asked for again only when the switch is used.
    if (s.talk !== talk) this.setTalk();
  }

  /** How much the head moves in the seat. */
  setHead(share: number): void {
    this.headMoves = share;
  }

  /** Runs the clock forward or back to another time. */
  get time(): number {
    return this.timeUtc;
  }
  setTime(utc: number): void {
    // Whole days pass at once, and the rest goes the short way.
    const days = Math.round((utc - this.timeUtc) / DAY) * DAY;
    this.timeUtc += days;
    this.timeOwed = utc - this.timeUtc;
    this.updateSun();
  }

  /** Seconds of the way down from the map, or null when the camera is behind the aircraft. */
  private falling: number | null = null;
  private asleep = false;

  /** Moves the camera on its way down from the map; the last call has `null`. */
  fall(seconds: number | null): void {
    if (this.asleep) this.last = performance.now();
    this.asleep = false;
    if (seconds === null && this.falling !== null && this.inside) this.cut = true;
    this.falling = seconds;
    if (seconds === null) this.setVolume();
  }

  /** Paint, cabin and parts of the own aircraft, inside and outside at once. What is missing is as it comes. */
  dress(look: {
    paint?: string | null;
    trim?: string | null;
    wear?: number | null;
    fittings?: Fittings;
    crew?: Partial<Person>[];
  }): void {
    const { aircraft, cockpit } = this.view;
    aircraft.repaint(CARDINAL_PAINT.find((p) => p.id === look.paint) ?? CARDINAL_PAINT[0]!);
    const trim = CARDINAL_TRIM.find((t) => t.id === look.trim) ?? CARDINAL_TRIM[0]!;
    cockpit.retrim(trim, look.wear ?? CARDINAL_WEAR);
    aircraft.retrim(trim);
    // The map on the shield is seen through the windshield.
    aircraft.refit({ ...chosenFittings(look.fittings), map: this.gps.name });
    // The seats stay empty where the files are missing.
    const { files } = this;
    if (files) {
      for (const k of [0, 1] as const) {
        const who = personOf(look.crew?.[k] ?? {}, CREW[k]);
        void aircraft.people.seat(k, who, files).catch(() => undefined);
      }
    }
  }

  private readonly listener = new Listener(
    (file) => this.earFile!(file),
    (text) => {
      if (!text) this.tell('Nothing was heard');
      else this.radio.type(text, true);
    },
  );
  /** Where the files of the recognizer are, once the shared files are known. */
  private earFile: ((file: string) => Promise<Response>) | null = null;
  /** The button on the screen is held, and whether any button was held a moment ago. */
  private talkHeld = false;
  private talked = false;

  /** Takes the microphone or gives it back. */
  private setTalk(): void {
    const wanted = this.hearing.talk && !!this.traffic && !!this.earFile && !this.disposed;
    const { state } = this.listener;
    if (wanted && (state === 'off' || state === 'failed')) {
      void this.listener.start().then(() => {
        if (this.listener.state === 'failed') this.tell(this.listener.fault, 5000);
      });
    } else if (!wanted && state !== 'off') this.listener.stop();
  }
  /** The button for talking on the screen. */
  holdTalk(on: boolean): void {
    this.talkHeld = on;
  }
  private stepTalk(): void {
    const { listener } = this;
    const still = this.paused || !!this.replay;
    const held = !still && (this.talkHeld || !!this.keys?.holds('KeyY'));
    if (held === this.talked) return;
    this.talked = held;
    if (!held) {
      const { names, more } = this.radio.likely;
      return listener.release(names, more);
    }
    if (!this.traffic) return;
    if (listener.state === 'off')
      this.tell('To talk, switch it on in the settings under Sound', 4000);
    else if (listener.state === 'loading') this.tell('Talking is still being loaded');
    else if (listener.state === 'failed') this.tell(listener.fault, 4000);
    listener.press();
  }

  private setVolume(): void {
    const quiet = this.asleep || this.falling !== null;
    const volume = this.hearing.on && !quiet ? this.hearing.volume : 0;
    this.sound?.setVolume(volume);
    this.radio.voice.setVolume(this.hearing.radio ? volume : 0);
  }

  /** Shows a line for a moment. */
  tell(text: string, ms = 2500): void {
    this.note = { text, until: performance.now() + ms };
  }

  /** The levers stay where they are when the pilot takes them over. */
  private handLevers(): void {
    this.wish.propeller = this.assist.controls.propeller;
    this.wish.cowlFlaps = Math.round(this.assist.controls.cowlFlaps);
  }

  /** Moves the yoke with the mouse; it stays where it is left, and a click puts it in the middle. */
  private moveYoke(moved: { x: number; y: number; clicks: number }): void {
    const travel = Math.max(1, this.canvas.clientHeight) * YOKE_TRAVEL;
    const { yoke } = this;
    yoke.x = moved.clicks ? 0 : limit(yoke.x + moved.x / travel, 1);
    yoke.y = moved.clicks ? 0 : limit(yoke.y + moved.y / travel, 1);
  }

  /** Puts the aim where the aircraft is going now, and the yoke in the middle. */
  private aimAhead(): void {
    this.yoke.x = this.yoke.y = 0;
    const { velocity: v, euler } = this.model;
    const speed = Math.hypot(v.x, v.y, v.z);
    this.aim.heading = euler.heading;
    this.aim.climb = speed > 5 ? Math.asin(limit(v.y / speed, 1)) : 0;
  }

  /** Moves the aim with the mouse, as far as the picture reaches. */
  private moveAim(x: number, y: number): void {
    const { heading, pitch, bank } = this.model.euler;
    const perPixel = this.angle / Math.max(1, this.canvas.clientHeight);
    // In the cockpit the picture leans with the aircraft, outside it hardly does.
    const lean = this.inside ? bank : bank * 0.12;
    const [c, s] = [Math.cos(lean), Math.sin(lean)];
    const right = (x * c - y * s) * perPixel;
    const up = (-y * c - x * s) * perPixel;
    const { aim } = this;
    const off = aim.heading + right / Math.max(0.3, Math.cos(aim.climb)) - heading;
    aim.heading = heading + limit(Math.atan2(Math.sin(off), Math.cos(off)), ASIDE);
    aim.climb = pitch + limit(aim.climb + up - pitch, ABOVE);
    aim.climb = limit(aim.climb, 35 * DEG);
  }

  private get fuelNow(): number {
    const { leftKg, rightKg } = this.systems.fuel;
    return leftKg + rightKg;
  }

  /** How this flight ends in the logbook. */
  private get ending(): 'crashed' | 'landed' | 'left' {
    if (this.over) return 'crashed';
    const { landings } = this.watch;
    const down = this.model?.wheels.some((w) => w.onGround);
    return down && landings.length && !landings.at(-1)!.landing.go ? 'landed' : 'left';
  }

  /** Into steady flight at a place, with the air as it is there. */
  private meetAir({ at, heading, flying }: Start): void {
    if (!flying) return;
    const { model, assist, wish } = this;
    const { flow } = this.world;
    // Against the wind the ground goes by more slowly, so the same way down needs less sinking.
    const wind = { x: 0, z: 0 };
    windAt(this.view.weather, at.height - this.world.groundHeight(at), wind);
    const along = (wind.x * Math.sin(heading) - wind.z * Math.cos(heading)) / flying.calibrated;
    const climb = flying.climb * Math.max(0.5, 1 + along);
    // Steady flight is found in still air, then the air begins to move and takes the aircraft along.
    flow.still = true;
    model.place(at, { heading, pitch: 0, bank: 0 }, flying.calibrated * 1.03, climb, 2300);
    wish.flaps = flying.flaps;
    wish.throttle = settleInAir(model, assist, { ...flying, climb });
    flow.still = false;
    flow.at(model.position, model.time, this.push);
    model.meetWind(flow.steady);
    assist.reset(model);
  }

  /** The flight goes on somewhere else, on its way down: another round of a lesson. */
  private putInAir(start: Start): void {
    Object.assign(this.wish, noWishes());
    this.world.flow.reset();
    this.meetAir(start);
    this.owed = 0;
    this.watch.lift();
    this.handLevers();
    this.afterJump();
    this.aimAhead();
  }

  /** Puts the aircraft back where the flight began, ready to go. */
  private restart(): void {
    this.log.close(this.ending);
    this.leaveReplay();
    this.history.clear();
    this.why = null;
    this.rewinds = this.ready = 0;
    const { model, assist, wish } = this;
    const { at, heading, flying } = this.begin.start;
    Object.assign(wish, noWishes());
    this.over = null;
    this.paused = false;
    this.owed = 0;
    this.startUp.stop(this.hands);
    this.lean.back();
    this.ownPressure = false;
    const dark = this.begin.cold && !flying;
    Object.assign(model.service, { fire: !dark, breath: 1, work: 1, flapPower: 1, ice: 0 });
    model.service.starter = 0;
    this.checklists.index = dark || !flying ? (dark ? 0 : 2) : 5;
    this.checklists.forget();
    this.cut = true;
    const { flow } = this.world;
    const w = this.view.weather;
    flow.ease = assist.help.calm ? GENTLE : 1;
    flow.reset();
    if (flying) this.meetAir(this.begin.start);
    else {
      const lowest = Math.max(...AIRCRAFT.wheels.map((w) => w.at.z)) - model.mass.cg.z;
      const height = this.world.groundHeight(at) + lowest - 0.08;
      model.place({ ...at, height }, { heading, pitch: 0, bank: 0 }, 0, 0, dark ? 0 : 700);
      model.flaps = 0;
      assist.controls.trim = 0;
      assist.reset(model);
      const standing = { ...noWishes(), brake: 1 };
      for (let t = 0; t < 4; t += STEP) {
        assist.update(model, standing, STEP);
        model.step(assist.controls, STEP);
      }
      assist.reset(model);
    }
    this.now = this.before = { at: { ...model.position }, attitude: model.attitude };
    // A dark aircraft keeps the setting of another day, unless the co-pilot has a look.
    const old = dark && !assist.help.engine;
    this.ownPressure = old;
    this.setPressure(old ? 101_325 : w.pressureHpa * 100);
    this.pointer.look.x = this.pointer.look.y = 0;
    this.systems.coPilot = assist.help.engine;
    this.systems.reset(model, dark);
    this.trouble.reset();
    this.avionics.reset(dark);
    this.gps.reset();
    this.tablet.reset();
    this.avionics.step(model, this.systems, 0);
    if (!old) this.tuneFirst(heading);
    this.loadRoute();
    this.instruments.update(model, this.systems, 0);
    this.ears.reset(model);
    this.head.reset();
    this.handLevers();
    if (!flying) wish.propeller = wish.cowlFlaps = 1;
    this.aimAhead();
    this.cabin.reset(model);
    this.watch.reset();
    this.openTraffic();
    this.traffic?.sweep(this.trafficTime, this.player);
    this.radio.reset();
    const { lesson } = this.begin;
    this.school.run = lesson && new LessonRun(lesson.lesson, lesson.places);
    const c = this.begin.challenge;
    if (c && this.school.task) {
      // The one try of the day has been used; from now on it is practice.
      c.counts = false;
      if (this.turned) this.view.setWeather(this.begin.weather, true);
    }
    this.turned = false;
    this.school.task = c && new ChallengeRun(c.ready.task, c.ready.places);
    if (c?.ready.task.fuelGal) {
      const each = (c.ready.task.fuelGal * GALLON) / 2;
      this.systems.fuel.fill(each, each);
      this.fuelAtStart = this.fuelNow;
    }
    if (c?.ready.task.fail) this.systems.failures.set(c.ready.task.fail as FailureName, true);
    this.school.watch = new LessonWatch();
    this.prepared = -1;
    this.night = 0;
    this.fuelAtStart = this.fuelNow;
    this.beganUtc = this.timeUtc;
    const { from, runway, to, final } = this.begin.plan;
    this.log.begin({
      ...{ aircraft: AIRCRAFT.id, from, runway, to, air: flying !== null },
      ...(final && !lesson && !this.begin.challenge && { final }),
      ...{ hour: this.timeUtc, sky: this.begin.sky, help: helpName(assist.help) },
    });
    this.recorder.note('start', `${this.begin.plan.from}, ${helpName(assist.help)}`);
    const { resume } = this.begin;
    this.begin.resume = null;
    if (resume) this.takeUp(resume);
  }

  /** Puts fuel, plan and logbook to where a flight was laid aside. */
  private takeUp({ fuel, places, next, line }: Situation): void {
    const { systems, avionics, watch } = this;
    systems.fuel.fill(...fuel);
    this.fuelAtStart = this.fuelNow + line.fuel;
    this.night = line.night;
    this.rewinds = line.rewinds ?? 0;
    const { seconds, aloft, meters, highest, fastest } = line;
    watch.sums = { seconds, aloft, meters, highest, fastest };
    const { gps } = avionics;
    gps.clear();
    for (const p of places) gps.add(p);
    const to = gps.plan[next];
    if (to) gps.direct(to);
    this.log.resume(line);
  }

  /** How things stand, to go on another time; null when there is nothing to go on with. */
  get situation(): Situation | null {
    const { model, begin, wish, avionics } = this;
    const line = this.log.present;
    const busy = this.fixed || this.over || this.replay || this.asleep || this.falling !== null;
    if (busy || !line || begin.lesson || begin.challenge || !model) return null;
    if (this.watch.sums.seconds < 20) return null;
    const { lat, lon, height } = model.position;
    const down = model.wheels.some((w) => w.onGround);
    const { leftKg, rightKg } = this.systems.fuel;
    return {
      ...{ lat: lat / DEG, lon: lon / DEG, height, heading: model.euler.heading / DEG },
      flying: down
        ? null
        : {
            // Whoever leaves in a stall or a dive goes on in steady flight.
            calibrated: Math.max(34, Math.min(75, model.calibrated)),
            climb: limit(model.velocity.y, 4),
            flaps: wish.flaps,
          },
      ...{ utc: this.timeUtc, fuel: [leftKg, rightKg], running: this.systems.running },
      ...{ inside: this.inside, places: [...avionics.gps.plan], next: avionics.gps.index, line },
    };
  }

  private fly(dt: number): void {
    const { model, assist, wish, keys, pointer, aim } = this;
    this.world.flow.ease = assist.help.calm ? GENTLE : 1;
    const k = keys.value;
    const free = this.pads.state;
    // While the hand is out, its buttons do not fly.
    const pad = free && this.padHand ? { ...free, brake: 0, trim: 0 } : free;
    const own = this.devices.state;
    const both = (a: number, b = 0, c = 0) => limit(a + b + c, 1);
    wish.pitch = both(k.pitch, pad?.pitch, own.pitch);
    wish.roll = both(k.roll, pad?.roll, own.roll);
    wish.yaw = both(k.yaw, pad?.yaw, own.yaw);
    wish.brake = both(k.brake, pad?.brake, own.brake);
    wish.toes = own.toes;
    wish.trim = both(k.trim, pad?.trim, own.trim);
    wish.propeller = own.propeller ?? share(wish.propeller + k.propeller * 0.3 * dt);
    // A key let go brings the wings level, a stick let go leaves the bank as it is.
    if (Math.abs(k.roll) > 0.03) wish.byKey = true;
    else if (Math.abs(pad?.roll ?? 0) + Math.abs(own.roll) > 0.03) wish.byKey = false;
    this.watchPilot();
    const moved = pointer.take();
    const power = both(k.power, pad?.power) * 0.45 * dt + moved.wheel * NOTCH;
    // A lever sets the power where it stands; keys, triggers and wheel shift it.
    wish.throttle = own.throttle ?? share(wish.throttle + power);
    if (this.systems.panel.parkingBrake) {
      wish.brake = 1;
      if (wish.throttle > 0.5 && this.systems.running && !this.startUp.busy) {
        this.tell('The parking brake is set');
      }
    }
    wish.aim = null;
    if (this.avionics.autopilot.on) {
      // The mouse steers again when the autopilot lets go.
    } else if (pointer.flying && !assist.help.hold) {
      this.moveYoke(moved);
      wish.pitch = both(wish.pitch, this.yoke.y);
      wish.roll = both(wish.roll, this.yoke.x);
      wish.byKey = false;
    } else if (pointer.flying) {
      const hands = Math.abs(wish.pitch) + Math.abs(wish.roll) > 0.03;
      // Keys and sticks go first; the aim then starts again from where they left the aircraft.
      if (hands) this.aimAhead();
      else this.moveAim(moved.x, moved.y);
      wish.aim = aim;
    }
    this.owed += dt;
    while (this.owed >= STEP && !this.over) {
      this.owed -= STEP;
      this.before = this.now;
      const { altitudeFt } = this.instruments.readings;
      wish.servo = this.avionics.steer(model, this.systems, altitudeFt, STEP);
      assist.update(model, wish, STEP);
      model.step(assist.controls, STEP);
      this.recorder.step(model, wish, STEP);
      this.watch.step(model, wish.throttle, STEP);
      this.moveHead();
      this.now = { at: { ...model.position }, attitude: model.attitude };
      const wet = model.heightOverGround < 3 && this.world.surface(model.position) === 'water';
      if (wet && (model.struck || model.wheels.some((w) => w.onGround))) {
        this.over = 'You came down in the water.';
      } else if (model.struck) this.over = `The ${model.struck} hit the ground.`;
    }
    this.runSystems(dt);
    if (!this.over) this.history.step(this.recorder.now, () => this.aside);
    if (this.over) {
      this.owed = 0;
      this.watch.stop();
      this.log.write('crashed');
      this.why = this.findCause();
      this.recorder.note('end', this.why.what);
    }
  }

  private findCause(): Cause {
    const end = this.recorder.now;
    const rows: Row[] = [];
    for (let t = Math.max(this.began, end - 60); t <= end; t += 0.1) {
      const row = this.recorder.at(t);
      if (row) rows.push(row);
    }
    const water = this.over?.includes('water') ?? false;
    return causeOf(rows, { struck: this.model.struck, water });
  }

  private runSystems(dt: number): void {
    const { systems, view, hands, startUp, model } = this;
    const { panel, engine } = systems;
    systems.coPilot = this.assist.help.engine;
    panel.landingLight = this.landingLight ?? (view.isDark && systems.running);
    hands.update(dt);
    const strokes = systems.wants - 0.8 - systems.primed;
    const known = { running: systems.running, strokes, oilPsi: engine.oilPsi, dark: view.isDark };
    if (startUp.step(hands, known, dt)) {
      // The one who starts the engine sets the gyro and the altimeter as well.
      systems.gyros.align();
      this.ownPressure = false;
      systems.mine.clear();
      this.tell(
        panel.parkingBrake ? 'Engine running. Release the parking brake to go.' : 'Engine running',
      );
    }
    systems.step(model, dt);
    this.avionics.step(model, systems, dt);
    const [news] = [...systems.news.splice(0), ...this.avionics.autopilot.news.splice(0)];
    if (news) this.tell(news);
    const rolls = model.wheels.some((w) => w.onGround) && model.airspeed > 6;
    const words = this.trouble.update({ satellites: this.avionics.gps.satellites, rolls }, dt);
    if (words) this.tell(words, 8000);
    // The aim begins where the autopilot has left the aircraft.
    if (this.piloted && !this.avionics.autopilot.on) this.aimAhead();
    this.piloted = this.avionics.autopilot.on;
  }

  /** The autopilot was on a moment ago. */
  private piloted = false;
  /** The list of stations is open. */
  private listing = false;
  /** The list of failures is open. */
  private breaking = false;

  private sensed() {
    const { altitudeFt } = this.instruments.readings;
    return this.avionics.sensed(this.model, this.systems, altitudeFt);
  }

  /** A firm hand on the yoke switches the autopilot off. */
  private watchPilot(): void {
    const { autopilot } = this.avionics;
    const { wish } = this;
    if (!autopilot.on || Math.max(Math.abs(wish.pitch), Math.abs(wish.roll)) < 0.35) return;
    autopilot.off();
    this.tell('Autopilot off: your aircraft');
  }

  /** One key for the usual: go on in this direction at this height. */
  private switchPilot(): void {
    const { autopilot } = this.avionics;
    if (this.fixed || this.over) return;
    if (autopilot.on) {
      autopilot.off();
      return this.tell('Autopilot off');
    }
    if (this.model.wheels.some((w) => w.onGround))
      return this.tell('The autopilot works in the air');
    if (this.systems.electrical.at('autopilot') < 0.5) {
      return this.tell('The autopilot has no current');
    }
    const now = this.sensed();
    autopilot.engage(now);
    autopilot.mark = Math.round(now.heading / DEG) * DEG;
    autopilot.press('heading', now);
    autopilot.press('altitude', now);
    this.tell('Autopilot holds heading and height. Power is yours.');
  }

  /** Radios as one finds them ready: the landing system ahead, or the closest station. */
  private tuneFirst(heading: number): void {
    const { avionics, model } = this;
    const declination = this.systems.gyros.field.declination;
    avionics.autopilot.mark = Math.round((heading - declination) / DEG) * DEG;
    const ils = this.fixed ? null : avionics.ahead(model.position, heading);
    if (ils) avionics.setUp(ils, declination);
    const near = this.around(avionics.stations.vors);
    if (!ils && near[0]) this.tuneVor(near[0].of, 0);
    const second = near[ils ? 0 : 1];
    if (second) this.tuneVor(second.of, 1);
    avionics.step(model, this.systems, 0);
  }

  /** Puts the plan into the GPS. Lessons and challenges leave that to the pilot. */
  private loadRoute(): void {
    const { begin, avionics } = this;
    if (this.fixed || begin.lesson || begin.challenge) return;
    for (const p of placesOn(begin.plan)) avionics.gps.add(p);
    // On an approach the landing system goes on to lead.
    if (avionics.gps.plan.length && !begin.plan.final) avionics.source = 'gps';
  }

  private get routeState(): RouteState | null {
    const { plan, index, leg, from } = this.avionics.gps;
    if (!plan.length) return null;
    const flat = ({ name, at }: Place) => ({ name, lat: at[0]!, lon: at[1]! });
    const over = !!leg?.passed && index === plan.length - 1 && plan[index]!.kind !== 'airport';
    return {
      from: from && { lat: from.lat / DEG, lon: from.lon / DEG },
      places: plan.map(flat),
      next: over ? null : index,
    };
  }

  private tuneVor(vor: Vor, k: 0 | 1): void {
    const { nav, indicators } = this.avionics;
    nav[k].tune(vor.khz);
    // Straight to it from here, as the station counts directions.
    const { bearing } = wayTo(geoOf(vor.at), this.model.position);
    indicators[k].course = Math.round((bearing + Math.PI) / DEG - vor.variation) * DEG;
  }

  /** Stations with their distance over ground, the closest first. */
  private around<T extends Vor | Ils>(list: T[]): { of: T; over: number }[] {
    const p = this.model.position;
    return list
      .map((of) => ({ of, over: wayTo(geoOf(of.at), p).over }))
      .toSorted((a, b) => a.over - b.over);
  }

  showStations(on: boolean): void {
    this.listing = on && !this.fixed;
    // Both lists stand at the same place.
    if (on) this.breaking = false;
  }

  showFailures(on: boolean): void {
    this.breaking = on && !this.fixed;
    if (on) this.listing = false;
  }

  /** Breaks or repairs one thing. */
  fail(name: FailureName, on: boolean): void {
    if (this.over) return;
    if (on) this.systems.failures.set(name, true);
    else this.systems.mend(this.model, name);
  }

  /** How often something breaks by chance. */
  failBy(rate: FailureRate): void {
    this.trouble.choose(rate);
  }

  /** Shows on the list what has come by chance. */
  showChance(): void {
    this.trouble.shown = true;
  }

  repair(): void {
    if (this.over) return;
    this.systems.mend(this.model);
    this.tell('Everything is repaired');
  }

  /** Tunes NAV 1 to a line of the list and sets its course. */
  tune(key: string): void {
    const { avionics, systems } = this;
    const { vors, ils } = avionics.stations;
    const landing = ils.find((i) => `${i.airport} ${i.runway}` === key);
    if (landing) avionics.setUp(landing, systems.gyros.field.declination);
    const vor = vors.find((v) => v.id === key);
    if (vor) this.tuneVor(vor, 0);
    avionics.step(this.model, systems, 0);
  }

  private stationLines(): StationLine[] {
    const { avionics, systems, model } = this;
    const { declination } = systems.gyros.field;
    const now = avionics.nav[0].frequency;
    const round = (a: number) => (Math.round(a / DEG) + 720) % 360 || 360;
    const mhz = (khz: number) => (khz / 1000).toFixed(2);
    const course = avionics.indicators[0].course;
    const landing = this.around(avionics.stations.ils)
      .slice(0, 7)
      .map(({ of, over }) => {
        const wanted = of.course * DEG - declination;
        return {
          key: `${of.airport} ${of.runway}`,
          name: `${of.airport} runway ${of.runway}${of.glide ? '' : ', no glideslope'}`,
          mhz: mhz(of.khz),
          nm: over / NM,
          course: round(wanted),
          landing: true,
          // Two runways may share a frequency.
          tuned: of.khz === now && Math.cos(course - wanted) > 0.9,
        };
      });
    const beacons = this.around(avionics.stations.vors)
      .slice(0, 6)
      .map(({ of, over }) => ({
        key: of.id,
        name: `${of.id} ${of.name}`,
        mhz: mhz(of.khz),
        nm: over / NM,
        course: round(wayTo(geoOf(of.at), model.position).bearing + Math.PI - declination),
        landing: false,
        tuned: of.khz === now,
      }));
    return [...landing, ...beacons];
  }

  /** What the autopilot does, in the words of its panel. */
  private get pilotWords(): string | null {
    const { on, roll, nose, armed, glideArmed } = this.avionics.autopilot;
    if (!on) return null;
    const rolls = {
      turn: 'level',
      heading: 'heading',
      nav: 'course',
      approach: 'approach',
      back: 'back course',
    };
    const noses = { pitch: 'nose', altitude: 'height', glide: 'glideslope' };
    const waits = armed ? `, ${rolls[armed]} next` : glideArmed ? ', glideslope next' : '';
    return `${rolls[roll]}, ${noses[nose]}${waits}`;
  }

  /** The seat pushes the pilot with everything but weight. */
  private moveHead(): void {
    const { model, push } = this;
    const { sums, mass } = model;
    push.x = sums.fx / mass.kg;
    push.y = sums.fy / mass.kg;
    push.z = sums.fz / mass.kg;
    this.head.step(
      push,
      Math.min(1, model.buffet + 0.16 * this.systems.rough),
      this.headMoves,
      STEP,
    );
  }

  private shiftTime(minutes: number): void {
    this.timeOwed += minutes * 60_000;
  }

  /** The clock runs with the flight. A jump is run through quickly, so that the light never leaps. */
  private runClock(dt: number, still: boolean): void {
    const rate = this.switches.rate ?? (this.fixed ? 0 : 1);
    let move = still ? 0 : dt * 1000 * rate;
    if (this.timeOwed) {
      const left = this.timeOwed * Math.exp(-dt * 1.8);
      const next = Math.abs(left) < 1000 ? 0 : left;
      move += this.timeOwed - next;
      this.timeOwed = next;
    }
    if (!move) return;
    this.timeUtc += move;
    this.updateSun();
  }

  private updateSun(): void {
    const { lat, lon } = this.now.at;
    const t = this.timeUtc;
    const [sun, moon] = [sunDirection(t, lat, lon), moonDirection(t, lat, lon)];
    this.view.setHeavens(
      {
        sun: bent(sun),
        moon: bent(moon),
        moonShare: moonShare(sun, moon),
        stars: starsToLocal(t, lat, lon),
      },
      t / 3_600_000 + lon / DEG / 15,
    );
  }

  /** Height of the picture as an angle, rad. */
  private get angle(): number {
    const { clientWidth, clientHeight } = this.canvas;
    const zoom = this.inside ? this.zoom.inside : this.zoom.outside;
    return pictureAngle(this.inside, clientWidth / Math.max(1, clientHeight) || 1.6, zoom);
  }

  /** Brings things closer or takes them back; each view keeps its own setting. */
  private moveZoom(dt: number): void {
    const view = this.inside ? 'inside' : 'outside';
    const least = this.inside ? 0.85 : 0.6;
    const next = this.zoom[view] * Math.exp(this.keys.value.zoom * dt * 1.1);
    this.zoom[view] = Math.max(least, Math.min(4, next));
  }

  private shot(dt: number, blend: number, falling = this.falling) {
    const [a, b] = [this.before, this.now];
    const mix = (x: number, y: number) => x + (y - x) * blend;
    const at = {
      lat: mix(a.at.lat, b.at.lat),
      lon: mix(a.at.lon, b.at.lon),
      height: mix(a.at.height, b.at.height),
    };
    const attitude = mixQuat(a.attitude, b.attitude, blend);
    const own = this.pointer?.look ?? { x: 0, y: 0 };
    const pad = (!this.padHand && this.pads?.state?.look) || { x: 0, y: 0 };
    const hat = this.devices?.state.look ?? { x: 0, y: 0 };
    const turned = { x: own.x + pad.x + hat.x, y: limit(own.y + pad.y + hat.y, 1.3) };
    const { cg } = this.model.mass;
    const { eye } = AIRCRAFT;
    const chair = { x: eye.x - cg.x, y: eye.y - cg.y, z: eye.z - cg.z };
    // One can look at the panel while the flight stands still.
    this.lean.step(this.inside ? this.elapsed : 1);
    const { seat, look } = this.lean.apply(chair, turned);
    const { panel, electrical } = this.systems;
    this.view.aircraft.pose.lamps.landing =
      electrical.at('landing') * (panel.landingLight ? 1 : panel.taxiLight ? 0.45 : 0);
    this.view.aircraft.pose.lamps.map = this.avionics.gpsOn ? 1 : 0;
    this.view.aircraft.pose.lamps.taxi = panel.taxiLight ? electrical.at('landing') : 0;
    const { cut } = this;
    const inside = this.inside && falling === null;
    const other = falling === null && !this.photo ? this.replayShot(at, attitude) : null;
    const pose = inside
      ? cockpitCamera(at, attitude, seat, look, this.head)
      : this.chase.pose(
          at,
          quatToAttitude(attitude),
          turned,
          (g) => this.world.groundHeight(g),
          cut ? null : dt,
          this.shaking > 0 && !this.fixed ? this.shaken(dt) : null,
        );
    this.cut = false;
    const shot = {
      ...pose,
      aircraft: { at, attitude, over: at.height - this.world.groundHeight(at) },
      inside,
      angle: this.angle,
      dt,
      cut,
      ghost: this.ghostNow(blend),
      traffic: this.others(),
    };
    if (other) return { ...shot, ...other, cut: shot.cut || this.cut };
    if (falling === null) return shot;
    const { heading } = quatToAttitude(attitude);
    const behind = pictureAngle(false, 1.6, this.zoom.outside);
    return { ...shot, ...fallPose(falling, at, heading, pose, behind) };
  }

  private kinds: ParkedKind[] = [];
  private readonly radio = new RadioRoom({
    time: () => this.trafficTime,
    player: () => this.player,
    live: () => this.traffic?.live ?? null,
    movers: () => this.movers,
    mark: MARK,
    wind: () => {
      const { windE, windS } = this.view.weather;
      return windFrom(windE, windS);
    },
    north: () => this.systems.gyros.field.declination / DEG,
    inches: () => this.view.weather.pressureHpa * 0.02953,
    cover: () => this.view.weather.cover,
    hour: () => this.timeUtc / 3_600_000,
    ground: (g) => this.view.terrain.ground.at(g.lon, latToV(g.lat)),
    goal: () => this.begin.plan.to,
    com: () => this.avionics.com[0],
    tune: (khz) => (this.avionics.com[0] = khz),
    powered: () => this.systems.electrical.at('radio1') > 0.4,
    squawk: (code) => {
      const t = this.avionics.transponder;
      [...code].forEach((d, k) => (t.code[k] = Number(d)));
      t.mode = 'altitude';
    },
    auto: () => this.assist.help.engine,
    duck: (on) => this.sound?.duck(on),
  });
  private movers: readonly Mover[] = [];

  private padBefore = { up: false, down: false, press: false };
  /** With the list open the pad chooses and the bottom button speaks; brake and trim have to wait. */
  private padOnRadio(): void {
    const s = this.pads.state;
    if (!s) return;
    const now = { up: s.trim < -0.5, down: s.trim > 0.5, press: s.press };
    const before = this.padBefore;
    this.padBefore = now;
    if (!this.radio.isOpen || this.paused || this.replay) return;
    if (now.up && !before.up) this.radio.move(-1);
    if (now.down && !before.down) this.radio.move(1);
    if (now.press && !before.press) this.radio.say();
    s.trim = s.brake = 0;
    s.press = false;
  }

  /** Shows or hides what can be said now. */
  openRadio(open?: boolean): void {
    if (!this.traffic) return this.tell('No radio in lessons and challenges');
    this.radio.toggle(open);
  }
  /** Says the call with this number. */
  sayRadio(k: number): void {
    this.radio.say(k);
  }
  /** Says something in free words. */
  typeRadio(text: string): boolean {
    return this.radio.type(text);
  }
  /** Other aircraft fly in free flight; lessons and challenges have the sky for themselves. */
  private openTraffic(): void {
    const { lesson, challenge } = this.begin;
    const wanted = !lesson && !challenge && !this.switches.off.has('traffic');
    if (!wanted) {
      this.traffic?.dispose();
      this.traffic = null;
      for (const ident of this.emptied) this.view.airfields.leave(ident, new Set());
      this.emptied.clear();
    } else if (!this.traffic) {
      const zone = Math.round(this.now.at.lon / DEG / 15);
      const day = (((this.timeUtc / 1000 + zone * 3600) % 86400) + 86400) % 86400;
      const { ground } = this.view.terrain;
      const height = (g: Geo) => ground.at(g.lon, latToV(g.lat));
      this.traffic = new TrafficDesk(this.kinds, AIRLINES, day - this.trafficTime, height);
      this.setTalk();
      this.lookAround();
    }
  }
  /** Airports that aircraft have left. */
  private readonly emptied = new Set<string>();
  private lookAround(): void {
    const { windE, windS } = this.view.weather;
    this.traffic?.look(this.trafficTime, this.now.at, windFrom(windE, windS));
  }
  /** The own aircraft as the others see it. */
  private get player(): Player {
    const { at, attitude } = this.now;
    const { velocity } = this.model.snapshot();
    const down = this.model.wheels.some((w) => w.onGround);
    const up = down ? 0 : Math.max(0, at.height - this.world.groundHeight(at) - 1);
    const speed = Math.hypot(velocity.x, velocity.z);
    return { at, heading: quatToAttitude(attitude).heading, up, speed };
  }

  /** Clock of the other aircraft: that of the flight, also when one looks back. */
  private get trafficTime(): number {
    if (this.bench) return Math.max(0, (this.last - this.bench.start) / 1000);
    return this.replay ? this.replay.at : this.model.snapshot().time;
  }

  /** The other aircraft as the picture needs them. */
  private others(): NonNullable<Shot['traffic']> {
    const { traffic } = this;
    if (!traffic) return [];
    const time = this.trafficTime;
    this.lookAround();
    if (!this.replay && !this.fixed) traffic.step(time, this.player);
    for (const [ident, gone] of traffic.gone(time)) {
      this.emptied.add(ident);
      this.view.airfields.leave(ident, gone);
    }
    this.view.airfields.receive(time, traffic.guests(time), traffic.pushes(time));
    this.movers = traffic.at(time);
    this.stepTalk();
    if (this.replay || this.fixed) this.radio.hush();
    else this.radio.step();
    return this.movers.map((m) => ({
      ...{ kind: m.kind, paint: this.paintOf(m), at: m.at, heading: m.heading, pitch: m.pitch },
      ...{ bank: m.bank, gear: m.gear, up: m.up, luck: (m.id * 0.618) % 1 },
      // The beacon of an airliner turns before anybody moves it.
      running: m.running || (m.doing === 'push' && m.carrier >= 0),
      beam: LANDING_LIGHTS.has(m.doing) ? 2 : m.doing === 'push' ? 0 : 1,
    }));
  }
  private paintOf(m: Mover): number {
    if (m.carrier < 0) return (m.id * 7) % 14;
    return m.carrier + (AIRLINES[m.carrier]!.cargo ? 100 : 0);
  }

  private shaken(dt: number): Quat {
    const { feel } = this.model.snapshot();
    const { rough } = this.world.flow.bent;
    const air = this.model.wheels.some((w) => w.onGround) ? 0 : rough;
    return this.shake.step(air, feel.buffet, feel.bump, this.shaking, dt);
  }

  private airports!: AirportStore;
  private closeAirports: (() => void) | null = null;
  private traffic: TrafficDesk | null = null;

  private readonly tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    this.watchRefresh(now);
    // Whole refreshes only: every frame then stays on the screen for the same time.
    if (++this.ticks % this.divider !== 0) return;
    const dt = Math.min(0.25, (now - this.last) / 1000);
    const real = now - this.last;
    this.elapsed = dt;
    this.last = now;
    if (this.snapping) return;
    if (this.asleep) {
      // Until then the ground for the way down arrives.
      this.view.prepare(this.shot(0, 1, FALL.seconds * 0.42));
      return;
    }
    const begin = performance.now();
    const high = this.falling !== null && this.falling < FALL_FLIES;
    let blend = 1;
    if (this.bench) {
      if (this.bench.start < 0) this.bench.start = now + 1500;
      const t = Math.max(0, (now - this.bench.start) / 1000);
      this.now = this.before = moment(this.bench.scene.at(Math.min(t, this.switches.seconds)));
    } else {
      this.keys.update(dt);
      if (!this.photo) this.moveZoom(dt);
      this.pads.update(dt);
      this.padOnRadio();
      this.watchHands();
      if (this.padHand) this.movePadHand(dt);
      this.devices.update(dt);
      const r = this.replay;
      if (r) {
        this.seatOf(r);
        if (r.playing) {
          r.at = Math.min(r.to, r.at + dt * r.speed);
          if (r.at >= r.to) r.playing = false;
          this.showMoment(r.at);
        }
      } else if (this.ready > 0) this.ready -= dt;
      else if (!this.paused && !this.fixed && !this.over && !high && !this.photo) {
        this.teach(dt);
        if (!this.waiting) this.fly(dt);
        this.judge(dt);
      }
      blend = r ? 1 : this.owed / STEP;
    }
    const { replay } = this;
    const still = replay
      ? !replay.playing
      : this.paused || this.over !== null || high || this.ready > 0 || this.waiting;
    if (!this.bench && !replay) this.runClock(dt, still);
    if (replay) this.updateSun();
    // Slow motion slows everything: propeller, water, clouds.
    const flow = still ? 0 : dt * (replay?.speed ?? 1);
    this.world.beforeTiles(this.now.at);
    const { panel, electrical } = this.systems;
    const shines = (on: boolean, c: Circuit) => (on ? electrical.at(c) : 0);
    this.keeper.update(this.model, this.view.aircraft.pose, flow, {
      position: shines(panel.navLights, 'navLights'),
      beacon: shines(panel.beacon, 'beacon'),
      strobe: shines(panel.strobes, 'strobes'),
      panel: this.view.isDark ? panel.panelLights * electrical.at('instruments') : 0,
    });
    this.pointAt(now);
    this.showInstruments(dt, still);
    if (this.photo) this.walk(dt);
    const shot = this.photoShot() ?? this.shot(flow, blend);
    if (this.view.wingAir) this.view.wingAir = this.wingAir();
    this.view.draw(shot);
    this.listen(shot, dt, still);
    this.world.afterTiles(this.now.at, dt);
    this.showAim();
    this.on.gauge(this.gauge());
    const { ghost } = shot;
    const place = ghost && ghost.show > 0.1 ? this.view.locate(ghost.at) : null;
    this.on.ghost(place && { ...place, meters: ghost!.meters });
    this.showSign();
    const main = performance.now() - begin;
    this.mainMs += (main - this.mainMs) * 0.1;
    this.frames.push(real);
    if (this.frames.length > 120) this.frames.shift();
    if (this.bench) this.benchFrame(now, real, main);
    if (now - this.hudAt > 125) {
      this.hudAt = now;
      void this.airports.around(this.now.at);
      this.followWeather(now);
      // With the engine running, the lists about starting it are behind.
      const { index } = this.checklists;
      if (index < 2 && this.systems.running && !this.startUp.busy) this.checklists.go(2);
      if (this.view.isDark && !still && !this.model.wheels.some((w) => w.onGround))
        this.night += 0.13;
      if (this.checking) {
        this.check = this.checklists.update(this.checkState(), !this.assist.help.engine, 0.13);
      }
      this.publish();
    }
  };

  /** Tells the sound what happens and where the listener is. */
  private listen({ eye, look }: CameraPose, dt: number, still: boolean): void {
    if (!this.sound) {
      this.view.thunder.length = 0;
      return;
    }
    const outside = !this.inside && {
      eye,
      over: eye.height - this.world.groundHeight(eye),
      right: rotate(look, { x: 1, y: 0, z: 0 }),
    };
    const crashed = this.over !== null;
    const cues = this.ears.update(this.model, dt, outside || null, !still, crashed);
    cues.rain = this.view.shared.uWeather.value.z;
    cues.misfire = this.systems.rough;
    const [thunder] = this.view.thunder.splice(0);
    cues.thunder = thunder?.strength ?? 0;
    if (thunder) {
      cues.flash = thunder.way;
      const right = rotate(look, { x: 1, y: 0, z: 0 });
      cues.side = (thunder.x * right.x + thunder.z * right.z) / thunder.way;
    }
    this.cabin.update(this.model, cues, still ? 0 : dt);
    this.sound.knock(this.cabin.knocks.splice(0));
    const { notes } = this.cabin;
    if (notes) this.sound.play(notes);
    this.cabin.notes = null;
    this.sound.cue(cues);
  }

  /** Hands the readings and the controls to the cockpit. */
  private showInstruments(dt: number, still: boolean): void {
    const outside = this.view.weather.pressureHpa * 100;
    if (!this.ownPressure && Math.abs(outside - this.instruments.settingPa) > 5) {
      this.setPressure(outside);
    }
    if (!still) this.instruments.update(this.model, this.systems, dt);
    const { controls } = this.model;
    const { panel, electrical, ice } = this.systems;
    this.view.cockpit.frost.value = ice.frost;
    const lamps = electrical.breakers.instruments ? 1 : 0;
    this.view.cockpit.dim(panel.panelLights * lamps, panel.radioLights * lamps, electrical.power);
    const pose = this.view.cockpit.pose;
    Object.assign(pose, this.instruments.readings);
    pose.yoke.roll = limit(controls.roll, 1);
    pose.yoke.pitch = limit(controls.pitch, 1);
    pose.throttle = controls.throttle;
    pose.propeller = controls.propeller;
    pose.cowlFlaps = controls.cowlFlaps;
    pose.flapSwitch = controls.flaps;
    pose.flaps = this.model.flaps / this.model.data.controls.flapsMax;
    pose.trim = controls.trim;
    this.showRadios(pose);
    this.showGps(dt);
    this.showTablet(dt);
    this.moveParts(pose.controls);
    // One zone for every 15 degrees.
    const zone = Math.round(this.now.at.lon / DEG / 15);
    const day = this.timeUtc / 3_600_000 + zone;
    pose.hour = ((day % 24) + 24) % 24;
  }

  /** The moving map: a few times a second is enough for it. */
  private showGps(dt: number): void {
    const { screen, mapAge, now, avionics } = this;
    if (!screen || !this.inside) return;
    if (this.fixed) {
      const { heading } = quatToAttitude(now.attitude);
      avionics.gps.step(now.at, { x: Math.sin(heading) * 45, y: 0, z: -Math.cos(heading) * 45 });
    }
    mapAge.drawn += dt;
    mapAge.looked += dt;
    // Finer ground keeps arriving.
    if (mapAge.looked > 12) {
      mapAge.looked = 0;
      screen.map.again();
    }
    if (avionics.gpsOn) screen.map.look(now.at, GpsScreen.reach(this.gps.range));
    if (mapAge.drawn < 0.25) return;
    mapAge.drawn = 0;
    screen.draw(this.gps.view());
  }

  /** The tablet: often while somebody reads it, now and then while it is only seen. */
  private showTablet(dt: number): void {
    const { tabletScreen: screen, tabletAge: age } = this;
    if (!screen || (!this.inside && !this.tabletOut)) return;
    age.drawn += dt;
    age.looked += dt;
    if (age.looked > 15) {
      age.looked = 0;
      screen.map.again();
    }
    const { at, meters } = TabletScreen.reach(this.tablet.map);
    screen.map.look(at, meters);
    const read = this.tabletOut || this.lean.target === 'tablet';
    // The one in the background is never drawn in the same picture as the GPS.
    if (age.drawn < (read ? 0.2 : 1) || (!read && this.mapAge.drawn === 0)) return;
    age.drawn = 0;
    screen.draw(this.tablet.view());
    if (this.tabletOut) this.on.tablet(screen.canvas);
  }

  /** Brings the tablet close in the cockpit; outside it lies over the picture. */
  private lookAtTablet(): void {
    if (this.fixed) return;
    this.tabletAge.drawn = 9;
    if (!this.inside) return this.showTabletOutside(!this.tabletOut);
    if (this.lean.target === 'tablet') return this.lean.back();
    const { at, size, turn, steep } = this.view.cockpit.tabletFace;
    this.lookAt('tablet', at, size * 1.02, steep, turn);
  }
  /** Opens and closes the tablet over the picture. */
  showTabletOutside(on: boolean): void {
    if (on === this.tabletOut) return;
    this.tabletOut = on;
    this.tabletAge.drawn = 9;
    if (!on) this.on.tablet(null);
    this.publish();
  }
  /** A finger on the tablet over the picture, shares from its upper left corner. */
  touchTablet(x: number, y: number): void {
    this.tablet.touch(x, y);
    this.tabletAge.drawn = 9;
  }
  pushTablet(x: number, y: number): void {
    this.tablet.push(x, y);
    this.tabletAge.drawn = 9;
  }
  zoomTablet(by: number): void {
    this.tablet.step(by);
    this.tabletAge.drawn = 9;
  }

  /** Needles, digits and lamps of the radios. */
  private showRadios(pose: CockpitPose): void {
    const { avionics, systems } = this;
    const { cockpit } = this.view;
    const { nav, com, indicators, autopilot: pilot, transponder, distance } = avionics;
    pose.courses = [...indicators];
    pose.mark = pilot.mark;
    pose.bearing = avionics.pointer;
    const mhz = (khz: number) => (Math.floor(khz / 10) / 100).toFixed(2);
    const { failures } = systems;
    const { breakers } = systems.electrical;
    for (const k of [0, 1] as const) {
      const lit = breakers[`radio${k ? 2 : 1}`] && !failures.has(`radio${k ? 2 : 1}Short`);
      const texts = lit ? [mhz(com[k]), mhz(nav[k].frequency)] : ['', ''];
      cockpit.showRadio(`navcom${k + 1}`, { texts });
    }
    const far = distance && distance.nm < 199;
    const none = avionics.dme === 'off' || !breakers.radio3 ? '' : '---';
    cockpit.showRadio('dme', {
      texts: far ? [distance.nm.toFixed(1), String(Math.round(distance.kt / 5) * 5)] : [none, none],
    });
    cockpit.showRadio('transponder', { digits: transponder.code.join('') });
    const waits = pilot.armed;
    const roll = (key: typeof pilot.roll) => (pilot.roll === key ? 2 : waits === key ? 1 : 0);
    cockpit.showRadio('autopilot', {
      lights: pilot.on
        ? {
            AP: 2,
            HDG: roll('heading'),
            NAV: roll('nav'),
            APR: roll('approach'),
            REV: roll('back'),
            ALT: pilot.nose === 'altitude' ? 2 : 0,
            GS: pilot.nose === 'glide' ? 2 : pilot.glideArmed ? 1 : 0,
          }
        : {},
    });
    cockpit.answers = avionics.answers ? systems.electrical.power * 0.7 : 0;
  }

  /** Hands the places of all switches and knobs to the cockpit. */
  private moveParts(controls: CockpitPose['controls']): void {
    for (const part of MOVED) controls[part] = this.hands.controls[part].read();
    const { panel, electrical } = this.systems;
    // Left, both, right: forward is the middle.
    controls.fuelSelector = { left: -1, both: 0, right: 1 }[panel.selector];
    const { cockpit } = this.view;
    cockpit.highVoltage = electrical.warns(panel) * 0.9;
  }

  /** The mouse in the cockpit: it takes controls, turns them and brings instruments closer. */
  private readonly grip: Grip = {
    press: (x, y, back) => {
      const found = this.reachable ? this.view.pick(x, y) : null;
      if (found?.kind === 'screen' && found.unit === 'tablet' && this.lean.target === 'tablet') {
        this.pushing = true;
        this.touching = { x: found.x, y: found.y };
        return true;
      }
      if (found?.kind !== 'control' || !this.view.cockpit.has(found.part)) return false;
      this.take(found.part, back);
      return true;
    },
    drag: (x, y) => {
      const tall = Math.max(1, this.canvas.clientHeight);
      // The tablet fills this share of the picture's height while one leans toward it.
      if (this.pushing) this.pushTablet(((x / tall) * 1.75 * 7) / 10, (y / tall) * 1.75);
      if (this.held) this.answer(this.hands.drag(this.held, x / tall, -y / tall));
    },
    release: (still) => {
      if (this.pushing && still) this.touchTablet(this.touching.x, this.touching.y);
      this.pushing = false;
      this.letGo(still);
    },
    tap: (x, y) => this.tapped(x, y),
    wheel: (x, y, notches) => {
      const found = this.reachable ? this.view.pick(x, y) : null;
      if (found?.kind === 'screen' && found.unit === 'tablet') {
        this.zoomTablet(-Math.sign(notches));
        return true;
      }
      if (found?.kind === 'screen') {
        this.gps.step(-Math.sign(notches));
        this.mapAge.drawn = 9;
        return true;
      }
      if (found?.kind !== 'control' || !this.view.cockpit.has(found.part)) return false;
      this.startUp.stop(this.hands);
      this.answer(this.hands.roll(found.part, notches));
      return true;
    },
  };

  private touching = { x: 0, y: 0 };

  private get reachable(): boolean {
    return this.inside && !this.over && !this.bench && !this.replay;
  }

  private answer(word: string | null): void {
    if (word) this.tell(word);
  }

  private take(part: ControlPart, back: boolean): void {
    const { hands } = this;
    this.startUp.stop(hands);
    this.held = part;
    this.heldBack = back;
    const { kind, read } = hands.controls[part];
    // A lever may be pulled: whether it was a click shows when it is let go.
    if (kind === 'slide' || kind === 'dial') return;
    // The key goes on to the starter only while it is held there.
    if (part === 'ignition' && !back && read() >= 3) hands.controls.ignition.write(4);
    else if (part === 'fuelSelector') this.nextTank(back);
    else this.answer(hands.click(part, back));
  }

  /** The selector goes around: left, both, right and back again. */
  private nextTank(back: boolean): void {
    const c = this.hands.controls.fuelSelector;
    c.write((c.read() + (back ? 2 : 1)) % 3);
  }

  private letGo(still: boolean): void {
    const { hands, held, heldBack } = this;
    if (held === 'ignition' && hands.controls.ignition.read() > 3.5) {
      hands.controls.ignition.write(3);
    } else if (held && still) {
      const { kind } = hands.controls[held];
      if (kind === 'slide' || kind === 'dial') this.answer(hands.click(held, heldBack));
    }
    this.held = null;
  }

  private tapped(x: number, y: number): void {
    const found = this.reachable ? this.view.pick(x, y) : null;
    if (found?.kind === 'screen' && found.unit === 'tablet') {
      // Its touches are answered in `grip`.
      if (this.lean.target !== 'tablet') this.lookAtTablet();
    } else if (found?.kind === 'screen') {
      if (this.lean.target !== 'gps') return this.lookAtGps();
      this.gps.touch(found.x, found.y);
      this.mapAge.drawn = 9;
    } else if (found?.kind === 'yoke') this.hideYokes(!this.view.cockpit.yokesHidden);
    else if (found?.kind === 'gauge' && found.name !== this.lean.target) {
      this.lookAt(found.name, found.at, found.size);
    } else this.lean.back();
  }

  private hideYokes(hidden: boolean): void {
    this.view.cockpit.yokesHidden = hidden;
    this.tell(hidden ? 'Yokes hidden. Key 4 brings them back.' : 'Yokes back');
  }

  /** `at` in the axes of the shape: right, up, back. */
  private lookAt(
    name: string,
    at: { x: number; y: number; z: number },
    size: number,
    // What lies on the floor is looked at from above.
    steep = at.y < -0.55 ? 1.5 : 0.16,
    turn = 0,
  ): void {
    const { eye } = AIRCRAFT;
    const from = { x: -at.z - eye.x, y: at.x - eye.y, z: -at.y - eye.z };
    this.pointer.look.x = this.pointer.look.y = 0;
    this.lean.toward(name, from, size, pictureAngle(true, this.wide, 1), SEAT_VIEW, steep, turn);
  }

  /** Brings the moving map close, or goes back into the seat. */
  private lookAtGps(): void {
    if (this.fixed || !this.inside)
      return this.tell('This works in the cockpit. C changes the view.');
    if (this.lean.target === 'gps') return this.lean.back();
    const { cockpit } = this.view;
    if (!cockpit.hasScreen) return this.tell('This cabin has no GPS');
    if (cockpit.yokesHidden && this.gps.name === 'yoke') this.hideYokes(false);
    cockpit.update();
    const place = cockpit.screenPlace();
    // Each one is tilted by a different angle.
    if (place)
      this.lookAt('gps', place.at, place.size * 1.1, this.gps.name === 'yoke' ? 0.447 : 0.203);
  }

  private get wide(): number {
    const { clientWidth, clientHeight } = this.canvas;
    return clientWidth / Math.max(1, clientHeight) || 1.6;
  }

  /** Lights up the control that a line of the checklist speaks of, and looks at it. */
  show(part: ControlPart): void {
    if (this.fixed || !this.view.cockpit.has(part)) return;
    if (!this.inside) this.act('view');
    this.pointed = { part, until: performance.now() + 5000 };
    const at = this.view.cockpit.middle(part);
    if (at) this.lookAt(`control ${part}`, at, 0.05);
  }

  /** Opens and closes the checklist; `step` goes to the next one or back. */
  showChecklist(on: boolean, step = 0): void {
    if (this.fixed) return;
    this.checking = on;
    if (step) this.checklists.turn(step);
    if (!on) this.check = null;
  }

  /** To the lists for trouble, or back to the normal ones. */
  switchChecklist(emergency: boolean): void {
    this.checklists.switch(emergency);
  }

  private startEngine(): void {
    const { startUp, systems } = this;
    if (this.fixed || this.over) return;
    if (startUp.busy) {
      startUp.stop(this.hands);
      this.tell('Stopped. The rest is yours.');
    } else if (systems.running) this.tell('The engine is running');
    else {
      startUp.begin();
      this.checklists.go(1);
      this.tell('Starting the engine. Press 3 again to stop.');
    }
  }

  /** What the mouse points at, and which controls are lit up. */
  private pointAt(now: number): void {
    const { cockpit } = this.view;
    const { glow } = cockpit;
    glow.clear();
    if (!this.reachable) {
      this.under = null;
      this.giveHint(null);
      return;
    }
    const at = this.padHand ?? this.pointer.at;
    // The answer of a moment ago is good enough for most pictures.
    if (this.ticks % 3 === 0) this.under = at && !this.held ? this.view.pick(at.x, at.y) : null;
    const beat = 0.5 + 0.5 * Math.sin(now / 260);
    if (this.showing) for (const part of CONTROL_PARTS) glow.set(part, 0.45 + 0.35 * beat);
    if (this.pointed && now > this.pointed.until) this.pointed = null;
    if (this.pointed) glow.set(this.pointed.part, 0.55 + 0.45 * beat);
    if (this.startUp.part) glow.set(this.startUp.part, 0.9);
    const point = this.school.run?.view.phase === 'passed' ? null : this.school.run?.step.point;
    if (point) glow.set(point as ControlPart, 0.45 + 0.45 * beat);
    const { under } = this;
    const part = this.held ?? (under?.kind === 'control' ? under.part : null);
    const real = part !== null && cockpit.has(part);
    if (part && real) glow.set(part, 0.9);
    this.canvas.style.cursor = this.pointer.flying
      ? this.canvas.style.cursor
      : part && real
        ? 'pointer'
        : under?.kind === 'screen'
          ? this.lean.target === under.unit
            ? 'pointer'
            : 'zoom-in'
          : under?.kind === 'gauge'
            ? this.lean.target === under.name
              ? 'zoom-out'
              : 'zoom-in'
            : '';
    if (part && real && at) this.giveHint({ ...at, ...this.hands.says(part) });
    else if (under?.kind === 'yoke' && at) {
      this.giveHint({ ...at, name: 'Yoke', state: 'click hides it' });
    } else if (under?.kind === 'screen' && at && this.lean.target !== under.unit) {
      const name = under.unit === 'gps' ? 'GPS' : 'Tablet';
      this.giveHint({ ...at, name, state: 'click looks closer, wheel zooms' });
    } else this.giveHint(null);
  }

  private giveHint(hint: Hint | null): void {
    const text = JSON.stringify(hint);
    if (text === this.hinted) return;
    this.hinted = text;
    this.on.hint(hint);
  }

  private checkState(): CheckState {
    const { systems, instruments, assist, model, wish } = this;
    const { readings: read } = instruments;
    const off = read.heading - read.compass;
    return {
      panel: systems.panel,
      read,
      levers: {
        throttle: wish.throttle,
        propeller: assist.controls.propeller,
        cowlFlaps: assist.controls.cowlFlaps,
        flaps: wish.flaps,
        trim: assist.controls.trim,
      },
      running: systems.running,
      primed: systems.primed >= systems.wants - 0.8,
      onGround: model.wheels.some((w) => w.onGround),
      brake: wish.brake > 0.5,
      settingOff: (instruments.settingPa - this.view.weather.pressureHpa * 100) / 3386.39,
      headingOff: Math.atan2(Math.sin(off), Math.cos(off)) / DEG,
      autopilot: this.avionics.autopilot.on,
      warning: systems.electrical.warns(systems.panel) > 0.2,
    };
  }

  /** The controller's hand: the right stick moves it, the bottom button takes, the pad turns. */
  private movePadHand(dt: number): void {
    const { padHand: hand, grip } = this;
    const pad = this.pads.state;
    if (!hand || !pad || !this.inside) {
      this.padHand = null;
      return;
    }
    const [x, y] = [-pad.look.x * 0.4 * dt, -pad.look.y * 1.3 * dt];
    if (pad.press && !this.padDown) {
      if (!grip.press(hand.x, hand.y, false)) grip.tap(hand.x, hand.y);
    } else if (!pad.press && this.padDown) grip.release(false);
    this.padDown = pad.press;
    if (this.held) {
      grip.drag(x * this.canvas.clientWidth, y * this.canvas.clientHeight);
    } else {
      hand.x = share(hand.x + x);
      hand.y = share(hand.y + y);
    }
    // Held, the pad turns on and on.
    this.padNotch = pad.trim ? this.padNotch + dt : 0.18;
    if (this.padNotch > 0.18) {
      this.padNotch = 0;
      if (pad.trim) grip.wheel(hand.x, hand.y, -Math.sign(pad.trim));
    }
  }

  private showAim(): void {
    if (this.padHand) return this.on.aim(this.padHand, false);
    if (!this.pointer.flying || this.over) return this.on.aim(null, false);
    if (!this.assist.help.hold) {
      const { x, y } = this.yoke;
      const { clientWidth, clientHeight } = this.canvas;
      const across = (YOKE_TRAVEL * clientHeight) / Math.max(1, clientWidth);
      this.on.aim({ x: 0.5 + x * across, y: 0.5 + y * YOKE_TRAVEL }, true);
      return;
    }
    const { heading, climb } = this.aim;
    const level = Math.cos(climb);
    this.on.aim(
      this.view.project({
        x: Math.sin(heading) * level,
        y: Math.sin(climb),
        z: -Math.cos(heading) * level,
      }),
      false,
    );
  }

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
    if (name !== 'frame' || this.switches.quality !== null || this.bench || this.photo) return;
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

  private gauge(): Gauge {
    const { model } = this;
    const { attitude, at } = this.now;
    if (this.inside && this.systems.failures.count) {
      // The numbers in the cockpit know no more than the instruments.
      const r = this.instruments.readings;
      return {
        speedKt: r.airspeedKt,
        altitudeFt: r.altitudeFt,
        headingDeg: (r.heading / DEG + 720) % 360,
        climbFpm: r.climbFpm,
      };
    }
    // Pilots count directions from magnetic north, runways too.
    const north = this.systems.gyros.field.declination / DEG;
    return {
      speedKt: indicated(model.data, model.calibrated) * 1.94384,
      altitudeFt: at.height * 3.28084,
      headingDeg: (quatToAttitude(attitude).heading / DEG - north + 720) % 360,
      climbFpm: model.velocity.y * 196.85,
    };
  }

  private publish(): void {
    const { model } = this;
    const mean = this.frames.reduce((a, b) => a + b, 0) / Math.max(1, this.frames.length);
    const { stats } = this.view;
    const wind = this.fixed ? { x: 0, z: 0 } : this.world.flow.steady;
    if (this.fixed) {
      const { at } = this.now;
      windAt(this.view.weather, at.height - this.world.groundHeight(at), wind);
    }
    const { from, speed } = windFrom(wind.x, wind.z);
    const north = this.systems.gyros.field.declination / DEG;
    const { at } = this.now;
    this.on.hud({
      windFrom: from - north,
      windKt: speed / KNOT,
      airFpm: this.view.air && !this.fixed ? this.world.flow.bent.up * 196.85 : null,
      wing: this.view.wingAir && {
        angleDeg: model.alpha / DEG,
        leftDeg: model.wing.stallMargin / DEG,
        load: model.loadFactor,
      },
      ...this.gauge(),
      power: this.wish.throttle,
      rpm: ((model.propeller?.speed ?? 0) * 30) / Math.PI,
      flapsDeg: model.flaps / DEG,
      brake: this.wish.brake > 0.1,
      parked: this.systems.panel.parkingBrake,
      inside: this.inside,
      // With the horn, but not in the last moments of a landing, where the horn belongs.
      stall: model.airspeed > 15 && model.wing.stallMargin < WARN && model.heightOverGround > 15,
      tooFast: model.calibrated > 0.97 * model.data.neverExceed,
      help: helpName(this.assist.help),
      own: { trim: !this.assist.help.hold, engine: !this.assist.help.engine },
      trim: this.assist.controls.trim,
      propeller: this.assist.controls.propeller,
      cowlFlaps: this.assist.controls.cowlFlaps > 0.5,
      latDeg: at.lat / DEG,
      lonDeg: at.lon / DEG,
      northDeg: north,
      dark: this.view.isDark,
      paused: this.paused,
      over: this.over,
      replay: this.replay && {
        ...{ from: this.replay.from, to: this.replay.to, at: this.replay.at },
        ...{ playing: this.replay.playing, speed: this.replay.speed },
        ...{ camera: this.replay.camera, marks: this.replay.marks },
      },
      lesson: this.lessonView,
      task: this.taskView,
      route: this.routeState,
      hands: this.flownBy,
      photo: this.photo && {
        ...this.photo.camera.state,
        meters: this.photo.camera.way(at),
      },
      note: this.note && performance.now() < this.note.until ? this.note.text : null,
      radio: this.traffic && !this.fixed ? this.radio.view : null,
      talk: this.listener.state,
      check: this.check,
      pilot: this.pilotWords,
      stations: this.listing ? this.stationLines() : null,
      failures: this.breaking ? this.trouble.view() : null,
      click: this.pointer.flying && !this.pointer.steering,
      fps: 1000 / mean,
      gpuMs: this.smoothed.get('frame') ?? 0,
      mainMs: this.mainMs,
      level: this.governor.level,
      parts: [...this.smoothed].filter(([k]) => k !== 'frame'),
      line: `${stats.width}x${stats.height}, ${stats.draws} draws, ${(stats.triangles / 1e6).toFixed(2)} M triangles, ${stats.tiles} tiles, ${Math.round(stats.memoryMB)} MB`,
    });
  }

  dispose(): void {
    this.stopTelling();
    if (!this.disposed) this.log.close(this.ending);
    window.removeEventListener('pagehide', this.leave);
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.watcher.disconnect();
    this.keys?.dispose();
    this.pointer?.dispose();
    // It may still be on its way when a flight cannot start.
    void this.sounding?.then((sound) => sound?.dispose());
    this.screen?.dispose();
    this.tabletScreen?.dispose();
    this.view?.dispose();
    this.closeAirports?.();
    this.radio.hush();
    this.radio.voice.dispose();
    this.listener.stop();
    this.traffic?.dispose();
  }
}

const moment = (p: Pose): Moment => ({ at: p.at, attitude: attitudeToQuat(p.attitude) });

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
