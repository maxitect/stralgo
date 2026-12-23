import { and, asc, desc, eq, getTableColumns } from 'drizzle-orm';
import { getDb } from './index.js';
import { recommendationItems, recommendationOffTastePicks, recommendationRuns, titles } from './schema/index.js';

/** The most recent succeeded run, if any. */
export async function latestSucceededRun(): Promise<typeof recommendationRuns.$inferSelect | undefined> {
  const [run] = await getDb()
    .select()
    .from(recommendationRuns)
    .where(eq(recommendationRuns.outcome, 'succeeded'))
    .orderBy(desc(recommendationRuns.createdAt), desc(recommendationRuns.id))
    .limit(1);
  return run;
}

/** The row's items in rank order, from the most recent succeeded run. Empty when there is none. */
export async function latestRun(rowId: string): Promise<(typeof recommendationItems.$inferSelect)[]> {
  const run = await latestSucceededRun();
  if (!run) return [];
  return getDb()
    .select()
    .from(recommendationItems)
    .where(and(eq(recommendationItems.rowId, rowId), eq(recommendationItems.runId, run.id)))
    .orderBy(asc(recommendationItems.rank));
}

/**
 * The latest succeeded run and every item of it, with its title's name, by row and rank, and the names of the picks
 * it left out as off taste.
 */
export async function latestRunItems() {
  const run = await latestSucceededRun();
  if (!run) return;
  const items = await getDb()
    .select({ ...getTableColumns(recommendationItems), name: titles.name })
    .from(recommendationItems)
    .innerJoin(titles, eq(titles.imdbId, recommendationItems.titleId))
    .where(eq(recommendationItems.runId, run.id))
    .orderBy(asc(recommendationItems.rowId), asc(recommendationItems.rank));
  const offTaste = await getDb()
    .select({ name: titles.name })
    .from(recommendationOffTastePicks)
    .innerJoin(titles, eq(titles.imdbId, recommendationOffTastePicks.titleId))
    .where(eq(recommendationOffTastePicks.runId, run.id))
    .orderBy(asc(titles.name), asc(titles.imdbId));
  return { run, items, offTaste };
}
