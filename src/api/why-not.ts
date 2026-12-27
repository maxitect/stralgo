import { eq, inArray } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { poolMeans } from '../db/pool-means.js';
import { imdbRatings, titles } from '../db/schema/index.js';
import { readWatches } from '../db/watches.js';
import { hasPlayed } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { watchableDate, weightedRating } from '../engine/score.js';
import { hasSeen, wantedUnseen } from '../engine/seen.js';

const SEEN = 'Seen, so it is not recommended.';
const PLAYED = 'Played on this account, so it is recommended to you only if you’d watch it.';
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
  const watches = await readWatches(titleIds);
  const wanted = wantedUnseen({
    viewers: [{ id: viewerId, slug: '', name: '' }],
    titles: [...watches].map(([titleId, watch]) => ({ titleId, ...watch, snapshots: [], episodes: [] })),
  });
  const means = await poolMeans();
  return new Map(
    found.flatMap<[string, string]>(({ titleId, type, averageRating, voteCount, ...dates }) => {
      const watch = watches.get(titleId)!;
      // A mark by anybody takes it out of every row (SPEC §6.1)
      if (hasSeen(watch, viewerId) || watch.seen.length) return [[titleId, SEEN]];
      if (watch.item && hasPlayed(watch.item) && !wanted.get(titleId)?.has(viewerId)) return [[titleId, PLAYED]];
      const since = watchableDate({ type, ...dates });
      if (since === null || since > today.toISOString().slice(0, 10)) return [[titleId, NOT_OUT]];
      const low =
        (voteCount ?? 0) < params.min_votes ||
        weightedRating(averageRating!, voteCount!, means[type]!, type) < params.quality_floor;
      return low ? [[titleId, UNDER_FLOOR]] : [];
    }),
  );
}
