import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/** Address prefix under which world data is served during development. */
const PREFIX = '/world-data/';

function dataFolder(): string | undefined {
  if (process.env['SKYRENITY_DATA_DIR']) return process.env['SKYRENITY_DATA_DIR'];
  if (!existsSync('.env')) return undefined;
  const line = /^SKYRENITY_DATA_DIR=(.*)$/m.exec(readFileSync('.env', 'utf8'));
  return line?.[1]?.trim().replace(/^"|"$/g, '');
}

/**
 * Serves freshly built world data from a folder on this computer, so that a pack can be tried
 * before it is published. The folder is named by SKYRENITY_DATA_DIR; without it nothing is served.
 */
export function localPacks(): Plugin {
  return {
    name: 'local-packs',
    apply: 'serve',
    configureServer(server) {
      const folder = dataFolder();
      if (!folder) return;
      const root = path.resolve(folder);
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url ?? '').split('?')[0] ?? '');
        const at = url.indexOf(PREFIX);
        if (at < 0) return next();
        const file = path.resolve(root, url.slice(at + PREFIX.length));
        if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          return res.end();
        }
        res.setHeader('Content-Length', statSync(file).size);
        res.setHeader(
          'Content-Type',
          file.endsWith('.json') ? 'application/json' : 'application/octet-stream',
        );
        createReadStream(file).pipe(res);
      });
    },
  };
}
