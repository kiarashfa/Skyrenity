import type { Vec3 } from '../sim/math/geo.ts';

/** Seconds of the way to an instrument and back. */
const WAY = 0.45;
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Brings the head close to a part of the panel and back into the seat. */
export class Lean {
  /** What is looked at, or null in the seat. */
  target: string | null = null;
  private share = 0;
  private readonly offset: Vec3 = { x: 0, y: 0, z: 0 };
  private pitch = 0;
  private turn = 0;

  /**
   * `at` is the middle of the part from the seat, in body axes; `size` half of its height. `angle` is
   * the height of the picture, `seat` how far the usual view looks down, both rad. `steep` is how much
   * the head comes from above: the tangent of the angle. `turn` is how far the part itself is turned to
   * the left, rad, negative.
   */
  toward(
    name: string,
    at: Vec3,
    size: number,
    angle: number,
    seat: number,
    steep = 0.16,
    turn = 0,
  ): void {
    // Close enough that the part fills a good half of the picture, but never with the nose on it.
    const away = Math.max(0.17, (size / Math.tan(angle / 2)) * 1.75);
    this.target = name;
    const down = Math.atan(steep);
    this.offset.x = at.x - away * Math.cos(down) * Math.cos(turn);
    this.offset.y = at.y + away * Math.cos(down) * Math.sin(turn);
    // Looking to the left counts as positive.
    this.turn = turn;
    this.offset.z = at.z - away * Math.sin(down);
    this.pitch = seat - down;
  }

  back(): void {
    this.target = null;
  }

  /** `dt` is the time since the last picture. */
  step(dt: number): void {
    const goal = this.target ? 1 : 0;
    const more = dt / WAY;
    this.share += Math.max(-more, Math.min(more, goal - this.share));
  }

  /** Adds itself to a seat and a look. */
  apply(
    seat: Vec3,
    look: { x: number; y: number },
  ): { seat: Vec3; look: { x: number; y: number } } {
    const k = smooth(this.share);
    if (k === 0) return { seat, look };
    const { x, y, z } = this.offset;
    return {
      seat: { x: seat.x + x * k, y: seat.y + y * k, z: seat.z + z * k },
      look: {
        x: look.x * (1 - k * 0.5) + this.turn * k,
        y: look.y * (1 - k * 0.5) + this.pitch * k,
      },
    };
  }
}
