import { and, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { localDate } from '../day.js';
import type { HouseholdDb } from '../db/index.js';
import { latestPicks } from '../db/curator.js';
import { activeViewers } from '../db/labels.js';
import { homeRelease } from '../db/home-releases.js';
import { latestRun } from '../db/latest-run.js';
import { poolMeans } from '../db/pool-means.js';
import { homeRows, imdbRatings, titles } from '../db/schema/index.js';
import { readWatches } from '../db/watches.js';
import { params } from '../engine/params.js';
import { watchableDate, weightedRating } from '../engine/score.js';
import { hasSeen, isDoubtful, isPlayed, lovedByOne, wantsUnseen, worthShowing } from '../engine/seen.js';

const SEEN = 'Seen, so it is not recommended.';
const PLAYED = 'Played on this account, so it is recommended to you only if you’d watch it.';
const PLAYED_SINCE = 'Played since you said you’d watch it, so it is not recommended until somebody says who watched.';
const NOT_OUT = 'Not out at home yet, so it is not recommended for now.';
const UNDER_FLOOR = 'Under the quality floor (IMDb rating or too few votes), so it is not recommended.';

/** Of a household's settings, what says whether a film is out at home: its day and its release regions. */
export type Place = Pick<z.infer<typeof configSchema>, 'timezone' | 'releaseRegions'>;

/** Why a title cannot reach the viewer's rows (SPEC §6.1), for those that cannot. */
export async function whyNot(db: HouseholdDb, titleIds: string[], viewerId: number, { timezone, releaseRegions }: Place): Promise<Map<string, string>> {
  if (!titleIds.length) return new Map();
  const today = localDate(timezone, new Date());
  const found = await db
    .select({
      titleId: titles.imdbId,
      type: titles.type,
      releaseDate: titles.releaseDate,
      homeReleaseDate: await homeRelease(db, releaseRegions),
      averageRating: imdbRatings.averageRating,
      voteCount: imdbRatings.voteCount,
    })
    .from(titles)
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId))
    .where(inArray(titles.imdbId, titleIds));
  const watches = await readWatches(db, titleIds);
  const means = await poolMeans();
  const known = {
    viewers: await activeViewers(db),
    titles: [...watches].map(([titleId, watch]) => ({ titleId, ...watch })),
  };
  const shared = lovedByOne(known);
  // And the curator's one title to show another, while its row is on and holds it
  const off = await db.$count(homeRows, and(eq(homeRows.rowId, 'picks'), eq(homeRows.shown, false)));
  const placed = new Set(off ? [] : (await latestRun(db, 'picks')).map(({ titleId }) => titleId));
  const fits = worthShowing(known);
  for (const { titleId, forOther } of await latestPicks(db)) {
    if (forOther && placed.has(titleId!) && fits.has(titleId!)) shared.set(titleId!, fits.get(titleId!)!);
  }
  return new Map(
    found.flatMap<[string, string]>(({ titleId, type, averageRating, voteCount, ...dates }) => {
      const watch = watches.get(titleId)!;
      // SPEC §6.1: a title one loves and the others would see may be in For Us, whoever has seen it
      const seenStays = shared.has(titleId);
      // A mark by anybody takes it out of every other row
      if (!seenStays && (watch.seen.length || (hasSeen(watch, viewerId) && !isDoubtful(watch, viewerId)))) return [[titleId, SEEN]];
      if (!seenStays && isPlayed(watch) && !wantsUnseen(watch, viewerId)) {
        const wished = watch.opinions.some((one) => one.viewerId === viewerId && one.opinion === 'interested');
        return [[titleId, wished ? PLAYED_SINCE : PLAYED]];
      }
      const since = watchableDate({ type, ...dates });
      if (since === null || since > today.toISOString().slice(0, 10)) return [[titleId, NOT_OUT]];
      const low =
        (voteCount ?? 0) < params.min_votes ||
        weightedRating(averageRating!, voteCount!, means[type]!, type) < params.quality_floor;
      return low ? [[titleId, UNDER_FLOOR]] : [];
    }),
  );
}
