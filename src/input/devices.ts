/*
 * Joysticks, yokes, throttles and pedals. Every maker orders axes and buttons differently, so
 * nothing is assumed: the player moves a control, and what moved is remembered with its range.
 */

/** The part of a browser gamepad that is read. */
export interface DeviceReading {
  id: string;
  mapping: string;
  connected: boolean;
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
}

export const AXIS_TASKS = {
  /** Pull, right and right pedal are positive. */
  pitch: 'centered',
  roll: 'centered',
  yaw: 'centered',
  throttle: 'lever',
  propeller: 'lever',
  brakeLeft: 'lever',
  brakeRight: 'lever',
} as const;
export type AxisTask = keyof typeof AXIS_TASKS;

export const ACTION_TASKS = [
  'view',
  'pause',
  'restart',
  'mark',
  'flapsDown',
  'flapsUp',
  'cowlFlaps',
  'lookAhead',
] as const;
export type DeviceAction = (typeof ACTION_TASKS)[number];
export const HOLD_TASKS = [
  'brake',
  'trimUp',
  'trimDown',
  'lookLeft',
  'lookRight',
  'lookUp',
  'lookDown',
] as const;
export type HoldTask = (typeof HOLD_TASKS)[number];
export type ButtonTask = DeviceAction | HoldTask;

export interface AxisBinding {
  device: string;
  axis: number;
  low: number;
  middle: number;
  high: number;
  reverse: boolean;
  /** Share of the way that counts as let go, 0 to 0.3. */
  rest: number;
  /** 0 answers evenly, 1 is finest near the middle. */
  curve: number;
}

/** A button, or one way of a hat switch: up, right, down, left. */
export type ButtonBinding =
  { device: string; button: number } | { device: string; hat: number; way: 0 | 1 | 2 | 3 };

export interface ControlMap {
  version: 1;
  axes: Partial<Record<AxisTask, AxisBinding>>;
  buttons: Partial<Record<ButtonTask, ButtonBinding>>;
}

export const emptyMap = (): ControlMap => ({ version: 1, axes: {}, buttons: {} });

const between = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Everything that is not a standard controller, by name. Twins get a number. */
export function devicesIn(list: readonly (DeviceReading | null)[]): Map<string, DeviceReading> {
  const out = new Map<string, DeviceReading>();
  for (const d of list) {
    if (!d || !d.connected || d.mapping === 'standard') continue;
    let name = d.id;
    for (let n = 2; out.has(name); n++) name = `${d.id} #${n}`;
    out.set(name, d);
  }
  return out;
}

/** The name without the numbers that browsers add. */
export const plainName = (id: string): string =>
  id
    .replace(/\s*\((?=[^)]*vendor)[^)]*\)/i, '')
    .replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '')
    .trim() || 'Unnamed device';

/**
 * A hat switch often hides in an axis: eight steps from -1 (up) clockwise to 1, and a value beyond 1
 * when it is let go. Returns the step, or null.
 */
export function hatStep(value: number): number | null {
  if (!(Math.abs(value) <= 1.05)) return null;
  const step = Math.round((value + 1) * 3.5);
  return Math.abs((value + 1) * 3.5 - step) < 0.06 ? step : null;
}

const hatPoints = (value: number, way: number): boolean => {
  const step = hatStep(value);
  if (step === null) return false;
  const off = Math.abs(step - way * 2);
  return Math.min(off, 8 - off) <= 1;
};

/** A stick, yoke or rudder: -1 to 1. */
export function centeredValue(raw: number, b: AxisBinding): number {
  const side = raw >= b.middle ? b.high - b.middle : b.middle - b.low;
  if (!(side > 0.01)) return 0;
  const part = (raw - b.middle) / side;
  // Full travel is reached a little early: springs and pots rarely repeat their last bit.
  const far = between((Math.abs(part) - b.rest) / (0.98 - b.rest), 0, 1);
  const bent = far * (1 - b.curve + b.curve * far * far);
  return bent === 0 ? 0 : bent * Math.sign(part) * (b.reverse ? -1 : 1);
}

/** A throttle, lever or toe brake: 0 to 1. */
export function leverValue(raw: number, b: AxisBinding): number {
  const part = between((raw - b.low) / Math.max(0.01, b.high - b.low), 0, 1);
  return between(((b.reverse ? 1 - part : part) - 0.02) / 0.96, 0, 1);
}

/**
 * Browsers report 0 for an axis until it moves for the first time. A toe brake that rests at -1
 * would look half pressed, so such an axis counts as asleep until it has shown another value.
 */
class Awake {
  private readonly seen = new Set<string>();
  is(device: string, axis: number, raw: number): boolean {
    const key = `${device}|${axis}`;
    if (raw !== 0) this.seen.add(key);
    return this.seen.has(key);
  }
}

interface Track {
  device: string;
  axis: number;
  first: number;
  low: number;
  high: number;
  last: number;
  /** Direction of the first clear movement. */
  turn: number;
  hat: boolean;
}

