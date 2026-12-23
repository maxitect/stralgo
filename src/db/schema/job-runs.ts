import { sql } from 'drizzle-orm';
import { check, integer, pgEnum, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

export const jobOutcome = pgEnum('job_outcome', ['running', 'succeeded', 'failed']);

export const jobRuns = pgTable('job_runs', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  jobName: text('job_name').notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  outcome: jobOutcome('outcome').notNull().default('running'),
  error: text('error'),
  rowsRead: integer('rows_read').notNull().default(0),
  rowsWritten: integer('rows_written').notNull().default(0),
  rowsSkipped: integer('rows_skipped').notNull().default(0),
});

export const jobRunCounter = pgEnum('job_run_counter', ['episodes_added', 'episodes_updated']);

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
    check('job_run_counts_value_check', sql`${table.value} >= 0`),
  ],
);
