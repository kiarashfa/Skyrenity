/**
 * Web map coordinates in radians: `u` is the longitude, `v` grows to the north and equals
 * atanh(sin(latitude)). The world spans -PI to PI in both.
 */
export const latToV = (lat: number): number => Math.atanh(Math.sin(lat));
export const vToLat = (v: number): number => Math.atan(Math.sinh(v));

/** Edge length of a tile. */
export const tileSpan = (z: number): number => (2 * Math.PI) / 2 ** z;
/** West edge of a tile column and north edge of a tile row. */
export const tileU = (z: number, x: number): number => -Math.PI + x * tileSpan(z);
export const tileV = (z: number, y: number): number => Math.PI - y * tileSpan(z);
