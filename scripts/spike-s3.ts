// Spike S3 (PLAN M0), throwaway. Prints counts only, never a title or an id from the capture.
// --ids tt…,tt…       run on these titles instead of the S1 capture
// --record tt…,tt…    write trimmed fixtures for these public titles to fixtures/tmdb/
// --probe <requests>  measure TMDB's rate limit
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { loadConfig } from '../src/config.js';
import { envSchema } from '../src/env.js';
import { fetchRatings, readRatings } from '../src/sources/imdb.js';
import { libraryItemSchema } from '../src/sources/stremio.js';
import {
  fetchMovie,
  fetchMovieRecommendations,
  fetchSeries,
  fetchSeriesRecommendations,
  fetchSimilarMovies,
  fetchSimilarSeries,
  findByImdbId,
  type movieSchema,
  type seriesSchema,
} from '../src/sources/tmdb.js';

// SPEC §6.1
const FILM_HOME_WINDOW_DAYS = 120;
const HOME_RELEASE_TYPES = [4, 5, 6];
const CONCURRENCY = 8;

const { values: args } = parseArgs({
  options: { ids: { type: 'string' }, record: { type: 'string' }, probe: { type: 'string' } },
});

// The main checkout holds .env, config.json and .private/, also when this runs in a worktree
const root = dirname(
  execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim(),
);
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const apiKey = envSchema.shape.TMDB_API_KEY.parse(process.env.TMDB_API_KEY || undefined);
if (!apiKey) {
  console.error(`TMDB_API_KEY is not set. Add it to ${join(root, '.env')}`);
  process.exit(1);
}
const config = loadConfig(resolve(root, process.env.CONFIG_PATH || 'config.json'));
const request = { apiKey, language: config.language, region: config.region };

const captureDir = join(root, '.private', 'tmdb');
mkdirSync(captureDir, { recursive: true, mode: 0o700 });
const capture = (name: string) => (payload: unknown) =>
  writeFileSync(join(captureDir, `${name}.json`), JSON.stringify(payload, null, 2), { mode: 0o600 });

function libraryItems(): z.infer<typeof libraryItemSchema>[] {
  const dir = join(root, '.private', 'stremio');
  const latest = readdirSync(dir)
    .filter((file) => /^library-[\d-]+\.json$/.test(file))
    .sort()
    .at(-1);
  if (!latest) throw new Error(`No library capture in ${dir}. Run scripts/spike-s1.ts first`);
  return z.array(libraryItemSchema).parse(JSON.parse(readFileSync(join(dir, latest), 'utf8')));
}

async function inParallel<T>(items: readonly T[], concurrency: number, run: (item: T) => Promise<void>) {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
}

const tally = (keys: string[]) =>
  Object.fromEntries([...new Set(keys)].sort().map((key) => [key, keys.filter((other) => other === key).length]));
const share = (part: number, whole: number) =>
  `${part} of ${whole} (${whole ? ((100 * part) / whole).toFixed(1) : '0.0'}%)`;

async function probe(requests: number) {
  const statuses: string[] = [];
  const caches: string[] = [];
  const headers = new Set<string>();
  const url = `https://api.themoviedb.org/3/find/tt0111161?external_source=imdb_id&api_key=${apiKey}`;
  const started = performance.now();
  // A different query per request, so that the CDN cannot answer from its cache
  await inParallel(Array.from({ length: requests }, (_, i) => i), 50, async (i) => {
    const response = await fetch(`${url}&nonce=${Date.now()}-${i}`);
    caches.push(response.headers.get('x-cache') ?? 'no x-cache');
    await response.arrayBuffer();
    statuses.push(String(response.status));
    for (const name of response.headers.keys()) {
      if (/rate|retry/i.test(name)) headers.add(`${name}: ${response.headers.get(name)}`);
    }
  });
  const seconds = (performance.now() - started) / 1000;
  console.log(`requests: ${requests} in ${seconds.toFixed(1)} s (${(requests / seconds).toFixed(0)} per second)`);
  console.log('statuses:', tally(statuses));
  console.log('cdn:', tally(caches));
  console.log('rate headers:', headers.size ? [...headers] : 'none');
}

