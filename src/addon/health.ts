import { desc } from 'drizzle-orm';
import { FIRST_HOUSEHOLD, householdDb } from '../db/index.js';
import { latestSucceededRun } from '../db/latest-run.js';
import { jobRuns } from '../db/schema/index.js';

/** Public: job names, outcomes and times only. Never an error message, a title or a viewer (SPEC §8.1). */
export async function health() {
  const db = householdDb(FIRST_HOUSEHOLD);
  const run = await latestSucceededRun(db);
  const jobs = await db
    .selectDistinctOn([jobRuns.jobName], {
      name: jobRuns.jobName,
      outcome: jobRuns.outcome,
      startedAt: jobRuns.startedAt,
      finishedAt: jobRuns.finishedAt,
    })
    .from(jobRuns)
    .orderBy(jobRuns.jobName, desc(jobRuns.startedAt), desc(jobRuns.id));
  return {
    status: 'ok',
    latestRunAgeSeconds: run ? Math.max(0, Math.round((Date.now() - run.createdAt.getTime()) / 1000)) : null,
    jobs,
  };
}
