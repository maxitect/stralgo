import { and, asc, countDistinct, eq, exists, gt, inArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { titleFactsSchema } from '../api/schema/title.js';
import { getDb, type HouseholdDb } from './index.js';
import { imdbRatings, libraryItems, people, seriesEpisodes, titlePeople, titles } from './schema/index.js';

export const CAST_SHOWN = 3;

/** The IMDb rating of each title that has one. */
export async function readRatings(titleIds: string[]) {
  const found = await getDb()
    .select({ titleId: imdbRatings.imdbId, rating: imdbRatings.averageRating })
    .from(imdbRatings)
    .where(inArray(imdbRatings.imdbId, titleIds));
  return new Map(found.map(({ titleId, rating }) => [titleId, rating]));
}

/**
 * What a card about one title says of it, by IMDb id. Seasons are counted for the household's own library alone: the
 * catalogue holds episodes of what is in somebody's, and would tell which series another household has (SPEC §10.3).
 */
export async function readTitleFacts(household: HouseholdDb, titleIds: string[]) {
  const db = getDb();
  const found = await db
    .select({
      titleId: titles.imdbId,
      type: titles.type,
      runtime: titles.runtime,
      rating: imdbRatings.averageRating,
      votes: imdbRatings.voteCount,
    })
    .from(titles)
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId))
    .where(inArray(titles.imdbId, titleIds));
  const linked = await db
    .select({ titleId: titlePeople.titleId, role: titlePeople.role, name: people.name, imdbId: people.imdbId })
    .from(titlePeople)
    .innerJoin(people, eq(people.id, titlePeople.personId))
    .where(inArray(titlePeople.titleId, titleIds))
    .orderBy(asc(titlePeople.billingOrder), asc(people.name), asc(people.id));
  const seasons = await household
    .select({ titleId: seriesEpisodes.titleId, count: countDistinct(seriesEpisodes.seasonNumber) })
    .from(seriesEpisodes)
    .where(
      and(
        inArray(seriesEpisodes.titleId, titleIds),
        gt(seriesEpisodes.seasonNumber, 0),
        exists(household.select({ one: sql`1` }).from(libraryItems).where(eq(libraryItems.titleId, seriesEpisodes.titleId))),
      ),
    )
    .groupBy(seriesEpisodes.titleId);
  const counted = new Map(seasons.map(({ titleId, count }) => [titleId, count]));
  const credits = Map.groupBy(linked, ({ titleId }) => titleId);
  return new Map(
    found.map(({ titleId, type, runtime, rating, votes }) => {
      const given = credits.get(titleId) ?? [];
      const named = (role: (typeof given)[number]['role']) =>
        given.filter((one) => one.role === role).map(({ name, imdbId }) => ({ name, imdbId: imdbId ?? undefined }));
      const facts: z.infer<typeof titleFactsSchema> = {
        rating: rating ?? undefined,
        votes: votes ?? undefined,
        // A series' stored running time is that of one episode
        runtime: type === 'movie' ? (runtime ?? undefined) : undefined,
        seasons: type === 'series' ? counted.get(titleId) : undefined,
        makers: named(type === 'movie' ? 'director' : 'creator'),
        cast: named('cast').slice(0, CAST_SHOWN),
      };
      return [titleId, facts];
    }),
  );
}

/** The IMDb votes of each title that has some. */
export async function readVotes(titleIds: string[]) {
  const found = await getDb()
    .select({ titleId: imdbRatings.imdbId, votes: imdbRatings.voteCount })
    .from(imdbRatings)
    .where(inArray(imdbRatings.imdbId, titleIds));
  return new Map(found.map(({ titleId, votes }) => [titleId, votes]));
}
