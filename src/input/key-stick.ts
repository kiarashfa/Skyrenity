/** Seconds for which a key held pulls half way only, and within which a second press goes on to the end. */
const HALF_FOR = 1;
const TWICE = 0.3;
const HALF = 0.5;

/** One direction of the stick, moved by two keys. A hand needs a moment to push, and lets go faster. */
export class KeyStick {
  value = 0;
  private held = 0;
  private free = 99;
  private last = 0;
  private firm = false;

  constructor(private readonly build: number) {}

  /** `way` is -1, 0 or 1. With `half` a key goes half way first; pressed twice it goes all the way. */
  update(way: number, dt: number, half: boolean): number {
    if (way === 0) {
      this.free += dt;
      this.held = 0;
    } else {
      if (this.held === 0 || way !== this.last) {
        this.firm = way === this.last && this.free < TWICE;
        this.held = 0;
      }
      this.held += dt;
      this.free = 0;
      this.last = way;
    }
    const goal = half && !this.firm && this.held < HALF_FOR ? way * HALF : way;
    const off = goal - this.value;
    this.value =
      Math.abs(off) < 0.002
        ? goal
        : this.value + off * (1 - Math.exp(-dt * (goal === 0 ? 9 : this.build)));
    return this.value;
  }
}
