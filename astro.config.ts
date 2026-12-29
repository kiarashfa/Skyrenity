import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import svelte from '@astrojs/svelte';
import tailwindcss from '@tailwindcss/vite';
import { localPacks } from './scripts/pipeline/local-packs.ts';
import sitemap from '@astrojs/sitemap';

// Names of this app at Google and Dropbox, for cloud save: from .env here, from the variables of the
// repository when it is published. They are public; without them the page does not offer cloud save.
const file = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {};
const id = (name: string) => JSON.stringify((process.env[name] ?? file[name] ?? '').trim());

export default defineConfig({
  site: 'https://kiarashfa.github.io',
  base: '/Skyrenity',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  integrations: [sitemap({ filter: (page) => !/\/(sound|user)\/$/.test(page) }), svelte(), mdx()],
  vite: {
    define: {
      __GOOGLE_CLIENT_ID__: id('GOOGLE_CLIENT_ID'),
      __DROPBOX_APP_KEY__: id('DROPBOX_APP_KEY'),
    },
    plugins: [tailwindcss(), localPacks()],
    // World data and caches live in hidden folders; watching them would slow everything down.
    server: { watch: { ignored: ['**/.*/**'] } },
  },
});
