import { and, eq, gte } from 'drizzle-orm';
import type { HouseholdDb } from './index.js';
import { librarySnapshots } from './schema/index.js';

/** Whether a `sync` has stored a new state of the title since then. */
export async function changedSince(db: HouseholdDb, titleId: string, since: Date): Promise<boolean> {
  const found = await db
    .select({ id: librarySnapshots.id })
    .from(librarySnapshots)
    .where(and(eq(librarySnapshots.titleId, titleId), gte(librarySnapshots.capturedAt, since)))
    .limit(1);
  return found.length > 0;
}
