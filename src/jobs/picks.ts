import { inArray } from 'drizzle-orm';
import type { HouseholdDb } from '../db/index.js';
import { removePicks } from '../db/picks.js';
import { librarySnapshots, pickedTitles, seriesEpisodes } from '../db/schema/index.js';
import { watchedSincePicked } from '../engine/picked.js';

/** Takes out of the household's row what was watched since it was put there (SPEC §8.3). */
export async function clearWatchedPicks(db: HouseholdDb, now = new Date()): Promise<void> {
  const picks = await db.select().from(pickedTitles);
  if (!picks.length) return;
  const ids = picks.map((pick) => pick.titleId);
  const snapshots = Map.groupBy(
    await db.select().from(librarySnapshots).where(inArray(librarySnapshots.titleId, ids)),
    (one) => one.titleId,
  );
  const episodes = Map.groupBy(
    await db.select().from(seriesEpisodes).where(inArray(seriesEpisodes.titleId, ids)),
    (one) => one.titleId,
  );
  const watched = picks.filter(({ titleId, addedAt }) =>
    watchedSincePicked(snapshots.get(titleId) ?? [], episodes.get(titleId) ?? [], addedAt, now),
  );
  if (watched.length) await removePicks(db, watched.map((pick) => pick.titleId));
}
