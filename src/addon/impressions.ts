import { dayIn } from '../day.js';
import { type HouseholdDb, householdWriteDb } from '../db/index.js';
import { impressions } from '../db/schema/index.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';

/**
 * Logs the first titles of a served row, once per title, row and day (SPEC §6.6). It never rejects, so the
 * caller need not wait for it.
 */
export async function recordImpressions(db: HouseholdDb, rowId: string, titleIds: readonly string[], timeZone: string): Promise<void> {
  try {
    const shownOn = dayIn(timeZone, new Date());
    const rows = titleIds
      .slice(0, params.impression_depth)
      .map((titleId, index) => ({ titleId, rowId, position: index + 1, shownOn }))
      // One order for every insert, so that two overlapping ones cannot deadlock
      .sort((a, b) => a.titleId.localeCompare(b.titleId));
    if (rows.length) await householdWriteDb(db.household).insert(impressions).values(rows).onConflictDoNothing();
  } catch (error) {
    console.error(`Impressions not recorded: ${errorMessage(error)}`);
  }
}
