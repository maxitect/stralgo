// Spike S1 (PLAN M0), throwaway. Prints counts only; titles reach the terminal only with --series.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { envSchema } from '../src/env.js';
import { decodeWatched, fetchLibrary, fetchSeriesVideos, libraryItemSchema } from '../src/sources/stremio.js';

const { values: args } = parseArgs({ options: { series: { type: 'string' } } });

// The main checkout holds .env and .private/, also when this runs in a worktree
const root = dirname(
  execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim(),
);
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const authKey = envSchema.shape.STREMIO_AUTH_KEY.parse(process.env.STREMIO_AUTH_KEY || undefined);
if (!authKey) {
  console.error(`STREMIO_AUTH_KEY is not set. Add it to ${join(root, '.env')}`);
  process.exit(1);
}

const captureDir = join(root, '.private', 'stremio');
const today = new Date().toISOString().slice(0, 10);
const capture = (name: string, value: unknown) => {
  mkdirSync(captureDir, { recursive: true, mode: 0o700 });
  const path = join(captureDir, `${name}-${today}.json`);
  writeFileSync(path, JSON.stringify(value, null, 2), { mode: 0o600 });
  return path;
};

let raw: unknown[] | undefined;
let capturePath = '';
await fetchLibrary(authKey, (payload) => {
  raw = payload;
  capturePath = capture('library', payload);
}).catch((error: unknown) => {
  // A parse failure is counted per item below; anything before the capture is fatal
  if (!raw) throw error;
});

const results = (raw ?? []).map((item) => libraryItemSchema.safeParse(item));
const items = results.flatMap((result) => (result.success ? [result.data] : []));
const failures = results.flatMap((result) => (result.success ? [] : result.error.issues));
const tally = (keys: string[]) =>
  Object.fromEntries([...new Set(keys)].sort().map((key) => [key, keys.filter((other) => other === key).length]));
const isImdb = (id: string) => /^tt\d+$/.test(id);

console.log(`capture: ${capturePath}`);
console.log(`total: ${results.length}`);
console.log(`parse failures: ${results.length - items.length}`);
if (failures.length) {
  console.log('failing fields:', tally(failures.map((issue) => `${issue.path.join('.')} (${issue.code})`)));
}
console.log('by type:', tally(items.map((item) => item.type)));
console.log(`removed: ${items.filter((item) => item.removed).length}`);
console.log(`temp: ${items.filter((item) => item.temp).length}`);
console.log(`flagged watched: ${items.filter((item) => item.state.flaggedWatched > 0).length}`);
console.log(`with a watched bitfield: ${items.filter((item) => item.state.watched).length}`);
const others = items.filter((item) => !isImdb(item._id));
console.log(`non-tt ids: ${others.length}`);
console.log(
  'non-tt id prefixes:',
  tally(others.map((item) => (item._id.includes(':') ? `${item._id.split(':')[0]}:` : '(no prefix)'))),
);

if (args.series) {
  const wanted = args.series.toLowerCase();
  const series = items.filter((item) => item.type === 'series' && item.state.watched && isImdb(item._id));
  const exact = series.filter((item) => item._id === wanted || item.name.toLowerCase() === wanted);
  const matches = exact.length ? exact : series.filter((item) => item.name.toLowerCase().includes(wanted));
  const [chosen] = matches;
  if (!chosen?.state.watched || matches.length > 1) {
    console.error(
      matches.length
        ? `Several series match; use an id:\n${matches.map((item) => `${item._id}  ${item.name}`).join('\n')}`
        : 'No series with a watched bitfield matches',
    );
    process.exit(1);
  }
  const videos = await fetchSeriesVideos(chosen._id);
  const watched = decodeWatched(chosen.state.watched, videos).map(
    (video) => `S${video.season}E${video.episode}`,
  );
  const report = { series: chosen.name, id: chosen._id, episodes: videos.length, watched };
  capture('series-check', report);
  console.log(`\n${chosen.name}: ${watched.length} of ${videos.length} episodes watched`);
  console.log(watched.join(' ') || '(none decoded)');
}
