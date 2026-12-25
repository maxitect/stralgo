import { and, eq, inArray } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { poolMeans } from '../db/pool-means.js';
import { externalWatches, imdbRatings, libraryItems, titleOpinions, titles } from '../db/schema/index.js';
import { hasPlayed } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { watchableDate, weightedRating } from '../engine/score.js';

const SEEN = 'Seen, so it is not recommended. It still shapes what you get.';
const NOT_OUT = 'Not out at home yet, so it is not recommended for now.';
const UNDER_FLOOR = 'Under the quality floor (IMDb rating or too few votes), so it is not recommended.';

/** Why a title cannot reach the viewer's rows (SPEC §6.1), for those that cannot. `today` is the household's day. */
export async function whyNot(titleIds: string[], viewerId: number, today: Date): Promise<Map<string, string>> {
  if (!titleIds.length) return new Map();
  const db = getDb();
  const found = await db
    .select({
      titleId: titles.imdbId,
      type: titles.type,
      releaseDate: titles.releaseDate,
      homeReleaseDate: titles.homeReleaseDate,
      averageRating: imdbRatings.averageRating,
      voteCount: imdbRatings.voteCount,
    })
    .from(titles)
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId))
    .where(inArray(titles.imdbId, titleIds));
  const played = await db.select().from(libraryItems).where(inArray(libraryItems.titleId, titleIds));
  const elsewhere = await db.select().from(externalWatches).where(inArray(externalWatches.titleId, titleIds));
  const answers = await db
    .select()
    .from(titleOpinions)
    .where(and(eq(titleOpinions.viewerId, viewerId), inArray(titleOpinions.titleId, titleIds)));
  const seen = new Set([
    ...played.filter(hasPlayed).map((item) => item.titleId),
    ...elsewhere.map((mark) => mark.titleId),
    ...answers.flatMap(({ titleId, opinion }) =>
      opinion === 'favourite' || opinion === 'liked' || opinion === 'disliked' ? [titleId] : [],
    ),
  ]);
  const means = await poolMeans();
  return new Map(
    found.flatMap<[string, string]>(({ titleId, type, averageRating, voteCount, ...dates }) => {
      if (seen.has(titleId)) return [[titleId, SEEN] ];
      const since = watchableDate({ type, ...dates });
      if (since === null || since > today.toISOString().slice(0, 10)) return [[titleId, NOT_OUT] ];
      const low =
        (voteCount ?? 0) < params.min_votes ||
        weightedRating(averageRating!, voteCount!, means[type]!, type) < params.quality_floor;
      return low ? [[titleId, UNDER_FLOOR] ] : [];
    }),
  );
}
