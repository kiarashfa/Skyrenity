/** Keys that fly the aircraft and move the view, smoothed so that they build up and release. */
export class Keyboard {
  /** Sticks from -1 to 1. `power` is the wish for more or less, not the lever itself. */
  readonly value = { pitch: 0, roll: 0, yaw: 0, power: 0, brake: 0 };
  readonly look = { x: 0, y: 0 };
  private readonly down = new Set<string>();
  private dragging = false;
  private readonly off = new AbortController();

  constructor(
    target: HTMLElement,
    private readonly onKey: (code: string) => void,
  ) {
    const on = { signal: this.off.signal };
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
        if (!e.repeat) this.onKey(e.code);
        this.down.add(e.code);
      },
      on,
    );
    window.addEventListener('keyup', (e) => this.down.delete(e.code), on);
    window.addEventListener('blur', () => this.down.clear(), on);
    target.addEventListener(
      'pointerdown',
      (e) => {
        this.dragging = true;
        target.setPointerCapture(e.pointerId);
      },
      on,
    );
    target.addEventListener('pointerup', () => (this.dragging = false), on);
    target.addEventListener(
      'pointermove',
      (e) => {
        if (!this.dragging) return;
        this.look.x = Math.max(-2.6, Math.min(2.6, this.look.x - e.movementX * 0.003));
        this.look.y = Math.max(-1.2, Math.min(1.2, this.look.y - e.movementY * 0.003));
      },
      on,
    );
    target.addEventListener('dblclick', () => (this.look.x = this.look.y = 0), on);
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
    v.power = held('KeyW') - held('KeyS');
  }

  dispose(): void {
    this.off.abort();
  }
}
