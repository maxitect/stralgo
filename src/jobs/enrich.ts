import { setTimeout as sleep } from 'node:timers/promises';
import { and, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { loadConfig } from '../config.js';
import { getDb } from '../db/index.js';
import {
  genres,
  keywords,
  networks,
  people,
  titleCountries,
  titleGenres,
  titleKeywords,
  titleNetworks,
  titlePeople,
  titles,
} from '../db/schema/index.js';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';
import { fetchMovie, fetchSeries, findByImdbId } from '../sources/tmdb.js';

const MAX_TITLES = 2000;
const CONCURRENCY = 8;
// TMDB let about 47 requests a second through (spike S3)
const REQUEST_INTERVAL_MS = 25;
const CAST_SIZE = 5;

const tmdb = { findByImdbId, fetchMovie, fetchSeries };

type Title = Pick<typeof titles.$inferSelect, 'imdbId' | 'tmdbId' | 'type'>;
type Request = Parameters<typeof findByImdbId>[1];
type Entity = typeof people.$inferSelect;
type Person = Entity & Pick<typeof titlePeople.$inferSelect, 'role' | 'billingOrder'>;
type Transaction = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

export function throttle(intervalMs: number) {
  let next = 0;
  return async () => {
    const at = Math.max(Date.now(), next);
    next = at + intervalMs;
    await sleep(at - Date.now());
  };
}

/** One row per key, in key order so that concurrent transactions lock shared rows in the same order. */
const unique = <T>(rows: T[], key: (row: T) => number | string): T[] =>
  [...new Map(rows.map((row) => [key(row), row]))].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row);

const byId = <T extends Entity>(rows: T[]) => unique(rows, (row) => row.id);

