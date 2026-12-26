// Checks everything that would become public: tracked files, new files and the built site.
// Run before each commit: npm run check:public
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 24 * 1024 * 1024;
const TEXT =
  /\.(ts|js|mjs|cjs|css|html|astro|svelte|md|mdx|json|jsonc|yml|yaml|txt|svg|xml|py|glsl|webmanifest)$|^\.[a-z]+(rc)?$|ignore$|attributes$/i;
const MEDIA = /\.(glb|gltf|png|jpe?g|webp|avif|ktx2|mp3|ogg|wav|flac|m4a|woff2?|ttf|hdr|exr|bin)$/i;
const OWN_ICONS =
  /^public\/(favicon|apple-touch-icon|icon-[a-z0-9-]+|app-icon)\.(png|ico|svg)$|^public\/og-image\.jpg$/;

// Shared code that is the same in every project and is checked where it is made.
const SHARED =
  /^(tests\/e2e\/standards|scripts\/offline|scripts\/brand)\/|^src\/lib\/pwa\.ts$|^\.prettierignore$/;

const problems = [];
const say = (file, what) => problems.push(`${file}: ${what}`);

const env = existsSync('.env') ? readFileSync('.env', 'utf8') : '';
const listFile =
  process.env.PUBLIC_CHECK_WORDS ?? /^PUBLIC_CHECK_WORDS=(.+)$/m.exec(env)?.[1]?.trim();
const words =
  listFile && existsSync(listFile)
    ? readFileSync(listFile, 'utf8')
        .split(/\r?\n/)
        .map((w) => w.trim())
        .filter((w) => w && !w.startsWith('#'))
    : [];
const wordPattern = words.length
  ? new RegExp(
      `(?<![\\w-])(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\w-])`,
      'i',
    )
  : null;

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name).replaceAll('\\', '/')],
  );
}

const source = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' })
  .split('\n')
  .filter((f) => f && existsSync(f));
const built = walk('dist');
const extra = process.argv.slice(2).flatMap(walk);
const thirdParty = existsSync('THIRD_PARTY.md') ? readFileSync('THIRD_PARTY.md', 'utf8') : '';

for (const file of [...source, ...built, ...extra]) {
  const size = statSync(file).size;
  if (size > MAX_BYTES) say(file, `${(size / 1048576).toFixed(1)} MB is over the limit`);
  const name = path.basename(file);
  if (TEXT.test(name)) {
    // The license text is copied word for word, and license texts of others stay as they are.
    if (name === 'LICENSE') continue;
    let text = readFileSync(file, 'utf8');
    if (name === 'THIRD_PARTY.md') text = text.replace(/```[\s\S]*?```/g, '');
    const generated = file.startsWith('dist/_astro/') && /\.(js|css)$/.test(name);
    if (!generated && text.includes('\u2014')) say(file, 'has an em dash');
    if (/[A-Z]:[\\/]+Users[\\/]/i.test(text) || /\/(home|Users)\/[a-z]+\//.test(text)) {
      say(file, 'has a path from a personal computer');
    }
    const word =
      name === 'package-lock.json' || generated || SHARED.test(file)
        ? null
        : wordPattern?.exec(text);
    if (word) say(file, `has the word "${word[1]}"`);
  } else if (MEDIA.test(name)) {
    const bytes = readFileSync(file).toString('latin1');
    if (/[A-Z]:\\Users\\|\/Users\/|<x:xmpmeta|Exif\0\0|tEXt(Author|Software|Comment)/.test(bytes)) {
      say(file, 'carries metadata');
    }
    if (source.includes(file) && !OWN_ICONS.test(file) && !thirdParty.includes(name)) {
      say(file, 'has no entry in THIRD_PARTY.md');
    }
  }
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
for (const dep of Object.keys(pkg.dependencies ?? {})) {
  if (!thirdParty.includes(dep)) say('THIRD_PARTY.md', `does not mention ${dep}`);
}
if (/\[\[/.test(thirdParty)) say('THIRD_PARTY.md', 'has open fields');

if (problems.length) {
  console.error(`Public check: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`Public check: ${source.length + built.length + extra.length} files are fine.`);
