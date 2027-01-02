import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { loadSettings } from '../db/settings.js';
import { everyPlace, firstReleaseRegions, readByEarlier } from '../db/households.js';
import { FIRST_HOUSEHOLD, getDb, type HouseholdDb } from '../db/index.js';
import { notLatelyGone } from '../db/tmdb-data.js';
import { readCredits, readFavourites } from '../db/people.js';
import { jobRuns, libraryItems, titlePeople, titleRelated, titles, titleSources } from '../db/schema/index.js';
import { isWatched } from '../engine/naive.js';
import { isGuest } from '../engine/people.js';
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
  type personCreditsSchema,
  type seriesPageSchema,
} from '../sources/tmdb.js';
import {
  fetchDetails,
  isHttpStatus,
  OUTAGE_FAILURES,
  retrying,
  tmdbTurn,
  writeDetails,
} from './enrich.js';
import { loadLearnedPeople } from './learned-people.js';
import { isImdbId } from './library-row.js';
import { nobodyWatched } from '../engine/seen.js';
import { params } from '../engine/params.js';
import { dueForRefresh } from './tmdb-refresh.js';
import { readAudiences } from '../db/audiences.js';

// SPEC §4.2. A list page holds 20 titles, and TMDB serves at most 500 pages of a list
const POPULAR_PAGES = 500;
const TOP_RATED_PAGES = 500;
const RECENT_PAGES = 100;
const TRENDING_PAGES = 5;
const TOP_RATED_MIN_VOTES = 200;
const RECENT_DAYS = 365;
const BEST_ENGAGED_TITLES = 50;
const LEARNED_PEOPLE = 20;
const PERSON_TITLES = 30;
const PERSON_LOOKUPS = 60;
const FAR_BILLING = 10;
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

/**
 * Watched library titles not expanded since this job first ran, and for an invited household those not expanded at all:
 * it came long after that. One without a TMDB id waits for `enrich`.
 */
async function selectSeeds(db: HouseholdDb) {
  const firstRun = sql`(select min(${jobRuns.startedAt}) from ${jobRuns} where ${jobRuns.jobName} like 'expand %tmdb_related%')`;
  const rows = await db
    .select({
      // Drizzle cannot nest a whole view in a selection, so the fields `isWatched` reads are named
      item: {
        flaggedWatched: libraryItems.flaggedWatched,
        stremioType: libraryItems.stremioType,
        videoId: libraryItems.videoId,
        timesWatched: libraryItems.timesWatched,
        timeOffset: libraryItems.timeOffset,
        timeWatched: libraryItems.timeWatched,
        overallTimeWatched: libraryItems.overallTimeWatched,
        watched: libraryItems.watched,
      },
      imdbId: titles.imdbId,
      tmdbId: titles.tmdbId,
      type: titles.type,
    })
    .from(libraryItems)
    .innerJoin(titles, eq(titles.imdbId, libraryItems.titleId))
    .where(
      and(
        or(isNull(titles.expandedAt), db.household === FIRST_HOUSEHOLD ? lt(titles.expandedAt, firstRun) : undefined),
        isNotNull(titles.tmdbId),
      ),
    )
    .orderBy(titles.imdbId);
  const audiences = await readAudiences(db, rows.map(({ imdbId }) => imdbId));
  return rows.flatMap(({ item, tmdbId, ...seed }) =>
    isWatched(item) && !nobodyWatched({ audience: audiences.get(seed.imdbId) }) && tmdbId !== null ? [{ ...seed, tmdbId }] : [],
  );
}

/** Today's share of the titles expanded before, whose links are read again, watched still or not (SPEC §4.1). */
async function selectSeedsToRefresh(now: Date) {
  const read = await getDb()
    .select({
      imdbId: titles.imdbId,
      tmdbId: sql`${titles.tmdbId}`.mapWith(titles.tmdbId),
      type: titles.type,
      readAt: sql`${titles.expandedAt}`.mapWith(titles.expandedAt),
    })
    .from(titles)
    .where(and(isNotNull(titles.expandedAt), isNotNull(titles.tmdbId), notLatelyGone(titles.enrichFailedAt)))
    .orderBy(titles.imdbId);
  return dueForRefresh(read, params.tmdb_refresh_days, now);
}

