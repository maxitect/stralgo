import { and, eq, gte, inArray, ne, sql } from 'drizzle-orm';
import { errorMessage } from '../error-message.js';
import { getDb } from './index.js';
import { jobRuns } from './schema/index.js';

type JobCounts = Pick<
  typeof jobRuns.$inferSelect,
  'rowsRead' | 'rowsWritten' | 'rowsSkipped' | 'episodesAdded' | 'episodesUpdated'
>;

/** Runs a job and records it in `job_runs`. A count the job does not return stays 0. */
export async function withJobRun(name: string, fn: () => Promise<Partial<JobCounts> | void>): Promise<void> {
  const db = getDb();
  const [run] = await db.insert(jobRuns).values({ jobName: name }).returning({ id: jobRuns.id });
  const finish = (values: Partial<typeof jobRuns.$inferInsert>) =>
    db
      .update(jobRuns)
      .set({ ...values, finishedAt: sql`now()` })
      .where(eq(jobRuns.id, run!.id));

  let counts: Partial<JobCounts> | void;
  try {
    counts = await fn();
  } catch (error) {
    await finish({ outcome: 'failed', error: errorMessage(error) }).catch((finishError: unknown) =>
      console.error(`Cannot record the failure of job ${name}: ${errorMessage(finishError)}`),
    );
    throw error;
  }
  await finish({ ...counts, outcome: 'succeeded' });
}

/**
 * Whether a chain of jobs needs no run for the time `since`: every job has succeeded from then on, or one has failed.
 * A row left `running` by a killed process does not count.
 */
export async function chainRanSince(jobNames: readonly string[], since: Date): Promise<boolean> {
  const runs = await getDb()
    .select({ jobName: jobRuns.jobName, outcome: jobRuns.outcome })
    .from(jobRuns)
    .where(and(inArray(jobRuns.jobName, [...jobNames]), gte(jobRuns.startedAt, since), ne(jobRuns.outcome, 'running')));
  return runs.some((run) => run.outcome === 'failed') || jobNames.every((name) => runs.some((run) => run.jobName === name));
}
