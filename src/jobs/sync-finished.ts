import { z } from 'zod';
import { requestJob, SYNC_AGAIN, SYNC_FINISHED, takeStarted } from '../db/job-requests.js';
import { changedSince } from '../db/library-changes.js';
import { params } from '../engine/params.js';

/**
 * Reads the library after a player told of a finished title (SPEC §4.4). The app may write the library after its
 * event: a first look that finds nothing new of the title asks for a second, and the daily run is the third.
 */
export async function syncFinished(
  jobName: typeof SYNC_FINISHED | typeof SYNC_AGAIN,
  args: string[],
  readLibrary: () => Promise<void>,
): Promise<void> {
  const titleId = z.string().regex(/^tt\d+$/).parse(args[0]);
  const toldAt = (await takeStarted(jobName, titleId)) ?? new Date();
  try {
    await readLibrary();
  } finally {
    if (jobName === SYNC_FINISHED && !(await changedSince(titleId, toldAt))) {
      await requestJob(SYNC_AGAIN, titleId, new Date(Date.now() + params.finished_sync_again_minutes * 60_000));
    }
  }
}
