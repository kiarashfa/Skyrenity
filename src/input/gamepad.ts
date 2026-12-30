/** The part of a browser gamepad that is read. */
export interface PadReading {
  mapping: string;
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
}

export interface PadState {
  /** Sticks from -1 to 1: pull, right and right pedal positive. */
  pitch: number;
  roll: number;
  yaw: number;
  /** Wish for more or less power. */
  power: number;
  brake: number;
  /** Slow shift of the held nose position, up positive. */
  trim: number;
  look: { x: number; y: number };
  /** The bottom button is held; it is the brake, or it takes a control. */
  press: boolean;
}

export type PadAction =
  | 'hand'
  | 'view'
  | 'pause'
  | 'restart'
  | 'mark'
  | 'radio'
  | 'flapsDown'
  | 'flapsUp'
  | 'cowlFlaps'
  | 'lookAhead';

/** Middle of a stick that counts as let go: worn sticks do not come back to zero. */
const REST = 0.12;

/** Fine near the middle, full at the edge. */
const curve = (v: number): number => v * (0.35 + 0.65 * v * v);

/** Both directions of a stick together, so that the resting zone is round and has no edges. */
function stick(x: number, y: number): [number, number] {
  const far = Math.hypot(x, y);
  if (!(far > REST)) return [0, 0];
  const k = Math.min(1, (far - REST) / (1 - REST - 0.04)) / far;
  const limit = (v: number) => Math.max(-1, Math.min(1, v));
  return [curve(limit(x * k)), curve(limit(y * k))];
}

/** Buttons of the standard layout, as PlayStation and Xbox controllers report it. */
const ACTIONS: [number, PadAction][] = [
  [1, 'cowlFlaps'],
  [2, 'radio'],
  [3, 'view'],
  [8, 'restart'],
  [9, 'pause'],
  [10, 'hand'],
  [11, 'lookAhead'],
  [14, 'flapsUp'],
  [15, 'flapsDown'],
];

export function readPad(pad: PadReading): PadState {
  const axis = (k: number) => pad.axes[k] ?? 0;
  const press = (k: number) => pad.buttons[k]?.value ?? 0;
  const [roll, pitch] = stick(axis(0), axis(1));
  const [x, y] = stick(axis(2), axis(3));
  return {
    roll,
    pitch,
    yaw: press(5) - press(4),
    power: press(7) - press(6),
    brake: press(0),
    trim: press(13) - press(12),
    look: { x: -1.9 * x, y: -0.9 * y },
    press: press(0) > 0.5,
  };
}

/** Finds a controller with the standard layout and turns its buttons into actions. */
export class Gamepads {
  state: PadState | null = null;
  private before: boolean[] = [];
  /** Name of the controller as the browser gives it. */
  id = '';
  private yaw = 0;

  constructor(
    private readonly onAction: (a: PadAction) => void,
    private readonly onFound: () => void,
    private readonly list: () => readonly (Gamepad | null)[] = () => navigator.getGamepads(),
  ) {}

  update(dt: number): void {
    const pad = this.list().find((p) => p?.connected && p.mapping === 'standard') ?? null;
    const name = pad?.id ?? '';
    if (name !== this.id) {
      this.id = name;
      this.before = [];
      if (name) this.onFound();
    }
    if (!pad) {
      this.state = null;
      return;
    }
    const s = readPad(pad);
    // The shoulder buttons are only on or off; a foot is not.
    this.yaw += (s.yaw - this.yaw) * (1 - Math.exp(-dt * (s.yaw === 0 ? 9 : 4)));
    if (Math.abs(this.yaw) < 0.002) this.yaw = 0;
    this.state = { ...s, yaw: this.yaw };
    const now = pad.buttons.map((b) => b.pressed);
    // A button already held when the controller appears does not count.
    if (this.before.length) {
      for (const [k, action] of ACTIONS) if (now[k] && !this.before[k]) this.onAction(action);
    }
    this.before = now;
  }
}
