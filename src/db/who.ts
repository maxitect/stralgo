import { and, asc, eq, isNotNull, notInArray } from 'drizzle-orm';
import {
  type Answered,
  decidedAt,
  NOBODY,
  readAudiences,
  readStoredAudience,
  replaceAudience,
  writeManualAudience,
} from './audiences.js';
import type { HouseholdDb } from './index.js';
import { lockTitle, loadOpinion } from './opinions.js';
import { sourceWritten } from './outside.js';
import { readPersonsUnder, restoreAnswer, withdrawAnswer } from './replaced-opinions.js';
import { externalWatches, outsideSources, titleOpinions, viewers } from './schema/index.js';

export type Undo = () => Promise<boolean>;

const readManual = async (titleId: string, db: HouseholdDb) => {
  const found = (await readAudiences(db, [titleId])).get(titleId);
  return found && found.source !== 'guess' && found.source !== 'auto' ? found.viewerIds : undefined;
};

/**
 * Sets the audience of a title nobody has answered for. Of two answers at once the first stands: the second is
 * told what it says. The undo takes back only this answer, and only while it is still the one stored: what it
 * replaced, the label of viewers no longer active, returns.
 */
export function settleAudience(db: HouseholdDb, titleId: string, answered: Answered) {
  return db.transaction(async (tx) => {
    await lockTitle(tx, titleId);
    const stored = await readManual(titleId, tx);
    if (stored) return { saved: false as const, viewerIds: stored };
    const before = await readStoredAudience(titleId, tx);
    await writeManualAudience(tx, titleId, answered);
    const written = await decidedAt(tx, titleId);
    const undo: Undo = () =>
      db.transaction(async (tx) => {
        await lockTitle(tx, titleId);
        if ((await decidedAt(tx, titleId)) !== written) return false;
        await replaceAudience(titleId, before, tx);
        return true;
      });
    return { saved: true as const, viewerIds: answered === NOBODY ? [] : answered, undo };
  });
}

/** Whether the source is still there, locked before the title as `removeSource` does. */
const holdSource = async (tx: HouseholdDb, sourceId: number) =>
  (await tx.select({ id: outsideSources.id }).from(outsideSources).where(eq(outsideSources.id, sourceId)).for('key share')).length > 0;

/**
 * "I didn't watch this" of a title the viewer has a source's mark for and no play (SPEC §5.4): takes that mark and the
 * answer the same source wrote, and nothing else. The source keeps its record of the mark, which so does not return.
 */
export function removeSourceMark(db: HouseholdDb, titleId: string, viewerId: number) {
  return db.transaction(async (tx) => {
    await lockTitle(tx, titleId);
    const [mark] = await tx
      .delete(externalWatches)
      .where(and(eq(externalWatches.titleId, titleId), eq(externalWatches.viewerId, viewerId), isNotNull(externalWatches.outsideSourceId)))
      .returning();
    if (!mark) return {};
    const answer = await withdrawAnswer(tx, mark.outsideSourceId!, { titleId, viewerId });
    const undo: Undo = () =>
      db.transaction(async (tx) => {
        // What a source wrote does not come back once the source is removed
        if (!(await holdSource(tx, mark.outsideSourceId!))) return true;
        await lockTitle(tx, titleId);
        await tx.insert(externalWatches).values(mark).onConflictDoNothing();
        // An answer given since is newer, and stays
        if (answer) await restoreAnswer(tx, answer);
        return true;
      });
    return { undo };
  });
}

/**
 * "I didn't watch this" (SPEC §5.4): takes the viewer out of the title's audience, with their rating and their
 * mark of having seen it. Whether they would watch it is no rating, and stays. With nobody left and no `instead`,
 * nothing changes and `others` says who can have. With one viewer the title stays theirs, and a skip keeps it from
 * being asked again.
 */
export function removeViewer(db: HouseholdDb, titleId: string, viewerId: number, instead: Answered | undefined, at: Date, givenBy: string | null = null) {
  return db.transaction(async (tx) => {
    await lockTitle(tx, titleId);
    const active = (await tx.select({ id: viewers.id }).from(viewers).where(eq(viewers.active, true)).orderBy(asc(viewers.position)))
      .map(({ id }) => id);
    const alone = active.length === 1;
    const label = await readManual(titleId, tx);
    const before = await readStoredAudience(titleId, tx);
    const taken = !alone && (!label || label.includes(viewerId));
    if (taken) {
      const others = active.filter((id) => id !== viewerId);
      const rest = others.filter((id) => label?.includes(id));
      const nobody = !rest.length && instead === NOBODY;
      const left = rest.length || instead === NOBODY ? rest : others.filter((id) => instead?.includes(id));
      if (!left.length && !nobody) return { others };
      // A viewer who is no longer active stays in the label
      const gone = !nobody && label && before ? before.viewerIds.filter((id) => !active.includes(id)) : [];
      await replaceAudience(titleId, { audience: { titleId, source: 'manual', nobody }, viewerIds: [...left, ...gone] }, tx);
    }
    const written = taken && (await decidedAt(tx, titleId));

    const answer = and(eq(titleOpinions.titleId, titleId), eq(titleOpinions.viewerId, viewerId));
    const [bySource] = await tx.select().from(titleOpinions).where(and(answer, sourceWritten));
    const under = bySource && (await readPersonsUnder(tx, bySource));
    const [opinion] = await tx
      .delete(titleOpinions)
      .where(alone ? answer : and(answer, notInArray(titleOpinions.opinion, ['interested', 'not_interested'])))
      .returning();
    if (alone) await tx.insert(titleOpinions).values({ titleId, viewerId, opinion: 'skip', createdAt: at, updatedAt: at, confirmedAt: at, givenBy });
    const [mark] = await tx
      .delete(externalWatches)
      .where(and(eq(externalWatches.titleId, titleId), eq(externalWatches.viewerId, viewerId), eq(externalWatches.fromDismiss, false)))
      .returning();

    const undo: Undo = () =>
      db.transaction(async (tx) => {
        const gone = !!mark?.outsideSourceId && !(await holdSource(tx, mark.outsideSourceId));
        await lockTitle(tx, titleId);
        // An audience given since stays
        if (taken && (await decidedAt(tx, titleId)) === written) await replaceAudience(titleId, before, tx);
        if (alone) await tx.delete(titleOpinions).where(and(answer, eq(titleOpinions.updatedAt, at)));
        // An answer given since is newer, and stays. What a source wrote does not come back once the source is removed
        if (opinion && bySource) await restoreAnswer(tx, opinion, under);
        else if (opinion) await loadOpinion(tx, opinion);
        if (mark && !gone) await tx.insert(externalWatches).values(mark).onConflictDoNothing();
        return true;
      });
    return { undo };
  });
}
