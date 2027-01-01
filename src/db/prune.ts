import { and, eq, isNull, lt, notExists, or, sql } from 'drizzle-orm';
import { instanceDb } from './index.js';
import { additions, descriptionSearches, lookups } from './schema/index.js';

/**
 * Working data: what was asked more than a day ago goes, unless an addition still waits for the scheduler.
 * Every household's, in one go.
 */
export async function pruneLookups() {
  const db = instanceDb();
  const { rowCount } = await db.delete(lookups).where(
    or(
      lt(lookups.requestedAt, sql`now() - interval '7 days'`),
      and(
        lt(lookups.requestedAt, sql`now() - interval '1 day'`),
        notExists(
          db
            .select({ id: additions.id })
            .from(additions)
            .where(and(eq(additions.lookupId, lookups.id), isNull(additions.finishedAt))),
        ),
      ),
    ),
  );
  const { rowCount: described } = await db
    .delete(descriptionSearches)
    .where(lt(descriptionSearches.requestedAt, sql`now() - interval '1 day'`));
  return { rowsWritten: (rowCount ?? 0) + (described ?? 0) };
}
