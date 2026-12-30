import site from './site.config.ts';
import { defineE2E } from './standards/config.ts';

// The computers that publish the site have no graphics card: the processor draws the map as well, so
// fewer pages at a time and more patience. E2E_SOFTWARE=1 makes it the same here.
const asked = !!process.env['E2E_SOFTWARE'];
const slow = asked || !!process.env['CI'];
const software = {
  launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
};

export default defineE2E(site, {
  fullyParallel: true,
  workers: slow ? 2 : 4,
  timeout: slow ? 120_000 : 60_000,
  expectTimeout: slow ? 25_000 : 10_000,
  ...(asked && { chromeUse: software }),
});
