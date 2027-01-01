import { and, eq, lte, not, sql } from 'drizzle-orm';
import { ownWord } from './given.js';
import type { HouseholdDb } from './index.js';
import { loadOpinion, lockTitle, type writeOpinion } from './opinions.js';
import { seenRatings, titleOpinions } from './schema/index.js';

type Key = { titleId: string; viewerId: number };

const answerOf = ({ titleId, viewerId }: Key) => and(eq(titleOpinions.titleId, titleId), eq(titleOpinions.viewerId, viewerId));
const recordOf = ({ titleId, viewerId }: Key) => and(eq(seenRatings.titleId, titleId), eq(seenRatings.viewerId, viewerId));
const saidAt = sql`coalesce(${titleOpinions.confirmedAt}, ${titleOpinions.updatedAt})`;

/**
 * Stores a verdict `seen` and the rating given with it, both or neither (SPEC §9.5). A verdict already held was sent
 * before, and its rating with it. Returns whether the rating changed anything.
 */
export const addSeenRating = (
  db: HouseholdDb,
  key: Key,
  addVerdict: (tx: HouseholdDb) => Promise<boolean>,
  rate: (tx: HouseholdDb) => ReturnType<typeof writeOpinion>,
): Promise<boolean> =>
  db.transaction(async (tx) => {
    await lockTitle(tx, key.titleId);
    if (!(await addVerdict(tx))) return false;
    const [before] = await tx.select().from(titleOpinions).where(answerOf(key)).for('update');
    const written = await rate(tx);
    // A later answer stands, so there is nothing of this one to take back
    if (!written) return false;
    const [after] = await tx.select().from(titleOpinions).where(answerOf(key));
    const record = {
      ...key,
      saidAt: after!.confirmedAt ?? after!.updatedAt,
      previousOpinion: before?.opinion ?? null,
      previousCreatedAt: before?.createdAt ?? null,
      previousUpdatedAt: before?.updatedAt ?? null,
      previousConfirmedAt: before?.confirmedAt ?? null,
      previousGivenBy: before?.givenBy ?? null,
    };
    await tx
      .insert(seenRatings)
      .values(record)
      .onConflictDoUpdate({ target: [seenRatings.titleId, seenRatings.viewerId], set: record });
    return !written.same;
  });

/**
 * Stores the undoing of a verdict and, where that was `seen` (`undoes`), takes back the rating given with it and puts
 * back the answer it wrote over. A rating changed since stays. Returns whether an answer changed.
 */
export const takeBackSeenRating = (
  db: HouseholdDb,
  key: Key,
  undoneAt: Date,
  givenBy: string | null,
  undoes: (tx: HouseholdDb) => Promise<string | null | undefined>,
  addUndo: (tx: HouseholdDb) => Promise<unknown>,
): Promise<boolean> =>
  db.transaction(async (tx) => {
    await lockTitle(tx, key.titleId);
    const undone = await undoes(tx);
    await addUndo(tx);
    if (undone !== 'seen') return false;
    const [record] = await tx.select().from(seenRatings).where(and(recordOf(key), lte(seenRatings.saidAt, undoneAt)));
    if (!record) return false;
    const own = ownWord(titleOpinions, sql`${titleOpinions.opinion} = 'skip'`);
    const removed = await tx
      .delete(titleOpinions)
      .where(and(answerOf(key), eq(saidAt, sql.param(record.saidAt, titleOpinions.updatedAt)), givenBy ? not(own) : undefined))
      .returning();
    if (!removed.length) return false;
    await tx.delete(seenRatings).where(recordOf(key));
    const { previousOpinion, previousCreatedAt, previousUpdatedAt, previousConfirmedAt, previousGivenBy } = record;
    if (previousOpinion) {
      await loadOpinion(
        tx, {
          ...key,
          opinion: previousOpinion,
          createdAt: previousCreatedAt!,
          updatedAt: previousUpdatedAt!,
          confirmedAt: previousConfirmedAt,
          givenBy: previousGivenBy,
        },
      );
    }
    return true;
  });
