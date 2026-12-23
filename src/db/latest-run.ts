import { and, asc, desc, eq } from 'drizzle-orm';
import { getDb } from './index.js';
import { recommendationItems, recommendationRuns } from './schema/index.js';

/** The row's items in rank order, from the most recent succeeded run. Empty when there is none. */
export function latestRun(rowId: string): Promise<(typeof recommendationItems.$inferSelect)[]> {
  const db = getDb();
  const latest = db
    .select({ id: recommendationRuns.id })
    .from(recommendationRuns)
    .where(eq(recommendationRuns.outcome, 'succeeded'))
    .orderBy(desc(recommendationRuns.createdAt), desc(recommendationRuns.id))
    .limit(1);
  return db
    .select()
    .from(recommendationItems)
    .where(and(eq(recommendationItems.rowId, rowId), eq(recommendationItems.runId, latest)))
    .orderBy(asc(recommendationItems.rank));
}
