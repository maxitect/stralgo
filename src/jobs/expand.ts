import { setTimeout as sleep } from 'node:timers/promises';
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { loadConfig } from '../config.js';
import { getDb } from '../db/index.js';
import { jobRuns, libraryItems, titlePeople, titleRelated, titles, titleSources } from '../db/schema/index.js';
import { isWatched } from '../engine/naive.js';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';
import {
  discoverMovies,
  discoverSeries,
  fetchExternalIds,
  fetchMovie,
  fetchMovieRecommendations,
  fetchPersonCredits,
  fetchSeries,
  fetchSeriesRecommendations,
  fetchSimilarMovies,
  fetchSimilarSeries,
  fetchTrendingMovies,
  fetchTrendingSeries,
  type moviePageSchema,
  type seriesPageSchema,
} from '../sources/tmdb.js';
import { fetchDetails, isHttpStatus, REQUEST_INTERVAL_MS, throttle, writeDetails } from './enrich.js';
import { isImdbId } from './library-row.js';

// SPEC §4.2. A list page holds 20 titles, and TMDB serves at most 500 pages of a list
const POPULAR_PAGES = 500;
const TOP_RATED_PAGES = 500;
const RECENT_PAGES = 100;
const TRENDING_PAGES = 5;
const TOP_RATED_MIN_VOTES = 200;
const RECENT_DAYS = 365;
const BEST_ENGAGED_TITLES = 50;
const RETRY_DELAY_MS = 1000;
const OUTAGE_FAILURES = 50;
const MAX_FAILED_SHARE = 0.1;

const tmdb = {
  discoverMovies,
  discoverSeries,
  fetchExternalIds,
  fetchMovie,
  fetchMovieRecommendations,
  fetchPersonCredits,
  fetchSeries,
  fetchSeriesRecommendations,
  fetchSimilarMovies,
  fetchSimilarSeries,
  fetchTrendingMovies,
  fetchTrendingSeries,
};

/** In the order they run: each builds on what the ones before it stored. */
const sourceSchema = z.enum(['tmdb_related', 'tmdb_discover', 'tmdb_trending', 'people']);
type Source = z.infer<typeof sourceSchema>;

/** The sources named in the job's arguments, in running order. With none, `tmdb_related`. */
export function parseSources(args: string[]): Source[] {
  const asked = new Set(args.map((arg) => sourceSchema.parse(arg)));
  return asked.size ? sourceSchema.options.filter((source) => asked.has(source)) : ['tmdb_related'];
}

type Title = typeof titles.$inferSelect;
type Candidate = Pick<Title, 'type' | 'name' | 'popularity'> & { tmdbId: number };

const pair = (type: Title['type'], tmdbId: number) => `${type} ${tmdbId}`;

const films = (results: z.infer<typeof moviePageSchema>['results']): Candidate[] =>
  results.map(({ id, title, popularity }) => ({ type: 'movie', tmdbId: id, name: title, popularity }));

const shows = (results: z.infer<typeof seriesPageSchema>['results']): Candidate[] =>
  results.map(({ id, name, popularity }) => ({ type: 'series', tmdbId: id, name, popularity }));

/** Watched library titles not expanded since this job first ran. One without a TMDB id waits for `enrich`. */
async function selectSeeds() {
  const firstRun = sql`(select min(${jobRuns.startedAt}) from ${jobRuns} where ${jobRuns.jobName} like 'expand %tmdb_related%')`;
  const rows = await getDb()
    .select({
      // Drizzle cannot nest a whole view in a selection, so the fields `isWatched` reads are named
      item: {
        flaggedWatched: libraryItems.flaggedWatched,
        stremioType: libraryItems.stremioType,
        videoId: libraryItems.videoId,
      },
      imdbId: titles.imdbId,
      tmdbId: titles.tmdbId,
      type: titles.type,
    })
    .from(libraryItems)
    .innerJoin(titles, eq(titles.imdbId, libraryItems.titleId))
    .where(and(or(isNull(titles.expandedAt), lt(titles.expandedAt, firstRun)), isNotNull(titles.tmdbId)))
    .orderBy(titles.imdbId);
  return rows.flatMap(({ item, tmdbId, ...seed }) => (isWatched(item) && tmdbId !== null ? [{ ...seed, tmdbId }] : []));
}

