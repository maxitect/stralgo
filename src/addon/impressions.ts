import { getWriteDb } from '../db/index.js';
import { impressions } from '../db/schema/index.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';

/** The calendar day of the instant in the time zone, as `YYYY-MM-DD`. */
const dayIn = (timeZone: string, instant: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);

/**
 * Logs the first titles of a served row, once per title, row and day (SPEC §6.6). The one write on a request path:
 * it never rejects, so the caller need not wait for it.
 */
export async function recordImpressions(rowId: string, titleIds: readonly string[], timeZone: string): Promise<void> {
  try {
    const shownOn = dayIn(timeZone, new Date());
    const rows = titleIds
      .slice(0, params.impression_depth)
      .map((titleId, index) => ({ titleId, rowId, position: index + 1, shownOn }))
      // One order for every insert, so that two overlapping ones cannot deadlock
      .sort((a, b) => a.titleId.localeCompare(b.titleId));
    if (rows.length) await getWriteDb().insert(impressions).values(rows).onConflictDoNothing();
  } catch (error) {
    console.error(`Impressions not recorded: ${errorMessage(error)}`);
  }
}
