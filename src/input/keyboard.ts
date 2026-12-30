import { KeyStick } from './key-stick.ts';

/** Keys that fly the aircraft, smoothed so that they build up and release. */
export class Keyboard {
  /** Sticks from -1 to 1. `power`, `trim`, `propeller` and `zoom` are wishes for more or less. */
  readonly value = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    power: 0,
    brake: 0,
    trim: 0,
    propeller: 0,
    zoom: 0,
    /** Shift is held: whatever moves by hand moves faster. */
    fast: 0,
  };
  /** The yoke goes half way first, so that a small pull can be held. */
  half = false;
  /** A key was pressed since somebody last asked. */
  private used = false;
  private readonly sticks = {
    pitch: new KeyStick(4),
    roll: new KeyStick(5),
    yaw: new KeyStick(4),
    brake: new KeyStick(4),
  };
  private readonly down = new Set<string>();
  private readonly off = new AbortController();

  constructor(private readonly onKey: (code: string) => void) {
    const on = { signal: this.off.signal };
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return;
        // Space presses the button that has the focus.
        const on = e.target instanceof Element && e.target.closest('button, a, select, summary');
        if (on && e.code === 'Space') return;
        if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
        if (!e.repeat) this.onKey(e.code);
        this.down.add(e.code);
        this.used = true;
      },
      on,
    );
    window.addEventListener('keyup', (e) => this.down.delete(e.code), on);
    window.addEventListener('blur', () => this.down.clear(), on);
  }

  /** Whether a key is held right now. */
  holds(code: string): boolean {
    return this.down.has(code);
  }

  update(dt: number): void {
    const held = (code: string) => (this.down.has(code) ? 1 : 0);
    const v = this.value;
    const { pitch, roll, yaw, brake } = this.sticks;
    v.pitch = pitch.update(held('ArrowDown') - held('ArrowUp'), dt, this.half);
    v.roll = roll.update(held('ArrowRight') - held('ArrowLeft'), dt, this.half);
    v.yaw = yaw.update(held('KeyD') - held('KeyA'), dt, false);
    v.brake = brake.update(held('Space'), dt, false);
    v.fast = Math.max(held('ShiftLeft'), held('ShiftRight'));
    v.power = held('KeyW') - held('KeyS');
    v.trim = held('KeyT') - held('KeyG');
    v.propeller = held('KeyE') - held('KeyQ');
    const closer = held('Equal') + held('NumpadAdd');
    v.zoom = Math.sign(closer - held('Minus') - held('NumpadSubtract'));
  }

  /** Whether a key was pressed since the last question. */
  take(): boolean {
    const { used } = this;
    this.used = false;
    return used;
  }

  dispose(): void {
    this.off.abort();
  }
}
