import { and, eq, inArray, isNull, not, sql } from 'drizzle-orm';
import { SEEN_ANSWERS } from '../engine/seen.js';
import { getDb } from './index.js';
import { sourceWritten } from './outside.js';
import { libraryItems, stremioMarking, stremioMarks, titleOpinions, titles } from './schema/index.js';

/**
 * Notes since when marking is on, and forgets it while off, so that the answers given before it is turned on stay for
 * the command. Returns that moment.
 */
export async function noteMarkSwitch(enabled: boolean, now = new Date()): Promise<Date | undefined> {
  const db = getDb();
  if (!enabled) {
    await db.delete(stremioMarking);
    return undefined;
  }
  await db.insert(stremioMarking).values({ since: now }).onConflictDoNothing();
  const [row] = await db.select().from(stremioMarking);
  return row!.since;
}

export const readMarkSwitch = async () => (await getDb().select().from(stremioMarking))[0]?.since;

/** Every film somebody answered as seen, with its latest such answer's date. What a source wrote does not count. */
export const readSeenFilms = () =>
  getDb()
    .select({
      titleId: titleOpinions.titleId,
      name: titles.name,
      answeredAt: sql`max(${titleOpinions.updatedAt})`.mapWith(titleOpinions.updatedAt),
    })
    .from(titleOpinions)
    .innerJoin(titles, eq(titles.imdbId, titleOpinions.titleId))
    .where(and(inArray(titleOpinions.opinion, [...SEEN_ANSWERS]), eq(titles.type, 'movie'), not(sourceWritten)))
    .groupBy(titleOpinions.titleId, titles.name)
    .orderBy(titleOpinions.titleId);

/** Every mark, also those taken back. */
export const readTitleMarks = () => getDb().select().from(stremioMarks);

/** The marks not taken back: one a title at most. */
export const readStandingMarks = () =>
  getDb().select().from(stremioMarks).where(isNull(stremioMarks.takenBackAt)).orderBy(stremioMarks.titleId);

/** The stored library items of the titles, by id. */
export const readStoredItems = async (titleIds: string[]) =>
  new Map((await getDb().select().from(libraryItems).where(inArray(libraryItems.titleId, titleIds))).map((item) => [item.titleId, item]));

/** Stored before the item is written (SPEC §4.4). */
export async function insertMark(mark: typeof stremioMarks.$inferInsert) {
  const [row] = await getDb().insert(stremioMarks).values(mark).returning();
  return row!;
}

export async function updateMark(id: number, values: Partial<typeof stremioMarks.$inferInsert>) {
  await getDb().update(stremioMarks).set(values).where(eq(stremioMarks.id, id));
}
