/** Stands for the hour and the day outside. */
export const NOW = -1;

/** Hours of a summer day over the Bay, in UTC, as the pages show them; `up` is the height of the sun there, 0 to 1. */
export const HOURS = [
  { id: 12.85, name: 'Sunrise', up: 0.08 },
  { id: 14, name: 'Morning', up: 0.42 },
  { id: 19.7, name: 'Noon', up: 1 },
  { id: 26.2, name: 'Evening', up: 0.42 },
  { id: 27.4, name: 'Sunset', up: 0.08 },
  { id: 29.25, name: 'Night', up: -0.16 },
  { id: NOW, name: 'Now', up: 0 },
] as const;

const DAY = Date.UTC(2026, 5, 21);
export const timeOf = (hour: number): number =>
  hour === NOW ? Date.now() : DAY + hour * 3_600_000;
/** The other way round. A day that is over keeps its light, also in years. */
export const hourOf = (utc: number): number => Math.round((utc - DAY) / 36_000) / 100;
