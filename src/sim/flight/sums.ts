/** Collects forces and their moments about the center of mass, in body axes. */
export class Sums {
  fx = 0;
  fy = 0;
  fz = 0;
  mx = 0;
  my = 0;
  mz = 0;

  clear(): void {
    this.fx = this.fy = this.fz = this.mx = this.my = this.mz = 0;
  }

  /** A force at a point relative to the center of mass. */
  force(x: number, y: number, z: number, fx: number, fy: number, fz: number): void {
    this.fx += fx;
    this.fy += fy;
    this.fz += fz;
    this.mx += y * fz - z * fy;
    this.my += z * fx - x * fz;
    this.mz += x * fy - y * fx;
  }

  moment(mx: number, my: number, mz: number): void {
    this.mx += mx;
    this.my += my;
    this.mz += mz;
  }
}