/** The directors and creators of the best-engaged titles, each with the best title that names them. */
async function selectPeople(db: HouseholdDb) {
  const library = await db.select().from(libraryItems);
  const audiences = await readAudiences(db, library.map((item) => item.titleId));
  const best = library
    .filter((item) => isWatched(item) && !nobodyWatched({ audience: audiences.get(item.titleId) }))
    .sort(
      (a, b) =>
        b.timesWatched - a.timesWatched ||
        b.overallTimeWatched - a.overallTimeWatched ||
        a.titleId.localeCompare(b.titleId),
    )
    .slice(0, BEST_ENGAGED_TITLES)
    .map((item) => item.titleId);
  const credits = await db
    .select({ titleId: titlePeople.titleId, personId: titlePeople.personId })
    .from(titlePeople)
    .where(and(inArray(titlePeople.titleId, best), inArray(titlePeople.role, ['director', 'creator'])));
  const people = new Map<number, string>();
  for (const { titleId, personId } of credits.sort((a, b) => best.indexOf(a.titleId) - best.indexOf(b.titleId))) {
    if (!people.has(personId)) people.set(personId, titleId);
  }
  return people;
}

/** The named favourites and each viewer's strongest learned people, actors included. */
async function selectFavouredPeople(db: HouseholdDb, today: Date) {
  const named = await readFavourites(db);
  const learned = await loadLearnedPeople(db, today);
  return new Set([
    ...named.map(({ personId }) => personId),
    ...learned.flatMap(({ people }) => people.slice(0, LEARNED_PEOPLE).map(({ personId }) => personId)),
  ]);
}

const work = (credit: z.infer<typeof personCreditsSchema>['crew' | 'cast'][number]): Candidate => ({
  type: credit.media_type === 'movie' ? 'movie' : 'series',
  tmdbId: credit.id,
  name: credit.media_type === 'movie' ? credit.title : credit.name,
  popularity: credit.popularity,
});

const directs = ({ job }: { job: string }) => job === 'Director' || job === 'Creator';

/**
 * What a person acted in, directed or created, most votes first, each once. A part billed so far down that the
 * stored cast cannot hold it is left out.
 */
function bestKnownWork({ cast, crew }: z.infer<typeof personCreditsSchema>) {
  const billed = cast.filter(({ order }) => order === undefined || order < FAR_BILLING);
  const credits = [...billed, ...crew.filter(directs)].sort((a, b) => b.vote_count - a.vote_count || a.id - b.id);
  return [...new Map(credits.map((credit) => [pair(work(credit).type, credit.id), work(credit)])).values()];
}

/**
 * Grows the catalogue from the named sources of SPEC §4.2. A failed title or list is left for a later run. With
 * `only`, the `people` source reads those people alone, as favourites, for one a viewer has just named. `readers`: the
 * households whose people that source reads, in turn.
 */
