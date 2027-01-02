import { setTimeout as sleep } from 'node:timers/promises';
import { and, eq, exists, isNotNull, isNull, lt, not, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { keepJudgement } from '../db/categories.js';
import { withoutHomeRelease, writeHomeReleases } from '../db/home-releases.js';
import { loadSettings } from '../db/settings.js';
import { everyPlace, firstReleaseRegions, readByEarlier } from '../db/households.js';
import { getDb, type HouseholdDb, type Queries } from '../db/index.js';
import {
  collections,
  companies,
  genres,
  keywords,
  libraryItems,
  networks,
  people,
  seriesEpisodes,
  titleCompanies,
  titleCountries,
  titleGenres,
  titleKeywords,
  titleNetworks,
  titlePeople,
  titles,
} from '../db/schema/index.js';
import { dropUnusedNames, forgetDroppedEpisodes, forgetGoneTitles, notLatelyGone } from '../db/tmdb-data.js';
import { params } from '../engine/params.js';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';
import { fetchSeriesMeta } from '../sources/stremio.js';
import {
  fetchExternalIds,
  fetchMovie,
  fetchReleaseDates,
  fetchSeasonList,
  fetchSeasons,
  fetchSeries,
  findByImdbId,
  homeReleaseDate,
  homeReleases,
  searchSeries,
} from '../sources/tmdb.js';
import { toEpisodeRows } from './episode-rows.js';
import { findRest } from './split-series.js';
import { dueForRefresh } from './tmdb-refresh.js';

const MAX_TITLES = 2000;
const CONCURRENCY = 8;
// TMDB let about 47 requests a second through (spike S3)
const REQUEST_INTERVAL_MS = 25;
const CAST_SIZE = 5;
const RECHECK_DAYS = 7;
const RETRY_DELAY_MS = 1000;
export const OUTAGE_FAILURES = 50;

const tmdb = {
  findByImdbId,
  fetchMovie,
  fetchSeries,
  fetchSeasonList,
  fetchSeasons,
  fetchReleaseDates,
  searchSeries,
  fetchExternalIds,
  fetchSeriesMeta,
};

type Title = Pick<typeof titles.$inferSelect, 'imdbId' | 'tmdbId' | 'type'>;
type Request = Parameters<typeof findByImdbId>[1];
type Entity = Pick<typeof people.$inferSelect, 'id' | 'name'>;
type Credited = Entity & { profile_path?: string | null };
type Person = Credited & Pick<typeof titlePeople.$inferSelect, 'role' | 'billingOrder'>;
function throttle(intervalMs: number) {
  let next = 0;
  return async () => {
    const at = Math.max(Date.now(), next);
    next = at + intervalMs;
    await sleep(Math.max(0, at - Date.now()));
  };
}

/** One for the process: a page's job runs beside a chain, and TMDB counts the two together. */
export const tmdbTurn = throttle(REQUEST_INTERVAL_MS);

/** Throttles each call and tries it once more, unless TMDB would refuse the same request again. */
export const retrying =
  (wait: () => Promise<void>) =>
  <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
  async (...args: A) => {
    await wait();
    try {
      return await call(...args);
    } catch (error) {
      if (/HTTP 4\d\d$/.test(errorMessage(error))) throw error;
      await sleep(RETRY_DELAY_MS);
      await wait();
      return call(...args);
    }
  };

/** One row per key, in key order so that concurrent transactions lock shared rows in the same order. */
const unique = <T>(rows: T[], key: (row: T) => number | string): T[] =>
  [...new Map(rows.map((row) => [key(row), row]))].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row);

const byId = <T extends Entity>(rows: T[]) => unique(rows, (row) => row.id);

const topBilled = (cast: (Credited & { order: number })[]): Person[] => {
  const billed = new Map<number, Person>();
  for (const { id, name, profile_path, order } of [...cast].sort((a, b) => a.order - b.order)) {
    if (billed.size < CAST_SIZE && !billed.has(id)) billed.set(id, { id, name, profile_path, role: 'cast', billingOrder: order });
  }
  return [...billed.values()];
};