/** Watches all axes while the player moves one of them. */
export class AxisListener {
  private readonly tracks = new Map<string, Track>();

  constructor(readonly task: AxisTask) {}

  sample(devices: Map<string, DeviceReading>): void {
    for (const [device, d] of devices) {
      d.axes.forEach((v, axis) => {
        const key = `${device}|${axis}`;
        const t = this.tracks.get(key);
        if (!t) {
          // A lever reading 0 may only be asleep; its real end shows with the first movement.
          const asleep = v === 0 && AXIS_TASKS[this.task] === 'lever';
          const [low, high] = asleep ? [Infinity, -Infinity] : [v, v];
          const hat = Math.abs(v) > 1.05;
          this.tracks.set(key, { device, axis, first: v, low, high, last: v, turn: 0, hat });
          return;
        }
        if (v === t.last) return;
        t.last = v;
        t.low = Math.min(t.low, v);
        t.high = Math.max(t.high, v);
        t.hat ||= Math.abs(v) > 1.05;
        if (t.turn === 0 && Math.abs(v - t.first) > 0.3) t.turn = Math.sign(v - t.first);
      });
    }
  }

  private get best(): Track | null {
    let best: Track | null = null;
    for (const t of this.tracks.values()) {
      if (t.hat || !(t.high - t.low > 0.4)) continue;
      if (!best || t.high - t.low > best.high - best.low) best = t;
    }
    return best;
  }

  /** What has been found so far, or null while nothing moved far enough. */
  get found(): AxisBinding | null {
    const t = this.best;
    if (!t) return null;
    const { device, axis } = t;
    if (AXIS_TASKS[this.task] === 'lever') {
      // It was left at its full end.
      const reverse = t.last - t.low < t.high - t.last;
      const middle = (t.low + t.high) / 2;
      return { device, axis, low: t.low, middle, high: t.high, reverse, rest: 0, curve: 0 };
    }
    const middle = t.first;
    let [low, high] = [t.low, t.high];
    // Moved to one side only: the other one is taken as equally long.
    if (high - middle < 0.25) high = middle + (middle - low);
    if (middle - low < 0.25) low = middle - (high - middle);
    return { device, axis, low, middle, high, reverse: t.turn < 0, rest: 0.04, curve: 0.3 };
  }
}

/** Waits for a button or a hat switch. */
export class ButtonListener {
  private before: Map<string, boolean> | null = null;
  private readonly ways = new Map<string, 0 | 1 | 2 | 3>();
  private readonly axes = new Map<string, number>();
  found: ButtonBinding | null = null;

  sample(devices: Map<string, DeviceReading>): void {
    if (this.found) return;
    const now = new Map<string, boolean>();
    for (const [device, d] of devices) {
      d.buttons.forEach((b, button) => {
        const key = `${device}|${button}`;
        now.set(key, b.pressed);
        // Held since before the question: not an answer.
        if (b.pressed && this.before?.get(key) === false) this.found ??= { device, button };
      });
      d.axes.forEach((v, hat) => {
        const key = `${device}|${hat}`;
        const last = this.axes.get(key);
        this.axes.set(key, v);
        if (last === undefined || last === v) return;
        const step = hatStep(v);
        // A hat jumps from step to step; a stick passes through all the values between.
        if (step !== null && step % 2 === 0 && step < 8 && Math.abs(v - last) > 0.25) {
          this.ways.set(key, (step / 2) as 0 | 1 | 2 | 3);
        }
        const way = this.ways.get(key);
        // Only a hat goes beyond 1, when it is let go.
        if (Math.abs(v) > 1.05 && way !== undefined) this.found ??= { device, hat, way };
      });
    }
    this.before = now;
  }
}

/** Gives a control its new task and takes it away from any other one. */
export function bindAxis(map: ControlMap, task: AxisTask, b: AxisBinding): void {
  for (const [k, o] of Object.entries(map.axes)) {
    if (o.device === b.device && o.axis === b.axis) delete map.axes[k as AxisTask];
  }
  map.axes[task] = b;
}

export function bindButton(map: ControlMap, task: ButtonTask, b: ButtonBinding): void {
  for (const [k, o] of Object.entries(map.buttons)) {
    if (JSON.stringify(o) === JSON.stringify(b)) delete map.buttons[k as ButtonTask];
  }
  map.buttons[task] = b;
}

