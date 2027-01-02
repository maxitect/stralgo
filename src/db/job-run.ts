import { and, desc, eq, gte, inArray, ne, type SQL, sql } from 'drizzle-orm';
import { errorMessage } from '../error-message.js';
import type { HouseholdDb } from './index.js';
import { jobRunCounter, jobRunCounts, jobRuns } from './schema/index.js';

type JobCounts = Pick<typeof jobRuns.$inferSelect, 'rowsRead' | 'rowsWritten' | 'rowsSkipped'> & {
  counters: Partial<Record<(typeof jobRunCounts.$inferSelect)['counter'], number>>;
  /** What the job was to pay for had no room in the household's limit (SPEC §10.4). */
  leftOut: boolean;
};

// SPEC §10.4: what the instance runs once, whatever the number of households
const OF_INSTANCE =
  /^(ratings|imdb-genres|wiki-genres|backup|prune-lookups|backfill|learner-check|learner-for-all|categories(-next|:ask)?|expand tmdb_discover tmdb_trending people)( |$)/;

export const isOfInstance = (jobName: string) => OF_INSTANCE.test(jobName);

/** Whose a run or a request is: the household's it was for, or nobody's. */
export const householdOf = (db: HouseholdDb, jobName: string): number | null => (isOfInstance(jobName) ? null : db.household);

/** Runs a job and records it in `job_runs`. A row count the job does not return stays 0, and a counter has no row. */
export async function withJobRun(db: HouseholdDb, name: string, fn: () => Promise<Partial<JobCounts> | void>): Promise<void> {
  const [run] = await db.insert(jobRuns).values({ jobName: name, householdId: householdOf(db, name) }).returning({ id: jobRuns.id });
  const finish = (values: Partial<typeof jobRuns.$inferInsert>, on: Pick<typeof db, 'update'> = db) =>
    on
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
  const { counters = {}, leftOut = false, ...rowCounts } = counts ?? {};
  const counted = jobRunCounter.enumValues.flatMap((counter) => {
    const value = counters[counter];
    return value === undefined ? [] : [{ jobRunId: run!.id, counter, value }];
  });
  await db.transaction(async (tx) => {
    if (counted.length) await tx.insert(jobRunCounts).values(counted);
    await finish({ ...rowCounts, outcome: leftOut ? 'left_out' : 'succeeded' }, tx);
  });
}

/**
 * Whether a chain of jobs needs no run for the time `since`: every job has succeeded from then on, or one has failed
 * after those before it ran. A failure alone says nothing, because another chain may hold the same job. A row left
 * `running` by a killed process does not count, unless `startedCounts`: for a chain that must not be repeated.
 */
export async function chainRanSince(
  db: HouseholdDb,
  jobNames: readonly string[],
  since: Date,
  startedCounts = false,
): Promise<boolean> {
  const runs = await db
    .select({ jobName: jobRuns.jobName, outcome: jobRuns.outcome })
    .from(jobRuns)
    .where(
      and(
        inArray(jobRuns.jobName, [...jobNames]),
        gte(jobRuns.startedAt, since),
        startedCounts ? undefined : ne(jobRuns.outcome, 'running'),
      ),
    );
  for (const name of jobNames) {
    const outcomes = runs.filter((run) => run.jobName === name).map((run) => run.outcome);
    if (!outcomes.length) return false;
    if (outcomes.includes('failed')) return true;
  }
  return true;
}

/** The latest run of each of the jobs that has run at all. */
export const latestJobRuns = (db: HouseholdDb, jobNames: string[]) =>
  db
    .selectDistinctOn([jobRuns.jobName], { jobName: jobRuns.jobName, outcome: jobRuns.outcome })
    .from(jobRuns)
    .where(inArray(jobRuns.jobName, jobNames))
    .orderBy(jobRuns.jobName, desc(jobRuns.startedAt), desc(jobRuns.id));

/**
 * The latest run of every job that has run, and its latest run that ended: a run under way says nothing yet of whether
 * the job works.
 */
export async function jobHistory(db: HouseholdDb) {
  const columns = {
    jobName: jobRuns.jobName,
    outcome: jobRuns.outcome,
    startedAt: jobRuns.startedAt,
    finishedAt: jobRuns.finishedAt,
    error: jobRuns.error,
    rowsRead: jobRuns.rowsRead,
  };
  const latest = (where?: SQL) =>
    db
      .selectDistinctOn([jobRuns.jobName], columns)
      .from(jobRuns)
      .where(where)
      .orderBy(jobRuns.jobName, desc(jobRuns.startedAt), desc(jobRuns.id));
  return { runs: await latest(), ended: await latest(ne(jobRuns.outcome, 'running')) };
}

/** How often the job started in the last day, whoever asked for it. */
export const runsInLastDay = (db: HouseholdDb, jobName: string) =>
  db.$count(jobRuns, and(eq(jobRuns.jobName, jobName), gte(jobRuns.startedAt, sql`now() - interval '1 day'`)));

/** The runs of the job since the time that never ended: one under way, and those that a killed process left. */
export const unendedRuns = (db: HouseholdDb, jobName: string, since: Date) =>
  db.$count(jobRuns, and(eq(jobRuns.jobName, jobName), eq(jobRuns.outcome, 'running'), gte(jobRuns.startedAt, since)));

/** The runs of the job since the time that did not succeed, one under way among them. */
export const unsuccessfulRuns = (db: HouseholdDb, jobName: string, since: Date) =>
  db.$count(jobRuns, and(eq(jobRuns.jobName, jobName), ne(jobRuns.outcome, 'succeeded'), gte(jobRuns.startedAt, since)));

/** When the job last succeeded. */
export async function lastSuccess(db: HouseholdDb, jobName: string): Promise<Date | undefined> {
  const [found] = await db
    .select({ finishedAt: jobRuns.finishedAt })
    .from(jobRuns)
    .where(and(eq(jobRuns.jobName, jobName), eq(jobRuns.outcome, 'succeeded')))
    .orderBy(desc(jobRuns.finishedAt))
    .limit(1);
  return found?.finishedAt ?? undefined;
}

/** When a run of any of the jobs last started, however it ended. */
export async function lastStart(db: HouseholdDb, jobNames: string[]): Promise<Date | undefined> {
  const [found] = await db
    .select({ startedAt: jobRuns.startedAt })
    .from(jobRuns)
    .where(inArray(jobRuns.jobName, jobNames))
    .orderBy(desc(jobRuns.startedAt))
    .limit(1);
  return found?.startedAt;
}
