import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { wasWatched } from '../engine/engagement.js';
import { readAudiences } from './audiences.js';
import type { HouseholdDb } from './index.js';
import { lockTitle, writeOpinion } from './opinions.js';
import { dismissals, externalWatches, libraryItems, opinionDismissals, titleOpinions, viewers } from './schema/index.js';

type Key = { titleId: string; viewerId: number };

const answerKey = ({ titleId, viewerId }: Key) => and(eq(titleOpinions.titleId, titleId), eq(titleOpinions.viewerId, viewerId));
const recordKey = ({ titleId, viewerId }: Key) =>
  and(eq(opinionDismissals.titleId, titleId), eq(opinionDismissals.viewerId, viewerId));

// The answer "Not for {viewer}" gave is still the stored one
const standing = and(
  eq(titleOpinions.titleId, opinionDismissals.titleId),
  eq(titleOpinions.viewerId, opinionDismissals.viewerId),
  eq(titleOpinions.updatedAt, opinionDismissals.createdAt),
);

type Answer = (typeof titleOpinions.$inferSelect)['opinion'];

/** Whether "Not for {viewer}" may write over the answer: any other one keeps the title out already and says more. */
export const replaceable = (answer: Answer) => answer === 'skip' || answer === 'interested';

/**
 * "Not for {viewer}" (SPEC §8.3): answers _didn't like_ for a played library title of theirs or of nobody's,
 * _don't want to_ otherwise, and keeps what that wrote over.
 */
export async function dismissForViewer(db: HouseholdDb, key: Key, at: Date, givenBy: string | null = null) {
  await db.transaction(async (tx) => {
    await lockTitle(tx, key.titleId);
    // Locked, so that the Rate page cannot change it before it is written over
    const [stored] = await tx
      .select({ opinion: titleOpinions.opinion, givenBy: titleOpinions.givenBy })
      .from(titleOpinions)
      .where(answerKey(key))
      .for('update');
    if (stored && !replaceable(stored.opinion)) return;
    const [item] = await tx.select().from(libraryItems).where(eq(libraryItems.titleId, key.titleId));
    const audience = (await readAudiences(tx, [key.titleId])).get(key.titleId);
    // SPEC §5.3: a guess is not a label
    const theirs = !audience || audience.source === 'guess' || audience.viewerIds.includes(key.viewerId);
    const opinion = item && wasWatched(item) && theirs ? 'disliked' : 'not_interested';
    const previous = await writeOpinion(tx, { ...key, opinion, updatedAt: at, givenBy });
    if (!previous) return;
    const record = {
      createdAt: at,
      previousOpinion: previous.opinion,
      previousUpdatedAt: previous.updatedAt,
      previousGivenBy: stored?.givenBy ?? null,
    };
    await tx
      .insert(opinionDismissals)
      .values({ ...key, ...record })
      .onConflictDoUpdate({ target: [opinionDismissals.titleId, opinionDismissals.viewerId], set: record });
  });
}

/** Puts back the answer of before, or none. An answer given since stays. */
export async function undoForViewer(db: HouseholdDb, key: Key, at: Date) {
  await db.transaction(async (tx) => {
    await lockTitle(tx, key.titleId);
    const [record] = await tx
      .delete(opinionDismissals)
      .where(and(recordKey(key), eq(opinionDismissals.createdAt, at)))
      .returning();
    if (!record) return;
    const written = and(answerKey(key), eq(titleOpinions.updatedAt, at));
    const { previousOpinion, previousUpdatedAt } = record;
    // A check keeps the two together
    if (previousOpinion && previousUpdatedAt) {
      await tx.update(titleOpinions).set({ opinion: previousOpinion, updatedAt: previousUpdatedAt, confirmedAt: null, givenBy: record.previousGivenBy }).where(written);
    } else {
      await tx.delete(titleOpinions).where(written);
    }
  });
}

export async function dismissForUs(db: HouseholdDb, titleId: string, at: Date) {
  await db.insert(dismissals).values({ titleId, createdAt: at }).onConflictDoNothing();
}