const topBilled = (cast: (Entity & { order: number })[]): Person[] => {
  const billed = new Map<number, Person>();
  for (const { id, name, order } of [...cast].sort((a, b) => a.order - b.order)) {
    if (billed.size < CAST_SIZE && !billed.has(id)) billed.set(id, { id, name, role: 'cast', billingOrder: order });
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

async function fetchDetails(type: Title['type'], tmdbId: number, client: typeof tmdb, request: Request) {
  if (type === 'movie') {
    const movie = await client.fetchMovie(tmdbId, request);
    const directors = movie.credits.crew
      .filter((member) => member.job === 'Director')
      .map(({ id, name }): Person => ({ id, name, role: 'director', billingOrder: null }));
    return {
      shared: movie,
      scalars: {
        name: movie.title,
        releaseDate: movie.release_date,
        runtime: movie.runtime || null,
        seasonCount: null,
        episodeCount: null,
      },
      keywords: movie.keywords.keywords,
      people: [...topBilled(movie.credits.cast), ...directors],
      networks: [],
    };
  }
  const series = await client.fetchSeries(tmdbId, request);
  const creators = series.created_by.map(
    ({ id, name }): Person => ({ id, name, role: 'creator', billingOrder: null }),
  );
  return {
    shared: series,
    scalars: {
      name: series.name,
      releaseDate: series.first_air_date,
      runtime: series.episode_run_time[0] || series.last_episode_to_air?.runtime || null,
      seasonCount: series.number_of_seasons,
      episodeCount: series.number_of_episodes,
    },
    keywords: series.keywords.results,
    people: [...topBilled(series.aggregate_credits.cast), ...creators],
    networks: series.networks,
  };
}

async function upsertNames(
  tx: Transaction,
  table: typeof genres | typeof keywords | typeof people | typeof networks,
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

/** Replaces the title's details and links in one transaction. */
async function save(
  imdbId: string,
  type: Title['type'],
  tmdbId: number,
  details: Awaited<ReturnType<typeof fetchDetails>>,
) {
  const { shared, scalars } = details;
  await getDb().transaction(async (tx) => {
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
        enrichedAt: sql`now()`,
        enrichFailedAt: null,
      })
      .where(eq(titles.imdbId, imdbId));

    for (const table of [titleGenres, titleKeywords, titlePeople, titleNetworks, titleCountries]) {
      await tx.delete(table).where(eq(table.titleId, imdbId));
    }

    await upsertNames(tx, genres, shared.genres);
    await upsertNames(tx, keywords, details.keywords);
    await upsertNames(tx, people, details.people);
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
  });
}

const markFailed = (imdbId: string) =>
  getDb()
    .update(titles)
    .set({ enrichFailedAt: sql`now()` })
    .where(eq(titles.imdbId, imdbId));

export const isHttpStatus = (error: unknown, status: number) => errorMessage(error).endsWith(`HTTP ${status}`);

async function enrichTitle(title: Title, client: typeof tmdb, request: Request): Promise<'enriched' | 'unresolved' | 'failed'> {
  const resolved = await resolve(title, client, request);
  const details =
    resolved &&
    (await fetchDetails(resolved.type, resolved.tmdbId, client, request).catch((error: unknown) => {
      if (isHttpStatus(error, 404)) return undefined;
      throw error;
    }));
  if (!details) {
    await markFailed(title.imdbId);
    return 'unresolved';
  }
  const { type, tmdbId } = resolved;
  try {
    await save(title.imdbId, type, tmdbId, details);
  } catch (error) {
    if (!errorMessage(error).includes('titles_type_tmdb_id_unique')) throw error;
    // The first title keeps the pair; this one waits a week like an unresolved one
    await markFailed(title.imdbId);
    console.warn(`enrich: ${title.imdbId} failed: TMDB ${type} ${tmdbId} is already held by another title`);
    return 'failed';
  }
  return 'enriched';
}

/** Never enriched, or recently released and enriched over 30 days ago. A failed title is retried weekly. */
const selectPending = (limit: number) =>
  getDb()
    .select({ imdbId: titles.imdbId, tmdbId: titles.tmdbId, type: titles.type })
    .from(titles)
    .where(
      and(
        or(isNull(titles.enrichFailedAt), lt(titles.enrichFailedAt, sql`now() - interval '7 days'`)),
        or(
          isNull(titles.enrichedAt),
          and(
            isNotNull(titles.releaseDate),
            sql`${titles.releaseDate} >= current_date - interval '1 year'`,
            lt(titles.enrichedAt, sql`now() - interval '30 days'`),
          ),
        ),
      ),
    )
    .orderBy(sql`${titles.enrichedAt} asc nulls first`, titles.imdbId)
    .limit(limit);

/** Adds TMDB's details, genres, keywords and people to titles (SPEC §4.1). */
export async function enrich(client: typeof tmdb = tmdb, maxTitles = MAX_TITLES) {
  const { TMDB_API_KEY: apiKey } = envSchema.pick({ TMDB_API_KEY: true }).parse(process.env);
  if (!apiKey) throw new Error('TMDB_API_KEY is not set: the enrich job needs it to read title details');
  const { language, region } = loadConfig();

  const wait = throttle(REQUEST_INTERVAL_MS);
  const limited: typeof tmdb = {
    findByImdbId: async (...args) => (await wait(), client.findByImdbId(...args)),
    fetchMovie: async (...args) => (await wait(), client.fetchMovie(...args)),
    fetchSeries: async (...args) => (await wait(), client.fetchSeries(...args)),
  };

  const pending = await selectPending(maxTitles);
  const counts = { enriched: 0, unresolved: 0, failed: 0 };
  const queue = pending.values();
  let rejectedKey: unknown;
  const worker = async () => {
    for (const title of queue) {
      if (rejectedKey) return;
      try {
        counts[await enrichTitle(title, limited, { apiKey, language, region })] += 1;
      } catch (error) {
        // No title can succeed with a rejected key, so the job fails
        if (isHttpStatus(error, 401)) rejectedKey = error;
        counts.failed += 1;
        console.warn(`enrich: ${title.imdbId} failed: ${errorMessage(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (rejectedKey) throw rejectedKey;

  console.log(
    `enrich: ${pending.length} selected, ${counts.enriched} enriched, ` +
      `${counts.unresolved} unresolved, ${counts.failed} failed`,
  );
  return { rowsRead: pending.length, rowsWritten: counts.enriched, rowsSkipped: counts.unresolved };
}