/** The type TMDB lists wins; the current one only breaks a tie (SPEC §4.1). */
async function resolve(title: Title, client: typeof tmdb, request: Request) {
  if (title.tmdbId !== null) return { type: title.type, tmdbId: title.tmdbId };
  const found = await client.findByImdbId(title.imdbId, request);
  const matches = { movie: found.movie_results[0], series: found.tv_results[0] };
  const type = matches[title.type] ? title.type : title.type === 'movie' ? 'series' : 'movie';
  const match = matches[type];
  return match && { type, tmdbId: match.id };
}

/** `firstRegions`, by `firstReleaseRegions`: what `titles.home_release_date` goes by until it is dropped. */
export async function fetchDetails(
  type: Title['type'],
  tmdbId: number,
  client: Pick<typeof tmdb, 'fetchMovie' | 'fetchSeries'>,
  request: Request,
  firstRegions: readonly string[],
) {
  if (type === 'movie') {
    const movie = await client.fetchMovie(tmdbId, request);
    const directors = movie.credits.crew
      .filter((member) => member.job === 'Director')
      .map(({ id, name, profile_path }): Person => ({ id, name, profile_path, role: 'director', billingOrder: null }));
    const releases = homeReleases(movie.release_dates);
    return {
      shared: movie,
      scalars: {
        name: movie.title,
        releaseDate: movie.release_date,
        runtime: movie.runtime || null,
        homeReleaseDate: homeReleaseDate(releases, firstRegions),
        homeReleaseCheckedAt: sql`now()`,
        homeReleasesReadAt: sql`now()`,
      },
      homeReleases: releases,
      keywords: movie.keywords.keywords,
      people: [...topBilled(movie.credits.cast), ...directors],
      networks: [],
      production: { collection: movie.belongs_to_collection, companies: movie.production_companies },
    };
  }
  const series = await client.fetchSeries(tmdbId, request);
  const creators = series.created_by.map(
    ({ id, name, profile_path }): Person => ({ id, name, profile_path, role: 'creator', billingOrder: null }),
  );
  return {
    shared: series,
    scalars: {
      name: series.name,
      releaseDate: series.first_air_date,
      runtime: series.episode_run_time[0] || series.last_episode_to_air?.runtime || null,
      homeReleaseDate: null,
      homeReleaseCheckedAt: null,
      homeReleasesReadAt: null,
    },
    homeReleases: [],
    keywords: series.keywords.results,
    people: [...topBilled(series.aggregate_credits.cast), ...creators],
    networks: series.networks,
    production: { collection: null, companies: series.production_companies },
  };
}

async function upsertNames(
  tx: Queries,
  table: typeof collections | typeof companies | typeof genres | typeof keywords | typeof networks,
  rows: Entity[],
) {
  if (!rows.length) return;
  await tx
    .insert(table)
    .values(byId(rows).map(({ id, name }) => ({ id, name })))
    .onConflictDoUpdate({
      target: table.id,
      set: { name: sql`excluded.name` },
      setWhere: sql`${table.name} is distinct from excluded.name`,
    });
}

/** As `upsertNames`, keeping each portrait the credits name. A reply that names none leaves what is stored. */
async function upsertPeople(tx: Queries, rows: Credited[]) {
  if (!rows.length) return;
  await tx
    .insert(people)
    .values(
      byId(rows).map(({ id, name, profile_path }) => ({
        id,
        name,
        profilePath: profile_path ?? null,
        profileFetchedAt: profile_path === undefined ? null : sql`now()`,
      })),
    )
    .onConflictDoUpdate({
      target: people.id,
      set: {
        name: sql`excluded.name`,
        profilePath: sql`case when excluded.profile_fetched_at is null then ${people.profilePath} else excluded.profile_path end`,
        profileFetchedAt: sql`coalesce(excluded.profile_fetched_at, ${people.profileFetchedAt})`,
      },
      setWhere: sql`${people.name} is distinct from excluded.name or excluded.profile_fetched_at is not null`,
    });
}

