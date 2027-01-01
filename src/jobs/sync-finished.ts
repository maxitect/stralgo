import { requestJob, SYNC_AGAIN, SYNC_FINISHED, takeFinished } from '../db/job-requests.js';
import { runsInLastDay } from '../db/job-run.js';
import { changedSince } from '../db/library-changes.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import type { HouseholdDb } from '../db/index.js';

/**
 * Reads the library once for all the finished titles that players told of (SPEC §4.4). The app may write the library
 * after its event: a title of which the first look finds nothing new asks for a second, and the daily run is the third.
 * Those found are passed to `tellNow`, whose failure reaches nothing else.
 */
export async function syncFinished(
  db: HouseholdDb,
  jobName: typeof SYNC_FINISHED | typeof SYNC_AGAIN,
  readLibrary: () => Promise<void>,
  tellNow: (titleIds: string[]) => Promise<void>,
): Promise<void> {
  const told = await takeFinished(db, jobName);
  if ((await runsInLastDay(db, 'sync')) >= params.finished_syncs_per_day) {
    console.warn('sync: the players asked for too many in a day, the rest is left to the daily run');
    return;
  }
  const found: string[] = [];
  try {
    await readLibrary();
  } finally {
    const again = new Date(Date.now() + params.finished_sync_again_minutes * 60_000);
    for (const { titleId, toldAt } of told) {
      if (await changedSince(db, titleId, toldAt)) found.push(titleId);
      else if (jobName === SYNC_FINISHED) await requestJob(db, SYNC_AGAIN, titleId, again);
    }
  }
  if (found.length) {
    await tellNow(found).catch((error: unknown) => console.error(`push: ${errorMessage(error)}`));
  }
}
