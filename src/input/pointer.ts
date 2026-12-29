/** What can be taken with the mouse in the cockpit. Places run from 0 to 1 from the top left. */
export interface Grip {
  /** Gives true when something was taken: then moving the mouse pulls it instead of looking around. */
  press(x: number, y: number, back: boolean): boolean;
  /** Pixels to the right and down. */
  drag(x: number, y: number): void;
  /** Lets go. `still` means that the mouse has hardly moved. */
  release(still: boolean): void;
  /** A click on nothing that can be taken. */
  tap(x: number, y: number): void;
  /** Gives true when something turned with the wheel. */
  wheel(x: number, y: number, notches: number): boolean;
}

/** Pixels that a hand may tremble in a click. */
const TREMBLE = 5;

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
  /** Where the mouse is over the picture, or null: away, or busy with flying. */
  at: { x: number; y: number } | null = null;
  private taken = false;
  private tookLast = false;
  private way = 0;

  constructor(
    private readonly target: HTMLElement,
    private readonly grip: Grip | null = null,
  ) {
    const on = { signal: this.off.signal };
    target.addEventListener(
      'pointerdown',
      (e) => {
        this.way = 0;
        this.taken = false;
        if (!this.flying && this.grip) {
          const { x, y } = this.place(e);
          this.taken = this.tookLast = this.grip.press(x, y, e.button === 2);
          if (this.taken) {
            target.setPointerCapture(e.pointerId);
            return;
          }
        }
        this.down.add(e.button);
        if (this.flying && !this.steering) this.hold();
        else {
          if (this.steering && e.button === 0) this.moved.clicks++;
          if (!this.locked) target.setPointerCapture(e.pointerId);
        }
      },
      on,
    );
    const letGo = (e: PointerEvent) => {
      const still = this.way < TREMBLE;
      if (this.taken) this.grip?.release(still);
      else if (still && !this.flying && this.down.has(0)) {
        const { x, y } = this.place(e);
        this.grip?.tap(x, y);
      }
      this.taken = false;
      this.down.delete(e.button);
    };
    target.addEventListener('pointerup', letGo, on);
    target.addEventListener(
      'pointercancel',
      () => {
        if (this.taken) this.grip?.release(false);
        this.taken = false;
        this.down.clear();
      },
      on,
    );
    target.addEventListener(
      'pointermove',
      (e) => {
        this.at = this.flying ? null : this.place(e);
        this.way += Math.abs(e.movementX) + Math.abs(e.movementY);
        if (this.taken) this.grip?.drag(e.movementX, e.movementY);
        else this.move(e.movementX, e.movementY);
      },
      on,
    );
    target.addEventListener('pointerleave', () => (this.at = null), on);
    target.addEventListener(
      'dblclick',
      () => {
        // Two quick clicks on a switch are two clicks and nothing else.
        if (!this.tookLast) this.look.x = this.look.y = 0;
      },
      on,
    );
    target.addEventListener('contextmenu', (e) => e.preventDefault(), on);
    target.addEventListener(
      'wheel',
      (e) => {
        if (!this.flying) {
          const { x, y } = this.place(e);
          if (this.grip?.wheel(x, y, -Math.sign(e.deltaY))) e.preventDefault();
          return;
        }
        e.preventDefault();
        this.moved.wheel -= Math.sign(e.deltaY);
      },
      { ...on, passive: false },
    );
    document.addEventListener('pointerlockerror', () => this.refused(), on);
    document.addEventListener('pointerlockchange', () => this.down.clear(), on);
  }

  private place(e: MouseEvent): { x: number; y: number } {
    const r = this.target.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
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
