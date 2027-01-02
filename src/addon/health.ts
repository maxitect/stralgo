import { desc } from 'drizzle-orm';
import { listHouseholds } from '../db/households.js';
import { FIRST_HOUSEHOLD, householdDb } from '../db/index.js';
import { latestSucceededRun } from '../db/latest-run.js';
import { jobRuns } from '../db/schema/index.js';

const latestRuns = (household: number) =>
  householdDb(household)
    .selectDistinctOn([jobRuns.jobName], {
      name: jobRuns.jobName,
      outcome: jobRuns.outcome,
      startedAt: jobRuns.startedAt,
      finishedAt: jobRuns.finishedAt,
    })
    .from(jobRuns)
    .orderBy(jobRuns.jobName, desc(jobRuns.startedAt), desc(jobRuns.id));
type Run = Awaited<ReturnType<typeof latestRuns>>[number];

const BADNESS: Record<Run['outcome'], number> = { failed: 3, running: 2, left_out: 1, succeeded: 0 };

/**
 * Public: job names, outcomes and times only. Never an error message, a title or a viewer, nor how many households there
 * are (SPEC §8.1). With several, the worst last outcome of each job and the oldest latest run. One without rows yet is
 * still being set up, and is left out.
 */
export async function health() {
  const jobs = new Map<string, Run>();
  const made: Date[] = [];
  for (const { id } of await listHouseholds()) {
    const run = await latestSucceededRun(householdDb(id));
    if (run) made.push(run.createdAt);
    else if (id !== FIRST_HOUSEHOLD) continue;
    for (const job of await latestRuns(id)) {
      const held = jobs.get(job.name);
      if (!held || BADNESS[job.outcome] > BADNESS[held.outcome]) jobs.set(job.name, job);
    }
  }
  const oldest = made.length ? Math.min(...made.map((date) => date.getTime())) : undefined;
  return {
    status: 'ok',
    latestRunAgeSeconds: oldest === undefined ? null : Math.max(0, Math.round((Date.now() - oldest) / 1000)),
    jobs: [...jobs.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}
