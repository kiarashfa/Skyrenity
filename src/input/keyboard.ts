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
      },
      on,
    );
    window.addEventListener('keyup', (e) => this.down.delete(e.code), on);
    window.addEventListener('blur', () => this.down.clear(), on);
  }

  update(dt: number): void {
    const held = (code: string) => (this.down.has(code) ? 1 : 0);
    const v = this.value;
    // A hand needs a moment to push, and lets go faster.
    const ease = (now: number, goal: number, build: number) =>
      Math.abs(goal - now) < 0.002
        ? goal
        : now + (goal - now) * (1 - Math.exp(-dt * (goal === 0 ? 9 : build)));
    v.pitch = ease(v.pitch, held('ArrowDown') - held('ArrowUp'), 4);
    v.roll = ease(v.roll, held('ArrowRight') - held('ArrowLeft'), 5);
    v.yaw = ease(v.yaw, held('KeyD') - held('KeyA'), 4);
    v.brake = ease(v.brake, held('Space'), 4);
    v.fast = Math.max(held('ShiftLeft'), held('ShiftRight'));
    v.power = held('KeyW') - held('KeyS');
    v.trim = held('KeyT') - held('KeyG');
    v.propeller = held('KeyE') - held('KeyQ');
    const closer = held('Equal') + held('NumpadAdd');
    v.zoom = Math.sign(closer - held('Minus') - held('NumpadSubtract'));
  }

  dispose(): void {
    this.off.abort();
  }
}