/** Replaces the title's film series and production companies within the caller's transaction. */
export async function writeProduction(
  tx: Queries,
  imdbId: string,
  production: Awaited<ReturnType<typeof fetchDetails>>['production'],
) {
  await upsertNames(tx, collections, production.collection ? [production.collection] : []);
  await upsertNames(tx, companies, production.companies);
  await tx
    .update(titles)
    .set({ collectionId: production.collection?.id ?? null, productionFetchedAt: sql`now()` })
    .where(eq(titles.imdbId, imdbId));
  await tx.delete(titleCompanies).where(eq(titleCompanies.titleId, imdbId));
  if (production.companies.length) {
    await tx
      .insert(titleCompanies)
      .values(byId(production.companies).map(({ id }) => ({ titleId: imdbId, companyId: id })));
  }
}

/** Replaces the title's details and links within the caller's transaction. */
export async function writeDetails(
  tx: Queries,
  imdbId: string,
  type: Title['type'],
  tmdbId: number,
  details: Awaited<ReturnType<typeof fetchDetails>>,
) {
  const { shared, scalars } = details;
  await keepJudgement(tx, imdbId, { overview: shared.overview || null, genreIds: byId(shared.genres).map(({ id }) => id) });
  await tx
    .update(titles)
    .set({
      ...scalars,
      type,
      tmdbId,
      originalLanguage: shared.original_language,
      overview: shared.overview || null,
      tagline: shared.tagline || null,
      tmdbVoteAverage: shared.vote_count ? shared.vote_average : null,
      popularity: shared.popularity,
      enrichedAt: sql`now()`,
      enrichFailedAt: null,
    })
    .where(eq(titles.imdbId, imdbId));
  await writeProduction(tx, imdbId, details.production);
  await writeHomeReleases(tx, imdbId, details.homeReleases);

  for (const table of [titleGenres, titleKeywords, titlePeople, titleNetworks, titleCountries]) {
    await tx.delete(table).where(eq(table.titleId, imdbId));
  }

  await upsertNames(tx, genres, shared.genres);
  await upsertNames(tx, keywords, details.keywords);
  await upsertPeople(tx, details.people);
  await upsertNames(tx, networks, details.networks);

  if (shared.genres.length) {
    await tx.insert(titleGenres).values(byId(shared.genres).map(({ id }) => ({ titleId: imdbId, genreId: id })));
  }
  if (details.keywords.length) {
    await tx
      .insert(titleKeywords)
      .values(byId(details.keywords).map(({ id }) => ({ titleId: imdbId, keywordId: id })));
  }
  if (details.people.length) {
    await tx
      .insert(titlePeople)
      .values(
        unique(details.people, (person) => `${person.id} ${person.role}`).map(({ id, role, billingOrder }) => ({
          titleId: imdbId,
          personId: id,
          role,
          billingOrder,
        })),
      );
  }
  if (details.networks.length) {
    await tx
      .insert(titleNetworks)
      .values(byId(details.networks).map(({ id }) => ({ titleId: imdbId, networkId: id })));
  }
  if (shared.origin_country.length) {
    await tx
      .insert(titleCountries)
      .values([...new Set(shared.origin_country)].map((countryCode) => ({ titleId: imdbId, countryCode })));
  }
}

const markFailed = (imdbId: string) =>
  getDb()
    .update(titles)
    .set({ enrichFailedAt: sql`now()` })
    .where(eq(titles.imdbId, imdbId));

export const isHttpStatus = (error: unknown, status: number) => errorMessage(error).endsWith(`HTTP ${status}`);

async function enrichTitle(
  title: Title,
  client: typeof tmdb,
  request: Request,
  firstRegions: readonly string[],
): Promise<'enriched' | 'unresolved' | 'failed'> {
  const read = async (found: Awaited<ReturnType<typeof resolve>>) =>
    found &&
    (await fetchDetails(found.type, found.tmdbId, client, request, firstRegions).catch((error: unknown) => {
      if (isHttpStatus(error, 404)) return undefined;
      throw error;
    }));
  let resolved = await resolve(title, client, request);
  let details = await read(resolved);
  // TMDB may hold it under another id by now, as when two entries were made one
  if (!details && title.tmdbId !== null) {
    const moved = await resolve({ ...title, tmdbId: null }, client, request);
    if (moved && (moved.tmdbId !== title.tmdbId || moved.type !== title.type)) {
      resolved = moved;
      details = await read(moved);
    }
  }
  if (!resolved || !details) {
    await markFailed(title.imdbId);
    return 'unresolved';
  }
  const { type, tmdbId } = resolved;
  try {
    await getDb().transaction((tx) => writeDetails(tx, title.imdbId, type, tmdbId, details));
  } catch (error) {
    if (!errorMessage(error).includes('titles_type_tmdb_id_unique')) throw error;
    // The first title keeps the pair; this one waits a week like an unresolved one
    await markFailed(title.imdbId);
    console.warn(`enrich: ${title.imdbId} failed: TMDB ${type} ${tmdbId} is already held by another title`);
    return 'failed';
  }
  return 'enriched';
}

