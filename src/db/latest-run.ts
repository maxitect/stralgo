import { and, asc, desc, eq, getTableColumns } from 'drizzle-orm';
import type { HouseholdDb } from './index.js';
import { isShelfRow } from '../engine/shelves.js';
import { favouriteRowItems, recommendationItems, recommendationOffTastePicks, recommendationRuns, titles } from './schema/index.js';

/** The most recent succeeded run, if any. */
export async function latestSucceededRun(db: HouseholdDb): Promise<typeof recommendationRuns.$inferSelect | undefined> {
  const [run] = await db
    .select()
    .from(recommendationRuns)
    .where(eq(recommendationRuns.outcome, 'succeeded'))
    .orderBy(desc(recommendationRuns.createdAt), desc(recommendationRuns.id))
    .limit(1);
  return run;
}

/** The row's items in rank order, from the most recent succeeded run. Empty when there is none. */
export async function latestRun(db: HouseholdDb, rowId: string): Promise<(typeof recommendationItems.$inferSelect)[]> {
  const run = await latestSucceededRun(db);
  if (!run) return [];
  const items = isShelfRow(rowId) ? favouriteRowItems : recommendationItems;
  return db
    .select()
    .from(items)
    .where(and(eq(items.rowId, rowId), eq(items.runId, run.id)))
    .orderBy(asc(items.rank));
}

/**
 * The latest succeeded run and every item of it, with its title's name, by row and rank, and the names of the picks
 * it left out as off taste.
 */
export async function latestRunItems(db: HouseholdDb) {
  const run = await latestSucceededRun(db);
  if (!run) return;
  const read = (table: typeof recommendationItems | typeof favouriteRowItems) =>
    db
      .select({ ...getTableColumns(table), name: titles.name })
      .from(table)
      .innerJoin(titles, eq(titles.imdbId, table.titleId))
      .where(eq(table.runId, run.id))
      .orderBy(asc(table.rowId), asc(table.rank));
  // The main rows first: a title's place is the first that is found
  const items = [...(await read(recommendationItems)), ...(await read(favouriteRowItems))];
  const offTaste = await db
    .select({ name: titles.name })
    .from(recommendationOffTastePicks)
    .innerJoin(titles, eq(titles.imdbId, recommendationOffTastePicks.titleId))
    .where(eq(recommendationOffTastePicks.runId, run.id))
    .orderBy(asc(titles.name), asc(titles.imdbId));
  return { run, items, offTaste };
}