async function record(imdbIds: string[]) {
  const names = new Set(libraryItems().map((item) => item.name.toLowerCase()));
  const save = (name: string, value: unknown) => {
    mkdirSync('fixtures/tmdb', { recursive: true });
    writeFileSync(`fixtures/tmdb/${name}.json`, `${JSON.stringify(value, null, 2)}\n`);
  };
  const payload = async (run: (onPayload: (value: unknown) => void) => Promise<unknown>) => {
    let raw: unknown;
    await run((value) => (raw = value));
    return z.record(z.string(), z.unknown()).parse(raw);
  };
  const list = z.array(z.looseObject({ title: z.string().optional(), name: z.string().optional() }));
  // Keeps the first entries of a list, without the overview, leaving out any whose name is also in the library
  const trim = (value: unknown, keep: number) =>
    list
      .parse(value)
      .filter((entry) => !names.has((entry.title ?? entry.name ?? '').toLowerCase()))
      .slice(0, keep)
      .map((entry) => ({ ...entry, overview: undefined }));
  const object = z.record(z.string(), z.unknown());

  for (const imdbId of imdbIds) {
    const found = await payload((onPayload) => findByImdbId(imdbId, { ...request, onPayload }));
    save(`find-${imdbId}`, found);
    const { movie_results, tv_results } = await findByImdbId(imdbId, request);
    const movie = movie_results[0];
    const id = movie?.id ?? tv_results[0]?.id;
    if (!id) throw new Error(`${imdbId} did not resolve`);
    const type = movie ? 'movie' : 'tv';
    const fetchDetails = movie ? fetchMovie : fetchSeries;
    const details = await payload((onPayload) => fetchDetails(id, { ...request, onPayload }));
    const credits = movie ? 'credits' : 'aggregate_credits';
    const { cast, crew } = z.object({ cast: z.array(z.unknown()), crew: z.array(object) }).parse(details[credits]);
    details[credits] = {
      cast: cast.slice(0, 6),
      crew: crew.filter((person) => person.job === 'Director').slice(0, 3),
    };
    if (movie) {
      const releases = z.object({ results: z.array(z.looseObject({ iso_3166_1: z.string() })) });
      const countries = [...config.releaseRegions, 'US', 'FR', 'JP'];
      details.release_dates = {
        results: releases.parse(details.release_dates).results.filter((entry) => countries.includes(entry.iso_3166_1)),
      };
    }
    // Not part of the schemas, and long
    delete details.production_companies;
    delete details.seasons;
    save(`${type}-${id}`, details);

    for (const [kind, run] of [
      ['recommendations', movie ? fetchMovieRecommendations : fetchSeriesRecommendations],
      ['similar', movie ? fetchSimilarMovies : fetchSimilarSeries],
    ] satisfies [string, (tmdbId: number, options: typeof request) => Promise<unknown>][]) {
      const body = await payload((onPayload) => run(id, { ...request, onPayload }));
      save(`${type}-${id}-${kind}`, { ...body, results: trim(body.results, 3) });
    }
  }
  console.log(`recorded ${imdbIds.length} titles to fixtures/tmdb/`);
}

