import { and, asc, eq } from 'drizzle-orm';
import { decidedAt, deleteAudience, readAudiences, writeManualAudience } from './audiences.js';
import { getDb } from './index.js';
import { lockTitle, loadOpinion } from './opinions.js';
import { externalWatches, titleOpinions, viewers } from './schema/index.js';

export type Undo = () => Promise<boolean>;

const readManual = async (titleId: string, db: Parameters<typeof readAudiences>[1]) => {
  const found = (await readAudiences([titleId], db)).get(titleId);
  return found && found.source !== 'guess' && found.source !== 'auto' ? found.viewerIds : undefined;
};

/**
 * Sets the audience of a title nobody has answered for. Of two answers at once the first stands: the second is
 * told what it says. The undo takes back only this answer, and only while it is still the one stored.
 */
export function settleAudience(titleId: string, viewerIds: number[]) {
  return getDb().transaction(async (tx) => {
    await lockTitle(tx, titleId);
    const stored = await readManual(titleId, tx);
    if (stored) return { saved: false as const, viewerIds: stored };
    await writeManualAudience(titleId, viewerIds, tx);
    const written = await decidedAt(titleId, tx);
    const undo: Undo = () =>
      getDb().transaction(async (tx) => {
        await lockTitle(tx, titleId);
        if ((await decidedAt(titleId, tx)) !== written) return false;
        await deleteAudience(titleId, tx);
        return true;
      });
    return { saved: true as const, viewerIds, undo };
  });
}

/**
 * "I didn't watch this" (SPEC §5.4): takes the viewer out of the title's audience, with their answer and their
 * mark of having seen it. With nobody left and no `instead`, nothing changes and `others` says who can have.
 * With one viewer the title stays theirs, and a skip keeps it from being asked again.
 */
export function removeViewer(titleId: string, viewerId: number, instead: number[] | undefined, at: Date) {
  return getDb().transaction(async (tx) => {
    await lockTitle(tx, titleId);
    const active = (await tx.select({ id: viewers.id }).from(viewers).where(eq(viewers.active, true)).orderBy(asc(viewers.position)))
      .map(({ id }) => id);
    const alone = active.length === 1;
    const before = await readManual(titleId, tx);
    let after: number[] | undefined;
    if (!alone && (!before || before.includes(viewerId))) {
      const rest = before?.filter((id) => id !== viewerId) ?? [];
      after = rest.length ? rest : instead?.filter((id) => id !== viewerId && active.includes(id));
      if (!after?.length) return { others: active.filter((id) => id !== viewerId) };
      await writeManualAudience(titleId, after, tx);
    }
    const written = after && (await decidedAt(titleId, tx));

    const answer = and(eq(titleOpinions.titleId, titleId), eq(titleOpinions.viewerId, viewerId));
    const [opinion] = await tx.delete(titleOpinions).where(answer).returning();
    if (alone) await tx.insert(titleOpinions).values({ titleId, viewerId, opinion: 'skip', createdAt: at, updatedAt: at });
    const [mark] = await tx
      .delete(externalWatches)
      .where(and(eq(externalWatches.titleId, titleId), eq(externalWatches.viewerId, viewerId), eq(externalWatches.fromDismiss, false)))
      .returning();

    const undo: Undo = () =>
      getDb().transaction(async (tx) => {
        await lockTitle(tx, titleId);
        // An audience given since stays
        if (after && (await decidedAt(titleId, tx)) === written) {
          if (before) await writeManualAudience(titleId, before, tx);
          else await deleteAudience(titleId, tx);
        }
        if (alone) await tx.delete(titleOpinions).where(and(answer, eq(titleOpinions.updatedAt, at)));
        // An answer given since is newer, and stays
        if (opinion) await loadOpinion(opinion, tx);
        if (mark) await tx.insert(externalWatches).values(mark).onConflictDoNothing();
        return true;
      });
    return { undo };
  });
}