/** Never enriched. A failed title is retried weekly. */
const selectPending = (limit: number) =>
  getDb()
    .select({ imdbId: titles.imdbId, tmdbId: titles.tmdbId, type: titles.type })
    .from(titles)
    .where(and(notLatelyGone(titles.enrichFailedAt), isNull(titles.enrichedAt)))
    .orderBy(titles.imdbId)
    .limit(limit);

/** Today's share of the titles enriched before, those released in the last year or not out yet in rounds of their own. */
async function selectRefresh(now: Date) {
  const read = await getDb()
    .select({
      imdbId: titles.imdbId,
      tmdbId: titles.tmdbId,
      type: titles.type,
      readAt: sql`${titles.enrichedAt}`.mapWith(titles.enrichedAt),
      recent: sql<boolean>`coalesce(${titles.releaseDate} >= current_date - interval '1 year', false)`,
    })
    .from(titles)
    .where(and(notLatelyGone(titles.enrichFailedAt), isNotNull(titles.enrichedAt)))
    .orderBy(titles.imdbId);
  return [
    ...dueForRefresh(read.filter(({ recent }) => recent), params.tmdb_recent_refresh_days, now),
    ...dueForRefresh(read.filter(({ recent }) => !recent), params.tmdb_refresh_days, now),
  ];
}

/** Films young enough for their home release to matter: older ones are watchable and no longer fresh (SPEC §6.1). */
const inBackfillWindow = and(
  eq(titles.type, 'movie'),
  sql`${titles.releaseDate} >= current_date - ${params.fresh_zero_days}::int`,
);

/**
 * Young films whose releases by country were never read, and those out for less than `film_home_window_days`, read over a
 * week ago, of which a household still has no date in its release regions.
 */
const selectUnchecked = (households: readonly (readonly string[])[]) =>
  getDb()
    .select({ imdbId: titles.imdbId, tmdbId: titles.tmdbId })
    .from(titles)
    .where(
      and(
        inBackfillWindow,
        isNotNull(titles.tmdbId),
        isNotNull(titles.enrichedAt),
        notLatelyGone(titles.enrichFailedAt),
        or(
          isNull(titles.homeReleasesReadAt),
          and(
            or(sql`false`, ...households.map(withoutHomeRelease)),
            sql`${titles.releaseDate} >= current_date - ${params.film_home_window_days}::int`,
            lt(titles.homeReleasesReadAt, sql`now() - ${`${RECHECK_DAYS} days`}::interval`),
          ),
        ),
      ),
    )
    .orderBy(titles.imdbId);

