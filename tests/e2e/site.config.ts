import { defineSite } from './standards/site.ts';

export default defineSite({
  name: 'Skyrenity',
  dir: 'dist',
  base: '/Skyrenity/',
  // The site has no visit counting and so no cookie bar.
  analytics: false,
});
