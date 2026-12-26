import type { FlightFile } from '../sim/flight/recorder.ts';

/** Offers a recorded flight as a download. Nothing leaves the computer. */
export function saveFlight(flight: FlightFile): void {
  const two = (v: number) => String(v).padStart(2, '0');
  const d = new Date();
  const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const url = URL.createObjectURL(new Blob([JSON.stringify(flight)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `skyrenity-flight-${day}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
