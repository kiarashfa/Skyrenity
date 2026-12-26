/**
 * The mouse. Normally dragging looks around. While it flies, moving it moves the aim and the right
 * button looks around; the browser hides the cursor for that after a click.
 */
export class Pointer {
  readonly look = { x: 0, y: 0 };
  /** The mouse flies the aircraft. */
  flying = false;
  private readonly moved = { x: 0, y: 0, wheel: 0, clicks: 0 };
  private readonly down = new Set<number>();
  /** The browser does not hide the cursor here, so moving it has to be enough. */
  private open = false;
  private readonly off = new AbortController();

  constructor(private readonly target: HTMLElement) {
    const on = { signal: this.off.signal };
    target.addEventListener(
      'pointerdown',
      (e) => {
        this.down.add(e.button);
        if (this.flying && !this.steering) this.hold();
        else {
          if (this.steering && e.button === 0) this.moved.clicks++;
          if (!this.locked) target.setPointerCapture(e.pointerId);
        }
      },
      on,
    );
    target.addEventListener('pointerup', (e) => this.down.delete(e.button), on);
    target.addEventListener('pointercancel', () => this.down.clear(), on);
    target.addEventListener('pointermove', (e) => this.move(e.movementX, e.movementY), on);
    target.addEventListener('dblclick', () => (this.look.x = this.look.y = 0), on);
    target.addEventListener('contextmenu', (e) => this.flying && e.preventDefault(), on);
    target.addEventListener(
      'wheel',
      (e) => {
        if (!this.flying) return;
        e.preventDefault();
        this.moved.wheel -= Math.sign(e.deltaY);
      },
      { ...on, passive: false },
    );
    document.addEventListener('pointerlockerror', () => this.refused(), on);
    document.addEventListener('pointerlockchange', () => this.down.clear(), on);
  }

  private get locked(): boolean {
    return document.pointerLockElement === this.target;
  }

  /** Movements reach the aim. Until then a click is needed. */
  get steering(): boolean {
    return this.flying && (this.locked || this.open);
  }

  private hold(): void {
    const asked = this.target.requestPointerLock() as Promise<void> | undefined;
    asked?.catch(() => this.refused());
  }

  private refused(): void {
    this.open = true;
    // Two marks for one hand would confuse: the ring shows where the mouse points.
    this.target.style.cursor = this.flying ? 'none' : '';
  }

  private move(x: number, y: number): void {
    const look = this.flying ? this.down.has(2) : this.down.size > 0;
    if (look) {
      this.look.x = Math.max(-2.6, Math.min(2.6, this.look.x - x * 0.003));
      this.look.y = Math.max(-1.2, Math.min(1.2, this.look.y - y * 0.003));
    } else if (this.steering) {
      this.moved.x += x;
      this.moved.y += y;
    }
  }

  /** Since the last call: pixels to the right and down, notches of the wheel, left clicks. */
  take(): { x: number; y: number; wheel: number; clicks: number } {
    const m = { ...this.moved };
    this.moved.x = this.moved.y = this.moved.wheel = this.moved.clicks = 0;
    return m;
  }

  setFlying(on: boolean): void {
    this.flying = on;
    this.take();
    this.target.style.cursor = this.steering ? 'none' : '';
    if (!on && this.locked) document.exitPointerLock();
  }

  dispose(): void {
    if (this.locked) document.exitPointerLock();
    this.off.abort();
  }
}