/** Checks a map that comes from a file or from storage. Null if it is not one. */
export function parseMap(data: unknown): ControlMap | null {
  const is = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  const number = (v: unknown, a: number, b: number): v is number =>
    typeof v === 'number' && v >= a && v <= b;
  const whole = (v: unknown, most: number) => number(v, 0, most) && Number.isInteger(v);
  const name = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length < 300;
  if (!is(data) || data['version'] !== 1 || !is(data['axes']) || !is(data['buttons'])) return null;
  const map = emptyMap();
  for (const task of Object.keys(AXIS_TASKS) as AxisTask[]) {
    const b = data['axes'][task];
    if (b === undefined) continue;
    if (!is(b) || !name(b['device']) || !whole(b['axis'], 63)) return null;
    const { low, middle, high, rest, curve } = b;
    if (!number(low, -2, 2) || !number(middle, -2, 2) || !number(high, -2, 2)) return null;
    if (!number(rest, 0, 0.3) || !number(curve, 0, 1) || !(low <= middle && middle <= high)) {
      return null;
    }
    const { device, axis } = b as unknown as AxisBinding;
    map.axes[task] = {
      device,
      axis,
      low,
      middle,
      high,
      reverse: b['reverse'] === true,
      rest,
      curve,
    };
  }
  for (const task of [...ACTION_TASKS, ...HOLD_TASKS]) {
    const b = data['buttons'][task];
    if (b === undefined) continue;
    if (!is(b) || !name(b['device'])) return null;
    const device = b['device'];
    if (whole(b['button'], 255)) map.buttons[task] = { device, button: b['button'] as number };
    else if (whole(b['hat'], 63) && whole(b['way'], 3)) {
      map.buttons[task] = { device, hat: b['hat'] as number, way: b['way'] as 0 | 1 | 2 | 3 };
    } else return null;
  }
  return map;
}

export interface DeviceState {
  pitch: number;
  roll: number;
  yaw: number;
  /** Position of a lever while it is being moved, else null: then keys may move it too. */
  throttle: number | null;
  propeller: number | null;
  toes: { left: number; right: number };
  brake: number;
  trim: number;
  look: { x: number; y: number };
}

const isPressed = (d: DeviceReading, b: ButtonBinding): boolean =>
  'button' in b ? (d.buttons[b.button]?.pressed ?? false) : hatPoints(d.axes[b.hat] ?? 9, b.way);

/** Reads all devices through the map of the player. */
export class Devices {
  readonly state: DeviceState = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: null,
    propeller: null,
    toes: { left: 0, right: 0 },
    brake: 0,
    trim: 0,
    look: { x: 0, y: 0 },
  };
  private readonly awake = new Awake();
  private known = new Set<string>();
  private readonly held = new Map<ButtonTask, boolean>();
  private readonly levers = new Map<AxisTask, number>();

  constructor(
    readonly map: ControlMap,
    private readonly onAction: (a: DeviceAction) => void,
    /** Devices appeared: those that the map gives a task, and those without one. */
    private readonly onSeen: (used: string[], idle: string[]) => void,
    private readonly list: () => readonly (DeviceReading | null)[] = () => navigator.getGamepads(),
  ) {}

  update(dt: number): void {
    const devices = devicesIn(this.list());
    const bindings = [...Object.values(this.map.axes), ...Object.values(this.map.buttons)];
    const fresh = [...devices.keys()].filter((id) => !this.known.has(id));
    if (fresh.length) {
      const used = (id: string) => bindings.some((b) => b.device === id);
      this.onSeen(
        fresh.filter(used),
        fresh.filter((id) => !used(id)),
      );
    }
    this.known = new Set(devices.keys());

    const read = (task: AxisTask): number | null => {
      const b = this.map.axes[task];
      const raw = b && devices.get(b.device)?.axes[b.axis];
      if (!b || raw === undefined) return null;
      if (AXIS_TASKS[task] === 'centered') return centeredValue(raw, b);
      return this.awake.is(b.device, b.axis, raw) ? leverValue(raw, b) : null;
    };
    const s = this.state;
    s.pitch = read('pitch') ?? 0;
    s.roll = read('roll') ?? 0;
    s.yaw = read('yaw') ?? 0;
    s.toes.left = read('brakeLeft') ?? 0;
    s.toes.right = read('brakeRight') ?? 0;
    s.throttle = this.moving('throttle', read('throttle'));
    s.propeller = this.moving('propeller', read('propeller'));

    const down = (task: ButtonTask): boolean => {
      const b = this.map.buttons[task];
      const d = b && devices.get(b.device);
      return b && d ? isPressed(d, b) : false;
    };
    for (const task of ACTION_TASKS) {
      const now = down(task);
      // Held while the device appears: not a press.
      if (now && this.held.get(task) === false) this.onAction(task);
      this.held.set(task, now);
    }
    const pair = (a: HoldTask, b: HoldTask) => (down(a) ? 1 : 0) - (down(b) ? 1 : 0);
    s.brake = down('brake') ? 1 : 0;
    s.trim = pair('trimUp', 'trimDown');
    const k = 1 - Math.exp(-dt * 7);
    s.look.x += (1.5 * pair('lookLeft', 'lookRight') - s.look.x) * k;
    s.look.y += (0.6 * pair('lookUp', 'lookDown') - s.look.y) * k;
  }

  /** A lever counts only while it moves, so that it does not fight keys or a fresh start. */
  private moving(task: AxisTask, value: number | null): number | null {
    if (value === null) return null;
    const last = this.levers.get(task);
    if (last !== undefined && Math.abs(value - last) < 0.006) return null;
    this.levers.set(task, value);
    return last === undefined ? null : value;
  }
}
