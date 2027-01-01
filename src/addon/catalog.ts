import { eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';
import type { HouseholdDb } from '../db/index.js';
import { latestRun } from '../db/latest-run.js';
import { readPicked, standingPicks } from '../db/picks.js';
import { imdbRatings, titles } from '../db/schema/index.js';
import { PICKED_ROW } from './rows.js';
import { isTooShort } from '../engine/shelves.js';
import { metaPreviewSchema } from './schemas.js';

export const posterUrl = (titleId: string) => `https://images.metahub.space/poster/medium/${titleId}/img`;

/** A portrait of 2:3, the largest TMDB has below the original. */
export const photoUrl = (profilePath: string) => `https://image.tmdb.org/t/p/h632${profilePath}`;

/** Landscape art, 480 by 270: the host's next size is the original, about 700 kB. */
export const artUrl = (titleId: string) => `https://images.metahub.space/background/small/${titleId}/img`;

/** What the row holds, in order: the household's own as it is now, any other from the latest run. */
async function held(db: HouseholdDb, rowId: string): Promise<{ titleId: string; reason?: string }[]> {
  if (rowId === PICKED_ROW) return readPicked(db);
  const stored = await latestRun(db, rowId);
  if (isTooShort(rowId, stored.length)) return [];
  // A title stands in the household's row alone, from the moment it is put there (SPEC §8.3)
  const picked = await standingPicks(db);
  return stored.filter((item) => !picked.has(item.titleId));
}

/** The row's meta previews, in rank order (SPEC §8.2). */
export async function catalogMetas(db: HouseholdDb, rowId: string, skip: number): Promise<z.infer<typeof metaPreviewSchema>[]> {
  const items = (await held(db, rowId)).slice(skip);
  const found = await db
    .select({
      imdbId: titles.imdbId,
      type: titles.type,
      name: titles.name,
      releaseDate: titles.releaseDate,
      rating: imdbRatings.averageRating,
    })
    .from(titles)
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId))
    .where(
      inArray(
        titles.imdbId,
        items.map((item) => item.titleId),
      ),
    );
  const byId = new Map(found.map((title) => [title.imdbId, title]));

  return items.map(({ titleId, reason }) => {
    // The run's foreign key guarantees the title
    const { type, name, releaseDate, rating } = byId.get(titleId)!;
    return metaPreviewSchema.parse({
      id: titleId,
      type,
      name,
      poster: posterUrl(titleId),
      description: reason,
      releaseInfo: releaseDate?.slice(0, 4),
      imdbRating: rating?.toFixed(1),
    });
  });
}