export async function expand(
  db: HouseholdDb,
  wanted: Source[] = parseSources([]),
  client: typeof tmdb = tmdb,
  now = new Date(),
  only?: number[],
  readers: readonly HouseholdDb[] = [db],
) {
  const { TMDB_API_KEY: apiKey } = envSchema.pick({ TMDB_API_KEY: true }).parse(process.env);
  if (!apiKey) throw new Error('TMDB_API_KEY is not set: the expand job needs it to read titles');
  const { language } = await loadSettings(db);
  const firstRegions = await firstReleaseRegions();
  const request = { apiKey, language };

  const limit = retrying(tmdbTurn);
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

  const stored = await db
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

  type Accepts = (people: Awaited<ReturnType<typeof fetchDetails>>['people']) => boolean;

  /** Stores the candidate with its full details unless it is held already, or its people are not `accepts`ed. */
  async function store({ type, tmdbId, name, popularity }: Candidate, accepts?: Accepts) {
    const external = await api.fetchExternalIds(type, tmdbId, request).catch(notFound);
    const imdbId = external?.imdb_id;
    if (!imdbId || !isImdbId(imdbId)) return { added: false };
    if (storedIds.has(imdbId)) return { imdbId, added: false };
    const details = await fetchDetails(type, tmdbId, api, request, firstRegions).catch(notFound);
    if (!details) return { added: false };
    if (accepts && !accepts(details.people)) return { added: false, refused: true };
    const added = await db.transaction(async (tx) => {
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
  async function ensure(candidate: Candidate, accepts?: Accepts) {
    const key = pair(candidate.type, candidate.tmdbId);
    let added = false;
    let refused = false;
    let lookup = lookups.get(key);
    if (!lookup) {
      lookup = store(candidate, accepts).then(
        (result) => {
          added = result.added;
          refused = 'refused' in result;
          // Turned down for one person, it may still be taken for another or from a list
          if (accepts && !result.imdbId) lookups.delete(key);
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
    if (!imdbId) return { outcome: refused ? ('refused' as const) : ('skipped' as const) };
    return { imdbId, outcome: added ? ('added' as const) : ('known' as const) };
  }

  // Per source, what became of each TMDB entry it found: `failed` until one attempt succeeds
  const tallies = new Map(
    wanted.map((source) => [source, new Map<string, 'added' | 'known' | 'skipped' | 'refused' | 'failed'>()]),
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

  /** Whether the person is among the title's stored cast, directors or creators, a guest aside. */
  async function isAmong(personId: number, titleId: string) {
    const credits = await readCredits([titleId]);
    return credits.some((credit) => credit.personId === personId && !isGuest(credit));
  }

  /**
   * Stores the candidates and their `title_sources` rows. Returns the ids of those held, the seed left out. With
   * `personId`, only the titles that person is among are taken.
   */
  async function collect(source: Source, candidates: Candidate[], seedTitleId?: string, personId?: number) {
    const tally = tallies.get(source)!;
    const held: string[] = [];
    const accepts: Accepts | undefined =
      personId === undefined
        ? undefined
        : (people) => people.some((person) => person.id === personId && !isGuest(person));
    await Promise.all(
      candidates.map((candidate) => {
        const key = pair(candidate.type, candidate.tmdbId);
        if (!tally.has(key)) tally.set(key, 'failed');
        return attempt(key, async () => {
          const found = await ensure(candidate, accepts);
          const { imdbId } = found;
          const refused = personId !== undefined && imdbId !== undefined && !(await isAmong(personId, imdbId));
          // What one list or person could not take, another may
          const before = tally.get(key)!;
          if (before !== 'added' && before !== 'known') tally.set(key, refused ? 'refused' : found.outcome);
          if (!imdbId || imdbId === seedTitleId || refused) return;
          await db.insert(titleSources).values({ titleId: imdbId, source }).onConflictDoNothing();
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
      const seeds = await selectSeeds(db);
      const chosen = new Set(seeds.map(({ imdbId }) => imdbId));
      // Once a day for the catalogue, as `enrich` does
      const old = (await readByEarlier(db, 'expand tmdb_related')) ? [] : await selectSeedsToRefresh(now);
      const again = old.filter(({ imdbId }) => !chosen.has(imdbId));
      for (const { imdbId, tmdbId, type } of [...seeds, ...again]) {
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
          await db.transaction(async (tx) => {
            await tx.delete(titleRelated).where(eq(titleRelated.seedTitleId, imdbId));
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
      // What a list of films holds may depend on the region, so each region of a household is asked about once. A list of
      // series is the same for all
      const regions = new Set((await everyPlace()).map(({ region }) => region));
      for (const [list, depth, filmFilters, showFilters] of lists) {
        for (const region of regions) {
          await walk('tmdb_discover', `${list} films`, depth, (page) =>
            filmPage(api.discoverMovies(region, filmFilters, page, request)),
          );
        }
        await walk('tmdb_discover', `${list} series`, depth, (page) => showPage(api.discoverSeries(showFilters, page, request)));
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
      // First of all, and each person once however many households name them. Another household's failure is its own
      const makers = new Map<number, string>();
      const favoured = new Set(only);
      for (const reader of only ? [] : readers) {
        try {
          for (const [personId, seed] of await selectPeople(reader)) if (!makers.has(personId)) makers.set(personId, seed);
          for (const personId of await selectFavouredPeople(reader, now)) favoured.add(personId);
        } catch (error) {
          if (reader.household === db.household) throw error;
          console.error(`expand: the people of household ${reader.household} cannot be read: ${errorMessage(error)}`);
        }
      }
      for (const [personId, seedTitleId] of makers) {
        await attempt(`person ${personId}`, async () => {
          const { crew } = await api.fetchPersonCredits(personId, request);
          await collect('people', crew.filter(directs).map(work), seedTitleId);
        });
      }
      for (const personId of favoured) {
        await attempt(`person ${personId}`, async () => {
          const credits = await api.fetchPersonCredits(personId, request);
          const known = bestKnownWork(credits).slice(0, PERSON_LOOKUPS);
          // As many at a time as are still wanted, so that no title past the last one taken is looked up
          for (let next = 0, taken = 0; next < known.length && taken < PERSON_TITLES; ) {
            const batch = known.slice(next, next + PERSON_TITLES - taken);
            next += batch.length;
            taken += (await collect('people', batch, undefined, personId)).length;
          }
        });
      }
    },
  };

  for (const source of wanted) await run[source]();
  if (fatal) throw fatal;

  const total = { rowsRead: 0, rowsWritten: 0, rowsSkipped: 0 };
  for (const [source, tally] of tallies) {
    const counts = { added: 0, known: 0, skipped: 0, refused: 0, failed: 0 };
    for (const outcome of tally.values()) counts[outcome] += 1;
    console.log(
      `expand ${source}: ${tally.size} found, ${counts.added} added, ${counts.known} already known, ` +
        `${counts.skipped} skipped, ${counts.failed} failed` +
        (counts.refused ? `, ${counts.refused} without the person in the stored cast or crew` : ''),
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
