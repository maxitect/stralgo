import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { loadConfig } from '../config.js';
import { getDb } from '../db/index.js';
import { libraryItems, titleRelated, titles, titleSources } from '../db/schema/index.js';
import { isWatched } from '../engine/naive.js';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';
import { fetchExternalIds, fetchMovieRecommendations, fetchSeriesRecommendations } from '../sources/tmdb.js';
import { isHttpStatus, throttle } from './enrich.js';
import { isImdbId } from './library-row.js';

const CONCURRENCY = 8;
const REQUEST_INTERVAL_MS = 25;

const tmdb = { fetchExternalIds, fetchMovieRecommendations, fetchSeriesRecommendations };

type Request = Parameters<typeof fetchExternalIds>[2];
type Type = typeof titles.$inferSelect['type'];
type Seed = { imdbId: string; tmdbId: number; type: Type };

const pair = (type: Type, tmdbId: number) => `${type} ${tmdbId}`;

/** The watched library titles whose related titles were never fetched. One without a TMDB id waits for `enrich`. */
async function selectSeeds(): Promise<Seed[]> {
  const rows = await getDb()
    .select({ item: libraryItems, imdbId: titles.imdbId, tmdbId: titles.tmdbId, type: titles.type })
    .from(libraryItems)
    .innerJoin(titles, eq(titles.imdbId, libraryItems.titleId))
    .where(and(isNull(titles.expandedAt), isNotNull(titles.tmdbId)))
    .orderBy(titles.imdbId);
  return rows.flatMap(({ item, tmdbId, ...seed }) => (isWatched(item) && tmdbId !== null ? [{ ...seed, tmdbId }] : []));
}

/** TMDB's recommendations for the seed, each with its IMDb id where it has one. */
async function fetchRelated(
  seed: Seed,
  imdbIdOf: (type: Type, tmdbId: number) => Promise<string | undefined>,
  client: typeof tmdb,
  request: Request,
) {
  const results =
    seed.type === 'movie'
      ? (await client.fetchMovieRecommendations(seed.tmdbId, request)).results.map(({ id, title, popularity }) => ({
          tmdbId: id,
          name: title,
          popularity,
        }))
      : (await client.fetchSeriesRecommendations(seed.tmdbId, request)).results.map(({ id, name, popularity }) => ({
          tmdbId: id,
          name,
          popularity,
        }));
  const related = [];
  let skipped = 0;
  // TMDB recommends films for films and series for series
  for (const result of results) {
    const imdbId = await imdbIdOf(seed.type, result.tmdbId);
    if (!imdbId) skipped += 1;
    else if (imdbId !== seed.imdbId) related.push({ ...result, imdbId, type: seed.type });
  }
  return { related, skipped };
}

/** Stores the seed's related titles and marks it expanded, all or nothing. Returns the number of new titles. */
const save = (seed: Seed, related: Awaited<ReturnType<typeof fetchRelated>>['related']) =>
  getDb().transaction(async (tx) => {
    let added = 0;
    // In key order, so that concurrent transactions lock shared rows in the same order
    for (const title of [...related].sort((a, b) => a.imdbId.localeCompare(b.imdbId))) {
      // A title already held under this IMDb id or TMDB pair is left as it is
      const inserted = await tx.insert(titles).values(title).onConflictDoNothing().returning({ id: titles.imdbId });
      added += inserted.length;
      await tx
        .insert(titleSources)
        .values({ titleId: title.imdbId, source: 'tmdb_related', seedTitleId: seed.imdbId })
        .onConflictDoNothing();
      await tx.insert(titleRelated).values({ seedTitleId: seed.imdbId, titleId: title.imdbId }).onConflictDoNothing();
    }
    await tx.update(titles).set({ expandedAt: sql`now()` }).where(eq(titles.imdbId, seed.imdbId));
    return added;
  });

/** Grows the catalogue with TMDB's recommendations for each watched title (SPEC §4.2, `tmdb_related`). */
export async function expand(client: typeof tmdb = tmdb) {
  const { TMDB_API_KEY: apiKey } = envSchema.pick({ TMDB_API_KEY: true }).parse(process.env);
  if (!apiKey) throw new Error('TMDB_API_KEY is not set: the expand job needs it to read related titles');
  const { language } = loadConfig();
  const request = { apiKey, language };
  const wait = throttle(REQUEST_INTERVAL_MS);
  const limited: typeof tmdb = {
    fetchExternalIds: async (...args) => (await wait(), client.fetchExternalIds(...args)),
    fetchMovieRecommendations: async (...args) => (await wait(), client.fetchMovieRecommendations(...args)),
    fetchSeriesRecommendations: async (...args) => (await wait(), client.fetchSeriesRecommendations(...args)),
  };

  const seeds = await selectSeeds();
  const stored = await getDb()
    .select({ imdbId: titles.imdbId, tmdbId: titles.tmdbId, type: titles.type })
    .from(titles)
    .where(isNotNull(titles.tmdbId));
  // By (type, TMDB id): films and series are numbered separately
  const lookups = new Map<string, Promise<string | undefined>>(
    stored.map((title) => [pair(title.type, title.tmdbId!), Promise.resolve(title.imdbId)]),
  );
  const imdbIdOf = (type: Type, tmdbId: number) => {
    const key = pair(type, tmdbId);
    let lookup = lookups.get(key);
    if (!lookup) {
      lookup = limited.fetchExternalIds(type, tmdbId, request).then(
        ({ imdb_id: imdbId }) => (imdbId && isImdbId(imdbId) ? imdbId : undefined),
        (error: unknown) => {
          if (isHttpStatus(error, 404)) return undefined;
          lookups.delete(key);
          throw error;
        },
      );
      lookups.set(key, lookup);
    }
    return lookup;
  };

  const counts = { expanded: 0, added: 0, skipped: 0, failed: 0 };
  const queue = seeds.values();
  let rejectedKey: unknown;
  const worker = async () => {
    for (const seed of queue) {
      if (rejectedKey) return;
      try {
        const { related, skipped } = await fetchRelated(seed, imdbIdOf, limited, request);
        // Awaited first: `+= await` would add to the count as it was before the write
        const added = await save(seed, related);
        counts.added += added;
        counts.skipped += skipped;
        counts.expanded += 1;
      } catch (error) {
        // No seed can succeed with a rejected key, so the job fails
        if (isHttpStatus(error, 401)) rejectedKey = error;
        counts.failed += 1;
        console.warn(`expand: ${seed.imdbId} failed: ${errorMessage(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (rejectedKey) throw rejectedKey;

  console.log(
    `expand: ${seeds.length} seeds, ${counts.expanded} expanded, ${counts.failed} failed, ` +
      `${counts.added} titles added, ${counts.skipped} entries without an IMDb id`,
  );
  return { rowsRead: seeds.length, rowsWritten: counts.added, rowsSkipped: counts.skipped };
}
