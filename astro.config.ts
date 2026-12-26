import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import svelte from '@astrojs/svelte';
import tailwindcss from '@tailwindcss/vite';
import { localPacks } from './scripts/pipeline/local-packs.ts';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://kiarashfa.github.io',
  base: '/Skyrenity',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  integrations: [sitemap({ filter: (page) => !page.endsWith('/sound/') }), svelte(), mdx()],
  vite: {
    plugins: [tailwindcss(), localPacks()],
    // World data and caches live in hidden folders; watching them would slow everything down.
    server: { watch: { ignored: ['**/.*/**'] } },
  },
});