/** Fills the home releases of films that are due. A title that fails is asked again on the next run. */
async function checkHomeReleases(client: typeof tmdb, request: Request, firstRegions: readonly string[]) {
  const due = await selectUnchecked((await everyPlace()).map((place) => place.releaseRegions));
  const counts = { checked: 0, failed: 0 };
  const queue = due.values();
  let failedInARow = 0;
  let fatal: unknown;
  const worker = async () => {
    for (const { imdbId, tmdbId } of queue) {
      if (fatal) return;
      try {
        const reply = await client.fetchReleaseDates(tmdbId!, request).catch((error: unknown) => {
          if (isHttpStatus(error, 404)) return undefined;
          throw error;
        });
        // One that TMDB no longer has keeps its dates, and is asked about weekly as for its details
        if (!reply) await markFailed(imdbId);
        else {
          const releases = homeReleases(reply);
          await getDb().transaction(async (tx) => {
            await tx
              .update(titles)
              .set({ homeReleaseDate: homeReleaseDate(releases, firstRegions), homeReleaseCheckedAt: sql`now()`, homeReleasesReadAt: sql`now()` })
              .where(eq(titles.imdbId, imdbId));
            await writeHomeReleases(tx, imdbId, releases);
          });
        }
        failedInARow = 0;
        counts.checked += 1;
      } catch (error) {
        // A response that does not parse is an answer, so it is no sign of an outage
        failedInARow = error instanceof z.ZodError ? 0 : failedInARow + 1;
        // Nothing more can succeed with a rejected key or during an outage, so the job fails
        if (isHttpStatus(error, 401) || failedInARow >= OUTAGE_FAILURES) fatal ??= error;
        counts.failed += 1;
        console.warn(`enrich: ${imdbId} release dates failed: ${errorMessage(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (fatal) throw fatal;
  console.log(`enrich: ${due.length} films due a release date check, ${counts.checked} checked, ${counts.failed} failed`);
}

/**
 * Every series in the library, removed items included, or with episodes stored, that TMDB can be asked about. `readToday`:
 * those with episodes were read for another household, so only the library's without any.
 */
const selectSeriesWithEpisodes = (db: HouseholdDb, readToday: boolean) =>
  db
    .select({ imdbId: titles.imdbId, tmdbId: titles.tmdbId, name: titles.name })
    .from(titles)
    .where(
      and(
        eq(titles.type, 'series'),
        isNotNull(titles.tmdbId),
        readToday
          ? and(inLibrary(db), not(withEpisodes(db)))
          : or(inLibrary(db), withEpisodes(db)),
      ),
    )
    .orderBy(titles.imdbId);

const inLibrary = (db: HouseholdDb) => exists(db.select({ one: sql`1` }).from(libraryItems).where(eq(libraryItems.titleId, titles.imdbId)));
const withEpisodes = (db: HouseholdDb) => exists(db.select({ one: sql`1` }).from(seriesEpisodes).where(eq(seriesEpisodes.titleId, titles.imdbId)));

/** Adds new episodes and changed air dates. An unchanged episode gets a new day of reading once its own is old. */
export async function saveEpisodes(rows: (typeof seriesEpisodes.$inferInsert)[]) {
  if (!rows.length) return [];
  return getDb()
    .insert(seriesEpisodes)
    .values(rows)
    .onConflictDoUpdate({
      target: [seriesEpisodes.titleId, seriesEpisodes.seasonNumber, seriesEpisodes.episodeNumber],
      set: { airDate: sql`excluded.air_date`, readAt: sql`now()` },
      setWhere: sql`${seriesEpisodes.airDate} is distinct from excluded.air_date
        or ${seriesEpisodes.readAt} < now() - make_interval(days => ${params.tmdb_recent_refresh_days})`,
    })
    .returning({
      added: sql<boolean>`old.title_id is null`,
      changed: sql<boolean>`old.air_date is distinct from new.air_date`,
    });
}

/**
 * Refreshes the episode list of every library series, and of any other that has one (SPEC §10.4). A failed request or a response that does not parse
 * leaves that series as it is for the next run.
 */
async function refreshEpisodes(db: HouseholdDb, client: typeof tmdb, request: Request, readToday: boolean) {
  const series = await selectSeriesWithEpisodes(db, readToday);
  const counts = { episodesAdded: 0, episodesUpdated: 0 };
  const save = async (rows: Parameters<typeof saveEpisodes>[0]) => {
    const written = await saveEpisodes(rows);
    const added = written.filter((row) => row.added).length;
    counts.episodesAdded += added;
    counts.episodesUpdated += written.filter((row) => !row.added && row.changed).length;
  };
  for (const { imdbId, tmdbId, name } of series) {
    try {
      const { seasons } = await client.fetchSeasonList(tmdbId!, request);
      const numbers = seasons.map((season) => season.season_number);
      await save(toEpisodeRows(imdbId, await client.fetchSeasons(tmdbId!, numbers, request)));
      // SPEC §4.1: a series TMDB splits in two has its later seasons under the other entry
      const later = await findRest({ tmdbId: tmdbId!, imdbId, name }, request, client);
      if (later) await save(later.map((episode) => ({ ...episode, titleId: imdbId })));
    } catch (error) {
      if (isHttpStatus(error, 401)) throw error;
      console.warn(`enrich: ${imdbId} episodes failed: ${errorMessage(error)}`);
    }
  }
  const dropped = await forgetDroppedEpisodes();
  console.log(
    `enrich: ${series.length} series with episodes, ${counts.episodesAdded} episodes added, ` +
      `${counts.episodesUpdated} updated, ${dropped} dropped`,
  );
  return counts;
}

/**
 * Adds TMDB's details, genres, keywords and people to titles, home releases by country to films, and episodes to library
 * series, and reads the day's share of what it holds again (SPEC §4.1).
 */
export async function enrich(db: HouseholdDb, client: typeof tmdb = tmdb, maxTitles = MAX_TITLES) {
  const { TMDB_API_KEY: apiKey } = envSchema.pick({ TMDB_API_KEY: true }).parse(process.env);
  if (!apiKey) throw new Error('TMDB_API_KEY is not set: the enrich job needs it to read title details');
  const { language, region } = await loadSettings(db);
  const firstRegions = await firstReleaseRegions();

  const wait = tmdbTurn;
  const limited: typeof tmdb = {
    findByImdbId: async (...args) => (await wait(), client.findByImdbId(...args)),
    fetchMovie: async (...args) => (await wait(), client.fetchMovie(...args)),
    fetchSeries: async (...args) => (await wait(), client.fetchSeries(...args)),
    fetchSeasonList: async (...args) => (await wait(), client.fetchSeasonList(...args)),
    fetchSeasons: async (...args) => (await wait(), client.fetchSeasons(...args)),
    searchSeries: async (...args) => (await wait(), client.searchSeries(...args)),
    fetchExternalIds: async (...args) => (await wait(), client.fetchExternalIds(...args)),
    fetchSeriesMeta: client.fetchSeriesMeta,
    fetchReleaseDates: retrying(wait)(client.fetchReleaseDates),
  };

  const added = await selectPending(maxTitles);
  // The day's share of the catalogue is read once: in the first household's chain, or the next one's where that did not run
  const readToday = await readByEarlier(db, 'enrich');
  const refreshed = readToday ? [] : await selectRefresh(new Date());
  // New titles first
  const pending = [...added, ...refreshed];
  const counts = { enriched: 0, unresolved: 0, failed: 0 };
  const queue = pending.values();
  let failedInARow = 0;
  let fatal: unknown;
  const worker = async () => {
    for (const title of queue) {
      if (fatal) return;
      try {
        counts[await enrichTitle(title, limited, { apiKey, language, region }, firstRegions)] += 1;
        failedInARow = 0;
      } catch (error) {
        // A response that does not parse is an answer, so it is no sign of an outage
        failedInARow = error instanceof z.ZodError ? 0 : failedInARow + 1;
        // Nothing more can succeed with a rejected key or during an outage, so the job fails
        if (isHttpStatus(error, 401) || failedInARow >= OUTAGE_FAILURES) fatal ??= error;
        counts.failed += 1;
        console.warn(`enrich: ${title.imdbId} failed: ${errorMessage(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (fatal) throw fatal;

  console.log(
    `enrich: ${pending.length} selected, ${refreshed.length} of them to refresh, ${counts.enriched} enriched, ` +
      `${counts.unresolved} unresolved, ${counts.failed} failed`,
  );
  const forgotten = await forgetGoneTitles();
  const unused = await dropUnusedNames();
  if (forgotten || unused) console.log(`enrich: ${forgotten} titles gone from TMDB emptied, ${unused} unused names dropped`);
  await checkHomeReleases(limited, { apiKey, language, region }, firstRegions);
  const episodes = await refreshEpisodes(db, limited, { apiKey, language, region }, readToday);
  return {
    rowsRead: pending.length,
    rowsWritten: counts.enriched,
    rowsSkipped: counts.unresolved,
    counters: { episodes_added: episodes.episodesAdded, episodes_updated: episodes.episodesUpdated },
  };
}
