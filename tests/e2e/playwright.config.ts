import site from './site.config.ts';
import { defineE2E } from './standards/config.ts';

// The simulator starts only after a click, so the pages are light and can be tested side by side.
export default defineE2E(site, { timeout: 60_000, workers: 4, fullyParallel: true });
