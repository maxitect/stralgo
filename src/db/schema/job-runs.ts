import { sql } from 'drizzle-orm';
import { check, integer, pgEnum, pgPolicy, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { householdIdOrNone, ofHouseholdOrNone } from './households.js';

// `left_out`: a paid run that the household's limit has no room for (SPEC §10.4)
export const jobOutcome = pgEnum('job_outcome', ['running', 'succeeded', 'failed', 'left_out']);

// `outcome` follows from `finished_at` and `error`, and the check keeps the three in step (SPEC §10.3)
export const jobRuns = pgTable(
  'job_runs',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    jobName: text('job_name').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    outcome: jobOutcome('outcome').notNull().default('running'),
    error: text('error'),
    rowsRead: integer('rows_read').notNull().default(0),
    rowsWritten: integer('rows_written').notNull().default(0),
    rowsSkipped: integer('rows_skipped').notNull().default(0),
    // None for the work of the instance
    householdId: householdIdOrNone(),
  },
  (table) => [
    ofHouseholdOrNone(),
    check(
      'job_runs_outcome_check',
      sql`case ${table.outcome}
        when 'running' then ${table.finishedAt} is null and ${table.error} is null
        when 'failed' then ${table.finishedAt} is not null and ${table.error} is not null
        else ${table.finishedAt} is not null and ${table.error} is null
      end`,
    ),
  ],
);

export const jobRunCounter = pgEnum('job_run_counter', [
  'episodes_added',
  'episodes_updated',
  'ratings_inserted',
  'ratings_updated',
  'titles_embedded',
  'titles_reembedded',
  'titles_unchanged',
  'titles_failed',
]);

// Counts that only some jobs have. Those every job has are columns of `job_runs`
export const jobRunCounts = pgTable(
  'job_run_counts',
  {
    jobRunId: integer('job_run_id')
      .notNull()
      .references(() => jobRuns.id),
    counter: jobRunCounter('counter').notNull(),
    value: integer('value').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.jobRunId, table.counter] }),
    pgPolicy('of_household', { using: sql`exists (select 1 from job_runs where job_runs.id = job_run_id)` }),
    check('job_run_counts_value_check', sql`${table.value} >= 0`),
  ],
);
