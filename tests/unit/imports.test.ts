import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const root = path.resolve('src');

/** Which folders each folder may import from. Its own folder and `platform` are always allowed. */
const allowed: Record<string, string[]> = {
  platform: [],
  sim: [],
  world: ['sim/math'],
  traffic: ['sim', 'world'],
  radio: ['sim', 'world', 'traffic'],
  game: ['sim', 'world', 'traffic'],
  render: ['world', 'sim/math'],
  audio: ['sim/math', 'radio'],
  camera: ['sim/math', 'world'],
  input: [],
  data: ['sim', 'world', 'game', 'traffic', 'radio', 'render/aircraft', 'render/cockpit', 'audio'],
};

function files(dir: string): string[] {
  // A module without files has no folder in a fresh copy of the project.
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)],
  );
}

const slash = (p: string) => p.split(path.sep).join('/');

it('modules import only what they may', () => {
  const wrong: string[] = [];
  for (const [module, others] of Object.entries(allowed)) {
    for (const file of files(path.join(root, module)).filter((f) => f.endsWith('.ts'))) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
        const spec = m[1]!;
        const from = slash(path.relative(root, file));
        if (!spec.startsWith('.')) {
          if (module === 'sim' || module === 'world') wrong.push(`${from} imports ${spec}`);
          continue;
        }
        const target = slash(path.relative(root, path.resolve(path.dirname(file), spec)));
        const ok = [module, module === 'sim' ? 'sim' : 'platform', ...others].some((a) =>
          target.startsWith(`${a}/`),
        );
        if (!ok) wrong.push(`${from} imports ${target}`);
      }
      if (module === 'sim' && /\b(window|document|navigator|performance)\./.test(text)) {
        wrong.push(`${slash(path.relative(root, file))} uses the browser`);
      }
    }
  }
  expect(wrong).toEqual([]);
});
