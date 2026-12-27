import { and, eq, gte } from 'drizzle-orm';
import { getDb } from './index.js';
import { librarySnapshots } from './schema/index.js';

/** Whether a `sync` has stored a new state of the title since then. */
export async function changedSince(titleId: string, since: Date): Promise<boolean> {
  const found = await getDb()
    .select({ id: librarySnapshots.id })
    .from(librarySnapshots)
    .where(and(eq(librarySnapshots.titleId, titleId), gte(librarySnapshots.capturedAt, since)))
    .limit(1);
  return found.length > 0;
}
