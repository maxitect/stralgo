import { and, asc, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { readAsked, readUnasked, writePersonFacts } from '../db/people.js';
import { loadSettings } from '../db/settings.js';
import type { HouseholdDb } from '../db/index.js';
import { imdbRatings, libraryItems, titles } from '../db/schema/index.js';
import { dropUnusedNames, forgetGonePeople, pruneVocabulary } from '../db/tmdb-data.js';
import { params } from '../engine/params.js';
import { tallyRoles } from '../engine/roles.js';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';
import { fetchMovieProduction, fetchPerson, fetchSeriesProduction } from '../sources/tmdb.js';
import { isHttpStatus, OUTAGE_FAILURES, retrying, tmdbTurn, writeProduction } from './enrich.js';
import { dueForRefresh } from './tmdb-refresh.js';

// SPEC §10.4: a daily run takes a few minutes of a quiet hour
export const BACKFILL_BATCH = 5000;
const CONCURRENCY = 8;

const tmdb = { fetchMovieProduction, fetchSeriesProduction, fetchPerson };

/**
 * The enriched titles not yet asked about, those most likely to be shown first: the library, then the titles over the
 * rows' rating and vote floors, each by votes.
 */
const selectDue = (db: HouseholdDb, limit: number) => {
  const query = db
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
 * Asks TMDB about each, a few at a time, and stores each reply on its own, so that a run that stops is taken up by the
 * next. One that fails is asked again on the next run. One TMDB no longer has is stored as `undefined`, and so not
 * asked again. A rejected key, or many failures in a row, throws.
 */
async function askEach<T, Found>(
  due: T[],
  named: (one: T) => string,
  ask: (one: T) => Promise<Found>,
  store: (one: T, found: Found | undefined) => Promise<unknown>,
) {
  const counts = { written: 0, gone: 0, failed: 0 };
  const queue = due.values();
  let failedInARow = 0;
  let fatal: unknown;
  const worker = async () => {
    for (const one of queue) {
      if (fatal) return;
      try {
        const found = await ask(one).catch((error: unknown) => {
          if (isHttpStatus(error, 404)) return undefined;
          throw error;
        });
        await store(one, found);
        failedInARow = 0;
        counts[found === undefined ? 'gone' : 'written'] += 1;
      } catch (error) {
        // A response that does not parse is an answer, so it is no sign of an outage
        failedInARow = error instanceof z.ZodError ? 0 : failedInARow + 1;
        if (isHttpStatus(error, 401) || failedInARow >= OUTAGE_FAILURES) fatal ??= error;
        counts.failed += 1;
        console.warn(`backfill: ${named(one)} failed: ${errorMessage(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (fatal) throw fatal;
  return counts;
}

/**
 * Stores what titles and people stored earlier lack (SPEC §4.1): the film series and production companies of titles
 * enriched before they were kept, then the photo, IMDb id and roles of people not asked about yet. Then reads the day's
 * share of the other people again.
 */
export async function backfill(db: HouseholdDb, client: typeof tmdb = tmdb, limit = BACKFILL_BATCH) {
  const { TMDB_API_KEY: apiKey } = envSchema.pick({ TMDB_API_KEY: true }).parse(process.env);
  if (!apiKey) throw new Error('TMDB_API_KEY is not set: the backfill job needs it to read title details');
  const { language } = await loadSettings(db);
  const request = { apiKey, language };
  const limited = retrying(tmdbTurn);
  const movie = limited(client.fetchMovieProduction);
  const series = limited(client.fetchSeriesProduction);
  const person = limited(client.fetchPerson);

  const due = await selectDue(db, limit);
  const counts = await askEach(
    due,
    ({ imdbId }) => imdbId,
    ({ tmdbId, type }) =>
      type === 'movie'
        ? movie(tmdbId!, request).then((one) => ({ collection: one.belongs_to_collection, companies: one.production_companies }))
        : series(tmdbId!, request).then((one) => ({ collection: null, companies: one.production_companies })),
    ({ imdbId }, found) =>
      db.transaction(async (tx) => {
        if (found) await writeProduction(tx, imdbId, found);
        // A title TMDB no longer has is not asked about again
        else await tx.update(titles).set({ productionFetchedAt: sql`now()` }).where(eq(titles.imdbId, imdbId));
      }),
  );
  const left = await db.$count(
    titles,
    and(isNull(titles.productionFetchedAt), isNotNull(titles.enrichedAt), isNotNull(titles.tmdbId)),
  );
  console.log(
    `backfill: ${due.length} selected, ${counts.written} written, ${counts.gone} gone from TMDB, ` +
      `${counts.failed} failed, ${left} left`,
  );

  // One request brings a person's photo, IMDb id, department and credits
  const unasked = await readUnasked(db, limit);
  const again = dueForRefresh(await readAsked(), params.tmdb_refresh_days, new Date()).map(({ personId }) => personId);
  const people = [...unasked, ...again];
  const asked = await askEach(
    people,
    (personId) => `person ${personId}`,
    (personId) => person(personId, request),
    (personId, found) =>
      writePersonFacts(
        personId,
        found && {
          name: found.name,
          profilePath: found.profile_path,
          imdbId: found.imdb_id,
          knownFor: found.known_for_department,
          tallies: tallyRoles([...found.combined_credits.cast, ...found.combined_credits.crew]),
        },
      ),
  );
  console.log(
    `backfill: ${people.length} people selected, ${again.length} of them to refresh, ${asked.written} asked, ${asked.gone} gone from TMDB, ` +
      `${asked.failed} failed`,
  );
  const forgotten = await forgetGonePeople();
  const unused = await dropUnusedNames();
  const words = await pruneVocabulary();
  console.log(`backfill: ${forgotten} people gone from TMDB emptied, ${unused} unused names and ${words} words dropped`);
  return {
    rowsRead: due.length + people.length,
    rowsWritten: counts.written + asked.written,
    rowsSkipped: counts.gone + asked.gone,
  };
}
