import { and, eq, gt, inArray, isNull, lt, not, sql } from 'drizzle-orm';
import { params } from '../engine/params.js';
import type { HouseholdDb } from './index.js';
import { sourceWritten } from './outside.js';
import { stremioAnnouncement, stremioLikes, titleOpinions, titles } from './schema/index.js';

export const readAnnouncement = async (db: HouseholdDb) => (await db.select().from(stremioAnnouncement))[0];

/** Once: a second time changes nothing. */
export async function announce(db: HouseholdDb, now: Date) {
  await db.insert(stremioAnnouncement).values({ announcedAt: now }).onConflictDoNothing();
}

/** _Start now_: what waits may be sent from this moment. */
export async function startSending(db: HouseholdDb, now = new Date()) {
  await db
    .insert(stremioAnnouncement)
    .values({ announcedAt: now, startedAt: now })
    .onConflictDoUpdate({
      target: stremioAnnouncement.householdId,
      set: { startedAt: sql`coalesce(${stremioAnnouncement.startedAt}, greatest(excluded.started_at, ${stremioAnnouncement.announcedAt}))` },
    });
}

/** When what was announced starts to be sent: the moment of _Start now_, or a day after the announcement. */
export const startsAt = ({ announcedAt, startedAt }: typeof stremioAnnouncement.$inferSelect) =>
  startedAt ?? new Date(announcedAt.getTime() + params.stremio_start_wait_hours * 3_600_000);

/**
 * The status each title should have for the household, films and series: loved if anybody loved it, else liked if
 * anybody liked it (SPEC §4.4). A title with neither is not listed. What a source wrote does not count (SPEC §4.7).
 */
export const readWantedLikes = (db: HouseholdDb) =>
  db
    .select({
      titleId: titleOpinions.titleId,
      name: titles.name,
      type: titles.type,
      status: sql<'liked' | 'loved'>`case when bool_or(${titleOpinions.opinion} in ('loved', 'favourite')) then 'loved' else 'liked' end`,
    })
    .from(titleOpinions)
    .innerJoin(titles, eq(titles.imdbId, titleOpinions.titleId))
    .where(and(inArray(titleOpinions.opinion, ['liked', 'loved', 'favourite']), not(sourceWritten)))
    .groupBy(titleOpinions.titleId, titles.name, titles.type)
    .orderBy(titleOpinions.titleId);

/** The titles answered so lately that the answer may still be undone (SPEC §4.4). */
export async function readJustAnswered(db: HouseholdDb, now: Date) {
  const from = new Date(now.getTime() - params.stremio_answer_wait_seconds * 1000);
  const rows = await db
    .selectDistinct({ titleId: titleOpinions.titleId })
    .from(titleOpinions)
    .where(and(gt(titleOpinions.updatedAt, from), lt(titleOpinions.updatedAt, now)));
  return new Set(rows.map(({ titleId }) => titleId));
}

/** The rows not taken back: one a title at most. */
export const readStandingLikes = async (db: HouseholdDb) =>
  db
    .select({ like: stremioLikes, name: titles.name, type: titles.type })
    .from(stremioLikes)
    .innerJoin(titles, eq(titles.imdbId, stremioLikes.titleId))
    .where(isNull(stremioLikes.takenBackAt))
    .orderBy(stremioLikes.titleId);

export async function insertLike(db: HouseholdDb, like: typeof stremioLikes.$inferInsert) {
  const [row] = await db.insert(stremioLikes).values(like).returning();
  return row!;
}

export async function updateLike(db: HouseholdDb, id: number, values: Partial<typeof stremioLikes.$inferInsert>) {
  await db.update(stremioLikes).set(values).where(eq(stremioLikes.id, id));
}

/**
 * Another account was connected: what stands there under the same titles is not ours, so nothing of it is taken back,
 * and only a changed answer is sent again.
 */
export async function releaseLikes(db: HouseholdDb, now = new Date()) {
  await db.update(stremioLikes).set({ leftAt: now, sentStatus: null }).where(isNull(stremioLikes.takenBackAt));
}