export async function undoForUs(db: HouseholdDb, titleId: string, at: Date) {
  await db.delete(dismissals).where(and(eq(dismissals.titleId, titleId), eq(dismissals.createdAt, at)));
}

/**
 * "Seen elsewhere": a viewer already marked keeps their mark, which the undo then leaves alone. One that a source wrote
 * is a person's from then on, and stays when the source is removed.
 */
export async function markSeenElsewhere(db: HouseholdDb, titleId: string, viewerIds: number[], at: Date) {
  await db
    .insert(externalWatches)
    .values(viewerIds.map((viewerId) => ({ titleId, viewerId, createdAt: at, fromDismiss: true })))
    .onConflictDoUpdate({
      target: [externalWatches.titleId, externalWatches.viewerId],
      set: { outsideSourceId: null },
      setWhere: isNotNull(externalWatches.outsideSourceId),
    });
}

export async function undoSeenElsewhere(db: HouseholdDb, titleId: string, at: Date) {
  await db
    .delete(externalWatches)
    .where(and(eq(externalWatches.titleId, titleId), eq(externalWatches.createdAt, at), eq(externalWatches.fromDismiss, true)));
}

/**
 * The "not for us" dismissals, oldest first: of the given titles, or all. None names a viewer, so each holds only for
 * what serves the viewers together (SPEC §6.1).
 */
export async function readDismissals(db: HouseholdDb, titleIds?: string[]) {
  const rows = await db
    .select()
    .from(dismissals)
    .where(titleIds && inArray(dismissals.titleId, titleIds))
    .orderBy(asc(dismissals.createdAt), asc(dismissals.titleId));
  return rows.map(({ titleId, createdAt }) => ({ titleId, viewerId: null, dismissedAt: createdAt }));
}

/** What can still be undone, the latest first. */
export async function recentActions(db: HouseholdDb, limit: number) {
  const forViewer = await db
    .select({ titleId: opinionDismissals.titleId, viewerId: opinionDismissals.viewerId, at: opinionDismissals.createdAt })
    .from(opinionDismissals)
    .innerJoin(titleOpinions, standing)
    .innerJoin(viewers, eq(viewers.id, opinionDismissals.viewerId))
    // Before the limit: a viewer who is gone takes no place in the list
    .where(eq(viewers.active, true))
    .orderBy(desc(opinionDismissals.createdAt))
    .limit(limit);
  const forUs = await db.select().from(dismissals).orderBy(desc(dismissals.createdAt)).limit(limit);
  const seen = await db
    .select({
      titleId: externalWatches.titleId,
      at: externalWatches.createdAt,
      viewerIds: sql<number[]>`array_agg(${externalWatches.viewerId} order by ${externalWatches.viewerId})`,
    })
    .from(externalWatches)
    .innerJoin(viewers, eq(viewers.id, externalWatches.viewerId))
    .where(and(eq(externalWatches.fromDismiss, true), eq(viewers.active, true)))
    .groupBy(externalWatches.titleId, externalWatches.createdAt)
    .orderBy(desc(externalWatches.createdAt))
    .limit(limit);
  return [
    ...forViewer.map(({ titleId, viewerId, at }) => ({ action: 'not' as const, titleId, viewerIds: [viewerId], at })),
    ...forUs.map(({ titleId, createdAt }) => ({ action: 'us' as const, titleId, viewerIds: [] as number[], at: createdAt })),
    ...seen.map((mark) => ({ action: 'seen' as const, ...mark })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime() || a.titleId.localeCompare(b.titleId))
    .slice(0, limit);
}

/** What the household has already said about each title. */
export async function readDismissState(db: HouseholdDb, titleIds: string[]) {
  const answers = await db
    .select()
    .from(titleOpinions)
    .where(and(inArray(titleOpinions.titleId, titleIds), ne(titleOpinions.opinion, 'skip')));
  const forUs = await readDismissals(db, titleIds);
  const seen = await db.select().from(externalWatches).where(inArray(externalWatches.titleId, titleIds));
  return { answers, forUs: new Set(forUs.map(({ titleId }) => titleId)), seen };
}
