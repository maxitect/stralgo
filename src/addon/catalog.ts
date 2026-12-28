import { eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';
import { getDb } from '../db/index.js';
import { latestRun } from '../db/latest-run.js';
import { imdbRatings, titles } from '../db/schema/index.js';
import { params } from '../engine/params.js';
import { isShelfRow } from '../engine/shelves.js';
import { metaPreviewSchema } from './schemas.js';

export const posterUrl = (titleId: string) => `https://images.metahub.space/poster/medium/${titleId}/img`;

/** A portrait of 2:3, the largest TMDB has below the original. */
export const photoUrl = (profilePath: string) => `https://image.tmdb.org/t/p/h632${profilePath}`;

/** Landscape art, 480 by 270: the host's next size is the original, about 700 kB. */
export const artUrl = (titleId: string) => `https://images.metahub.space/background/small/${titleId}/img`;

/** The row's meta previews from the latest run, in rank order (SPEC §8.2). */
export async function catalogMetas(rowId: string, skip: number): Promise<z.infer<typeof metaPreviewSchema>[]> {
  const stored = await latestRun(rowId);
  // A favourite with too little to show gets no row (SPEC §2.3)
  const items = isShelfRow(rowId) && stored.length < params.favourite_row_min_titles ? [] : stored.slice(skip);
  const found = await getDb()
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
