import { and, asc, desc, eq, getTableColumns, gte, inArray } from 'drizzle-orm';
import type { HouseholdDb } from './index.js';
import { curatorPicks, curatorRuns, titleOpinions, viewers } from './schema/index.js';

/** The valid picks of the latest successful run, in the order the curator gave them. */
export async function latestPicks(db: HouseholdDb) {
  const [run] = await db
    .select({ id: curatorRuns.id, startedAt: curatorRuns.startedAt })
    .from(curatorRuns)
    .where(eq(curatorRuns.status, 'succeeded'))
    .orderBy(desc(curatorRuns.startedAt), desc(curatorRuns.id))
    .limit(1);
  if (!run) return [];
  const picks = await db
    .select()
    .from(curatorPicks)
    .where(and(eq(curatorPicks.runId, run.id), eq(curatorPicks.outcome, 'valid')))
    .orderBy(asc(curatorPicks.position));
  return picks.map((pick) => ({ ...pick, pickedAt: run.startedAt }));
}

/** The valid picks of the successful runs started from `since` on, oldest first. A failed run's picks never count. */
export const picksSince = (db: HouseholdDb, since: Date) =>
  db
    .select({ ...getTableColumns(curatorPicks), pickedAt: curatorRuns.startedAt })
    .from(curatorPicks)
    .innerJoin(curatorRuns, eq(curatorRuns.id, curatorPicks.runId))
    .where(and(eq(curatorRuns.status, 'succeeded'), eq(curatorPicks.outcome, 'valid'), gte(curatorRuns.startedAt, since)))
    .orderBy(asc(curatorRuns.startedAt), asc(curatorRuns.id), asc(curatorPicks.position));

/**
 * The answers of active viewers that turn a title down (SPEC §7.2), oldest first: on the given titles, or on any.
 */
export const turnedDownAnswers = (db: HouseholdDb, titleIds?: string[]) =>
  db
    .select({ titleId: titleOpinions.titleId, viewerId: titleOpinions.viewerId, answeredAt: titleOpinions.updatedAt })
    .from(titleOpinions)
    .innerJoin(viewers, eq(viewers.id, titleOpinions.viewerId))
    .where(
      and(
        eq(viewers.active, true),
        inArray(titleOpinions.opinion, ['disliked', 'not_interested']),
        titleIds && inArray(titleOpinions.titleId, titleIds),
      ),
    )
    .orderBy(asc(titleOpinions.updatedAt), asc(titleOpinions.titleId), asc(titleOpinions.viewerId));