async function coverage(wanted: { imdbId: string; type?: string }[]) {
  const started = performance.now();
  const now = Date.now();
  const failures: string[] = [];
  const errors: string[] = [];
  const unresolved: string[] = [];
  const movies: z.infer<typeof movieSchema>[] = [];
  const series: z.infer<typeof seriesSchema>[] = [];
  let mismatched = 0;

  const attempt = async <T>(endpoint: string, run: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await run();
    } catch (error) {
      if (error instanceof z.ZodError) {
        failures.push(...error.issues.map((issue) => `${endpoint} ${issue.path.filter((key) => typeof key === 'string').join('.')} (${issue.code})`));
      } else {
        // Ids are stripped so that the message can be shared
        errors.push(`${endpoint}: ${(error instanceof Error ? error.message : String(error)).replace(/tt\d+|\/\d{2,}/g, '<id>')}`);
      }
    }
  };

  await inParallel(wanted, CONCURRENCY, async ({ imdbId, type }) => {
    const found = await attempt('find', () => findByImdbId(imdbId, { ...request, onPayload: capture(`find-${imdbId}`) }));
    if (!found) return void unresolved.push(`${type ?? 'unknown type'}: request failed`);
    const movieId = type === 'series' ? undefined : found.movie_results[0]?.id;
    const seriesId = type === 'movie' ? undefined : found.tv_results[0]?.id;
    const id = movieId ?? seriesId;
    if (!id) {
      const reason = found.tv_episode_results.length
        ? 'found as an episode'
        : found.movie_results.length || found.tv_results.length
          ? 'found as the other type'
          : 'not found';
      return void unresolved.push(`${type ?? 'unknown type'}: ${reason}`);
    }
    const kind = movieId ? 'movie' : 'tv';
    const options = (suffix: string) => ({ ...request, onPayload: capture(`${kind}-${id}${suffix}`) });
    const details = movieId
      ? await attempt('movie', () => fetchMovie(id, options('')))
      : await attempt('tv', () => fetchSeries(id, options('')));
    if (details) {
      if (details.external_ids.imdb_id !== imdbId) mismatched++;
      if ('title' in details) movies.push(details);
      else series.push(details);
    }
    const related: [string, () => Promise<unknown>][] = movieId
      ? [
          ['recommendations', () => fetchMovieRecommendations(id, options('-recommendations'))],
          ['similar', () => fetchSimilarMovies(id, options('-similar'))],
        ]
      : [
          ['recommendations', () => fetchSeriesRecommendations(id, options('-recommendations'))],
          ['similar', () => fetchSimilarSeries(id, options('-similar'))],
        ];
    for (const [name, run] of related) await attempt(`${kind} ${name}`, run);
  });

  const ids = new Set(wanted.map((title) => title.imdbId));
  const rated = new Map<string, number>();
  let rows = 0;
  for await (const row of readRatings(await fetchRatings())) {
    rows++;
    if (ids.has(row.tconst)) rated.set(row.tconst, row.numVotes);
  }

  console.log(`language: ${config.language} · region: ${config.region} · release regions: ${config.releaseRegions.join(', ')}`);
  console.log(`titles: ${wanted.length}`, tally(wanted.map((title) => title.type ?? 'unknown type')));
  console.log(`resolved: ${share(wanted.length - unresolved.length, wanted.length)}`);
  console.log(`unresolved: ${unresolved.length}`, tally(unresolved));
  console.log(`details parsed: ${movies.length} films, ${series.length} series`);
  console.log(`parse failures: ${failures.length}`);
  if (failures.length) console.log(tally(failures));
  console.log(`request errors: ${errors.length}`);
  if (errors.length) console.log(tally(errors));
  console.log(`imdb id differs in external_ids: ${mismatched}`);

  console.log(`with keywords, films: ${share(movies.filter((m) => m.keywords.keywords.length).length, movies.length)}`);
  console.log(`with keywords, series: ${share(series.filter((s) => s.keywords.results.length).length, series.length)}`);
  const missing = <T>(items: T[], fields: Record<string, (item: T) => boolean>) =>
    Object.fromEntries(Object.entries(fields).map(([field, empty]) => [field, items.filter(empty).length]));
  console.log(
    'films missing:',
    missing(movies, {
      overview: (m) => !m.overview,
      tagline: (m) => !m.tagline,
      genres: (m) => !m.genres.length,
      'origin country': (m) => !m.origin_country.length,
      'release date': (m) => !m.release_date,
      runtime: (m) => !m.runtime,
      cast: (m) => !m.credits.cast.length,
      director: (m) => !m.credits.crew.some((person) => person.job === 'Director'),
    }),
  );
  console.log(
    'series missing:',
    missing(series, {
      overview: (s) => !s.overview,
      tagline: (s) => !s.tagline,
      genres: (s) => !s.genres.length,
      'origin country': (s) => !s.origin_country.length,
      'first-air date': (s) => !s.first_air_date,
      'episode run time': (s) => !s.episode_run_time.some(Boolean),
      'run time of any kind': (s) => !s.episode_run_time.some(Boolean) && !s.last_episode_to_air?.runtime,
      cast: (s) => !s.aggregate_credits.cast.length,
      creator: (s) => !s.created_by.length,
      network: (s) => !s.networks.length,
      'season or episode count': (s) => !s.number_of_seasons || !s.number_of_episodes,
    }),
  );

  // SPEC §6.1
  const films = movies.map((movie) => {
    const homeDates = movie.release_dates.results
      .filter((entry) => config.releaseRegions.includes(entry.iso_3166_1))
      .flatMap((entry) => entry.release_dates)
      .filter((release) => HOME_RELEASE_TYPES.includes(release.type))
      .map((release) => Date.parse(release.release_date));
    const home = homeDates.length ? Math.min(...homeDates) : undefined;
    const fallback = movie.release_date
      ? Date.parse(movie.release_date) + FILM_HOME_WINDOW_DAYS * 86_400_000
      : undefined;
    const byDate = home !== undefined && home <= now;
    const byWindow = fallback !== undefined && fallback < now;
    return { home, fallback, byDate, byWindow };
  });
  const dated = films.filter((film) => film.home !== undefined);
  const undated = films.filter((film) => film.home === undefined);
  console.log(`films with a type 4, 5 or 6 date in the release regions: ${share(dated.length, films.length)}`);
  console.log(`  of those, dated in the future: ${dated.filter((film) => !film.byDate).length} (already past the window: ${dated.filter((film) => !film.byDate && film.byWindow).length})`);
  console.log(`films relying on the ${FILM_HOME_WINDOW_DAYS}-day fallback: ${share(undated.length, films.length)}`);
  console.log(`  watchable by the fallback: ${undated.filter((film) => film.byWindow).length}`);
  console.log(`  not yet watchable: ${undated.filter((film) => film.fallback !== undefined && !film.byWindow).length}`);
  console.log(`  no release date at all: ${undated.filter((film) => film.fallback === undefined).length}`);
  console.log(`films watchable at home: ${share(films.filter((film) => film.byDate || film.byWindow).length, films.length)}`);
  console.log(`series first aired on or before today: ${share(series.filter((s) => s.first_air_date && Date.parse(s.first_air_date) <= now).length, series.length)}`);

  console.log(`IMDb ratings rows: ${rows}`);
  console.log(`titles with an IMDb rating: ${share(rated.size, ids.size)}`);
  console.log(`  with fewer than 1000 votes: ${[...rated.values()].filter((votes) => votes < 1000).length}`);
  console.log(`seconds: ${((performance.now() - started) / 1000).toFixed(1)}`);
}

const list = (value: string) => value.split(',').map((item) => item.trim());

if (args.probe) {
  await probe(Number(args.probe));
} else if (args.record) {
  await record(list(args.record));
} else if (args.ids) {
  await coverage(list(args.ids).map((imdbId) => ({ imdbId })));
} else {
  const items = libraryItems();
  const titles = items.filter((item) => /^tt\d+$/.test(item._id));
  console.log(`library items: ${items.length}, without a tt id: ${items.length - titles.length}`);
  await coverage(titles.map((item) => ({ imdbId: item._id, type: item.type })));
}