/** The directors and creators of the best-engaged titles, each with the best title that names them. */
async function selectPeople() {
  const library = await getDb().select().from(libraryItems);
  const best = library
    .filter(isWatched)
    .sort(
      (a, b) =>
        b.timesWatched - a.timesWatched ||
        b.overallTimeWatched - a.overallTimeWatched ||
        a.titleId.localeCompare(b.titleId),
    )
    .slice(0, BEST_ENGAGED_TITLES)
    .map((item) => item.titleId);
  const credits = await getDb()
    .select({ titleId: titlePeople.titleId, personId: titlePeople.personId })
    .from(titlePeople)
    .where(and(inArray(titlePeople.titleId, best), inArray(titlePeople.role, ['director', 'creator'])));
  const people = new Map<number, string>();
  for (const { titleId, personId } of credits.sort((a, b) => best.indexOf(a.titleId) - best.indexOf(b.titleId))) {
    if (!people.has(personId)) people.set(personId, titleId);
  }
  return people;
}

/** Grows the catalogue from the named sources of SPEC §4.2. A failed title or list is left for a later run. */
export async function expand(wanted: Source[] = parseSources([]), client: typeof tmdb = tmdb, now = new Date()) {
  const { TMDB_API_KEY: apiKey } = envSchema.pick({ TMDB_API_KEY: true }).parse(process.env);
  if (!apiKey) throw new Error('TMDB_API_KEY is not set: the expand job needs it to read titles');
  const { language, region } = loadConfig();
  const request = { apiKey, language };

  const wait = throttle(REQUEST_INTERVAL_MS);
  const limit =
    <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      await wait();
      try {
        return await call(...args);
      } catch (error) {
        // TMDB would refuse the same request again
        if (/HTTP 4\d\d$/.test(errorMessage(error))) throw error;
        await sleep(RETRY_DELAY_MS);
        await wait();
        return call(...args);
      }
    };
  const api: typeof tmdb = {
    discoverMovies: limit(client.discoverMovies),
    discoverSeries: limit(client.discoverSeries),
    fetchExternalIds: limit(client.fetchExternalIds),
    fetchMovie: limit(client.fetchMovie),
    fetchMovieRecommendations: limit(client.fetchMovieRecommendations),
    fetchPersonCredits: limit(client.fetchPersonCredits),
    fetchSeries: limit(client.fetchSeries),
    fetchSeriesRecommendations: limit(client.fetchSeriesRecommendations),
    fetchSimilarMovies: limit(client.fetchSimilarMovies),
    fetchSimilarSeries: limit(client.fetchSimilarSeries),
    fetchTrendingMovies: limit(client.fetchTrendingMovies),
    fetchTrendingSeries: limit(client.fetchTrendingSeries),
  };

  const stored = await getDb()
    .select({ imdbId: titles.imdbId, tmdbId: titles.tmdbId, type: titles.type })
    .from(titles);
  const storedIds = new Set(stored.map((title) => title.imdbId));
  // By (type, TMDB id): films and series are numbered separately
  const lookups = new Map<string, Promise<string | undefined>>(
    stored.flatMap(({ imdbId, tmdbId, type }) =>
      tmdbId === null ? [] : [[pair(type, tmdbId), Promise.resolve(imdbId)]],
    ),
  );

  const notFound = (error: unknown) => {
    if (isHttpStatus(error, 404)) return undefined;
    throw error;
  };

  /** Stores the candidate with its full details unless it is held already. */
  async function store({ type, tmdbId, name, popularity }: Candidate) {
    const external = await api.fetchExternalIds(type, tmdbId, request).catch(notFound);
    const imdbId = external?.imdb_id;
    if (!imdbId || !isImdbId(imdbId)) return { added: false };
    if (storedIds.has(imdbId)) return { imdbId, added: false };
    const details = await fetchDetails(type, tmdbId, api, request).catch(notFound);
    if (!details) return { added: false };
    const added = await getDb().transaction(async (tx) => {
      const inserted = await tx
        .insert(titles)
        .values({ imdbId, tmdbId, type, name, popularity })
        .onConflictDoNothing()
        .returning({ id: titles.imdbId });
      if (inserted.length) await writeDetails(tx, imdbId, type, tmdbId, details);
      return inserted.length > 0;
    });
    storedIds.add(imdbId);
    return { imdbId, added };
  }

  /** `store`, fetching each TMDB entry once however many lists name it. No IMDb id means `skipped`. */
  async function ensure(candidate: Candidate) {
    const key = pair(candidate.type, candidate.tmdbId);
    let added = false;
    let lookup = lookups.get(key);
    if (!lookup) {
      lookup = store(candidate).then(
        (result) => {
          added = result.added;
          return result.imdbId;
        },
        (error: unknown) => {
          lookups.delete(key);
          throw error;
        },
      );
      lookups.set(key, lookup);
    }
    const imdbId = await lookup;
    if (!imdbId) return { outcome: 'skipped' as const };
    return { imdbId, outcome: added ? ('added' as const) : ('known' as const) };
  }

  // Per source, what became of each TMDB entry it found: `failed` until one attempt succeeds
  const tallies = new Map(
    wanted.map((source) => [source, new Map<string, 'added' | 'known' | 'skipped' | 'failed'>()]),
  );
  const failures: unknown[] = [];
  let attempts = 0;
  let failedInARow = 0;
  let fatal: unknown;
  const attempt = async (label: string, work: () => Promise<void>) => {
    if (fatal) throw fatal;
    attempts += 1;
    try {
      await work();
      failedInARow = 0;
    } catch (error) {
      failedInARow += 1;
      // Nothing more can succeed with a rejected key or during an outage, so the job fails at once
      if (isHttpStatus(error, 401) || failedInARow >= OUTAGE_FAILURES) fatal ??= error;
      failures.push(error);
      console.warn(`expand: ${label} failed: ${errorMessage(error)}`);
    }
  };

  /** Stores the candidates and their `title_sources` rows. Returns the ids of those held, the seed left out. */
  async function collect(source: Source, candidates: Candidate[], seedTitleId?: string) {
    const tally = tallies.get(source)!;
    const held: string[] = [];
    await Promise.all(
      candidates.map((candidate) => {
        const key = pair(candidate.type, candidate.tmdbId);
        if (!tally.has(key)) tally.set(key, 'failed');
        return attempt(key, async () => {
          const { imdbId, outcome } = await ensure(candidate);
          if (tally.get(key) === 'failed') tally.set(key, outcome);
          if (!imdbId || imdbId === seedTitleId) return;
          await getDb().insert(titleSources).values({ titleId: imdbId, source, seedTitleId }).onConflictDoNothing();
          held.push(imdbId);
        });
      }),
    );
    if (fatal) throw fatal;
    return held;
  }

  /** Collects a list page by page, as deep as `depth` and as far as TMDB has it. */
  async function walk(
    source: Source,
    label: string,
    depth: number,
    fetchPage: (page: number) => Promise<{ total_pages: number; candidates: Candidate[] }>,
  ) {
    let last = depth;
    for (let page = 1; page <= Math.min(depth, last); page++) {
      await attempt(`${label} page ${page}`, async () => {
        const { total_pages: total, candidates } = await fetchPage(page);
        last = total;
        await collect(source, candidates);
      });
    }
  }

  const filmPage = async (response: Promise<z.infer<typeof moviePageSchema>>) => {
    const { total_pages, results } = await response;
    return { total_pages, candidates: films(results) };
  };
  const showPage = async (response: Promise<z.infer<typeof seriesPageSchema>>) => {
    const { total_pages, results } = await response;
    return { total_pages, candidates: shows(results) };
  };

  const run: Record<Source, () => Promise<void>> = {
    async tmdb_related() {
      for (const { imdbId, tmdbId, type } of await selectSeeds()) {
        const before = failures.length;
        await attempt(imdbId, async () => {
          // TMDB relates films to films and series to series
          const related =
            type === 'movie'
              ? films((await api.fetchMovieRecommendations(tmdbId, request)).results)
              : shows((await api.fetchSeriesRecommendations(tmdbId, request)).results);
          const similar =
            type === 'movie'
              ? films((await api.fetchSimilarMovies(tmdbId, request)).results)
              : shows((await api.fetchSimilarSeries(tmdbId, request)).results);
          // Only recommendations are linked: the naive ranking counts links (SPEC §4.2)
          const linked = await collect('tmdb_related', related, imdbId);
          await collect('tmdb_related', similar, imdbId);
          if (failures.length > before) return;
          await getDb().transaction(async (tx) => {
            if (linked.length) {
              await tx
                .insert(titleRelated)
                .values(linked.map((titleId) => ({ seedTitleId: imdbId, titleId })))
                .onConflictDoNothing();
            }
            await tx.update(titles).set({ expandedAt: sql`now()` }).where(eq(titles.imdbId, imdbId));
          });
        });
      }
    },

    async tmdb_discover() {
      const day = (date: Date) => date.toISOString().slice(0, 10);
      const since = day(new Date(now.getTime() - RECENT_DAYS * 86_400_000));
      const popular = { sort_by: 'popularity.desc' };
      const topRated = { sort_by: 'vote_average.desc', 'vote_count.gte': String(TOP_RATED_MIN_VOTES) };
      const lists = [
        ['popular', POPULAR_PAGES, popular, popular],
        ['top-rated', TOP_RATED_PAGES, topRated, topRated],
        [
          'recent',
          RECENT_PAGES,
          { ...popular, 'release_date.gte': since, 'release_date.lte': day(now) },
          { ...popular, 'first_air_date.gte': since, 'first_air_date.lte': day(now) },
        ],
      ] as const;
      for (const [list, depth, filmFilters, showFilters] of lists) {
        await walk('tmdb_discover', `${list} films`, depth, (page) =>
          filmPage(api.discoverMovies(region, filmFilters, page, request)),
        );
        await walk('tmdb_discover', `${list} series`, depth, (page) =>
          showPage(api.discoverSeries(region, showFilters, page, request)),
        );
      }
    },

    async tmdb_trending() {
      await walk('tmdb_trending', 'trending films', TRENDING_PAGES, (page) =>
        filmPage(api.fetchTrendingMovies(page, request)),
      );
      await walk('tmdb_trending', 'trending series', TRENDING_PAGES, (page) =>
        showPage(api.fetchTrendingSeries(page, request)),
      );
    },

    async people() {
      for (const [personId, seedTitleId] of await selectPeople()) {
        await attempt(`person ${personId}`, async () => {
          const { crew } = await api.fetchPersonCredits(personId, request);
          const work = crew
            .filter(({ job }) => job === 'Director' || job === 'Creator')
            .map((credit): Candidate => ({
              type: credit.media_type === 'movie' ? 'movie' : 'series',
              tmdbId: credit.id,
              name: credit.media_type === 'movie' ? credit.title : credit.name,
              popularity: credit.popularity,
            }));
          await collect('people', work, seedTitleId);
        });
      }
    },
  };

  for (const source of wanted) await run[source]();
  if (fatal) throw fatal;

  const total = { rowsRead: 0, rowsWritten: 0, rowsSkipped: 0 };
  for (const [source, tally] of tallies) {
    const counts = { added: 0, known: 0, skipped: 0, failed: 0 };
    for (const outcome of tally.values()) counts[outcome] += 1;
    console.log(
      `expand ${source}: ${tally.size} found, ${counts.added} added, ${counts.known} already known, ` +
        `${counts.skipped} skipped, ${counts.failed} failed`,
    );
    total.rowsRead += tally.size;
    total.rowsWritten += counts.added;
    total.rowsSkipped += counts.skipped;
  }
  if (failures.length) {
    const summary = `${failures.length} of ${attempts} titles and lists failed, first: ${errorMessage(failures[0])}`;
    if (failures.length > 1 && failures.length > attempts * MAX_FAILED_SHARE) throw new Error(summary);
    console.warn(`expand: ${summary}`);
  }
  return total;
}
