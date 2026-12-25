import { and, asc, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { loadConfig } from '../config.js';
import { getDb } from '../db/index.js';
import { imdbRatings, libraryItems, titles } from '../db/schema/index.js';
import { params } from '../engine/params.js';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';
import { fetchMovieProduction, fetchSeriesProduction } from '../sources/tmdb.js';
import { isHttpStatus, OUTAGE_FAILURES, REQUEST_INTERVAL_MS, retrying, throttle, writeProduction } from './enrich.js';

// SPEC §10.4: a daily run takes a few minutes of a quiet hour
export const BACKFILL_BATCH = 5000;
const CONCURRENCY = 8;

const tmdb = { fetchMovieProduction, fetchSeriesProduction };

/**
 * The enriched titles not yet asked about, those most likely to be shown first: the library, then the titles over the
 * rows' rating and vote floors, each by votes.
 */
const selectDue = (limit: number) => {
  const query = getDb()
    .select({ imdbId: titles.imdbId, tmdbId: titles.tmdbId, type: titles.type })
    .from(titles)
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId))
    .where(and(isNull(titles.productionFetchedAt), isNotNull(titles.enrichedAt), isNotNull(titles.tmdbId)))
    .orderBy(
      desc(sql`exists (select 1 from ${libraryItems} where ${libraryItems.titleId} = ${titles.imdbId})`),
      desc(
        sql`coalesce(${imdbRatings.averageRating} >= ${params.quality_floor} and ${imdbRatings.voteCount} >= ${params.min_votes}, false)`,
      ),
      sql`${imdbRatings.voteCount} desc nulls last`,
      asc(titles.imdbId),
    )
    .$dynamic();
  return limit === Infinity ? query : query.limit(limit);
};

/** Whether `--all` was asked for. Any other argument is refused. */
export function parseBackfillArgs(args: string[]): boolean {
  return z.array(z.literal('--all')).parse(args).length > 0;
}

/**
 * Stores the film series and production companies of titles enriched before they were kept (SPEC §4.1). Each title is
 * written on its own, so a run that stops is taken up by the next. One that fails is asked again on the next run.
 */
export async function backfill(client: typeof tmdb = tmdb, limit = BACKFILL_BATCH) {
  const { TMDB_API_KEY: apiKey } = envSchema.pick({ TMDB_API_KEY: true }).parse(process.env);
  if (!apiKey) throw new Error('TMDB_API_KEY is not set: the backfill job needs it to read title details');
  const { language } = loadConfig();
  const request = { apiKey, language };
  const limited = retrying(throttle(REQUEST_INTERVAL_MS));
  const movie = limited(client.fetchMovieProduction);
  const series = limited(client.fetchSeriesProduction);

  const due = await selectDue(limit);
  const counts = { written: 0, gone: 0, failed: 0 };
  const queue = due.values();
  let failedInARow = 0;
  let fatal: unknown;
  const worker = async () => {
    for (const { imdbId, tmdbId, type } of queue) {
      if (fatal) return;
      try {
        const found = await (type === 'movie'
          ? movie(tmdbId!, request).then((one) => ({ collection: one.belongs_to_collection, companies: one.production_companies }))
          : series(tmdbId!, request).then((one) => ({ collection: null, companies: one.production_companies }))
        ).catch((error: unknown) => {
          if (isHttpStatus(error, 404)) return undefined;
          throw error;
        });
        await getDb().transaction(async (tx) => {
          if (found) await writeProduction(tx, imdbId, found);
          // A title TMDB no longer has is not asked about again
          else await tx.update(titles).set({ productionFetchedAt: sql`now()` }).where(eq(titles.imdbId, imdbId));
        });
        failedInARow = 0;
        counts[found ? 'written' : 'gone'] += 1;
      } catch (error) {
        // A response that does not parse is an answer, so it is no sign of an outage
        failedInARow = error instanceof z.ZodError ? 0 : failedInARow + 1;
        if (isHttpStatus(error, 401) || failedInARow >= OUTAGE_FAILURES) fatal ??= error;
        counts.failed += 1;
        console.warn(`backfill: ${imdbId} failed: ${errorMessage(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (fatal) throw fatal;

  const left = await getDb().$count(
    titles,
    and(isNull(titles.productionFetchedAt), isNotNull(titles.enrichedAt), isNotNull(titles.tmdbId)),
  );
  console.log(
    `backfill: ${due.length} selected, ${counts.written} written, ${counts.gone} gone from TMDB, ` +
      `${counts.failed} failed, ${left} left`,
  );
  return { rowsRead: due.length, rowsWritten: counts.written, rowsSkipped: counts.gone };
}
