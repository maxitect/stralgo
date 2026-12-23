// Spike S5, throwaway. AC2: per run, picks returned, resolved to an IMDb id and already in the library.
// Ids come from TMDB by title, type and year. A hand-filled resolved.json beside the output overrides or
// adds to them: {"<pick number from 1>": "tt…"}.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { envSchema } from '../src/env.js';
import { libraryItemSchema } from '../src/sources/stremio.js';
import { fetchMovie, fetchSeries, searchMovies, searchSeries } from '../src/sources/tmdb.js';
import { curatorDir, root, save } from './spike-s5-common.js';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { library: { type: 'string' } } });
if (!positionals.length) {
  console.error('Usage: spike-s5-resolve.ts <run dir>… [--library <capture.json>]');
  process.exit(1);
}

if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const apiKey = envSchema.shape.TMDB_API_KEY.parse(process.env.TMDB_API_KEY || undefined);
if (!apiKey) {
  console.error(`TMDB_API_KEY is not set. Add it to ${join(root, '.env')}`);
  process.exit(1);
}
const request = { apiKey, language: 'en-GB' };

const captureDir = join(root, '.private', 'stremio');
const latest = () => readdirSync(captureDir).filter((name) => name.startsWith('library-')).sort().at(-1) ?? '';
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const library = z
  .array(libraryItemSchema)
  .parse(readJson(values.library ?? join(captureDir, latest())));

const normalise = (title: string) => title.normalize('NFKD').toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');
const picksSchema = z.object({
  picks: z.array(z.object({ title: z.string(), year: z.number(), type: z.enum(['movie', 'series']) })),
});
const resolvedSchema = z.record(z.string(), z.string().regex(/^tt\d+$/));

/** The first search result with the same title and a release year within one of the pick's. */
async function imdbId(pick: z.infer<typeof picksSchema>['picks'][number]) {
  const results =
    pick.type === 'movie'
      ? (await searchMovies(pick.title, request)).results.map((r) => ({ id: r.id, name: r.title, date: r.release_date }))
      : (await searchSeries(pick.title, request)).results.map((r) => ({ id: r.id, name: r.name, date: r.first_air_date }));
  const match = results.find(
    (result) =>
      normalise(result.name) === normalise(pick.title) &&
      result.date !== null &&
      Math.abs(Number(result.date.slice(0, 4)) - pick.year) <= 1,
  );
  if (!match) return null;
  const details = pick.type === 'movie' ? await fetchMovie(match.id, request) : await fetchSeries(match.id, request);
  return details.external_ids.imdb_id || null;
}

for (const dir of positionals.map((path) => resolve(curatorDir, path))) {
  const { picks } = picksSchema.parse(readJson(join(dir, 'output.json')));
  const handFile = join(dir, 'resolved.json');
  const byHand = existsSync(handFile) ? resolvedSchema.parse(readJson(handFile)) : {};
  const resolved: Record<string, string> = {};
  for (const [index, pick] of picks.entries()) {
    const id = byHand[index + 1] ?? (await imdbId(pick));
    if (id) resolved[index + 1] = id;
  }
  save(dir, 'resolved.tmdb.json', JSON.stringify(resolved, null, 2));
  const known = picks.filter((pick, index) =>
    library.some(
      (item) =>
        item._id === resolved[index + 1] ||
        (item.type === pick.type && normalise(item.name) === normalise(pick.title)),
    ),
  );
  console.log(`run: ${dir}`);
  console.log(`picks returned: ${picks.length}`);
  console.log(`resolved to an IMDb id: ${Object.keys(resolved).length} (${Object.keys(byHand).length} by hand)`);
  console.log(`already in the library: ${known.length}`);
}
