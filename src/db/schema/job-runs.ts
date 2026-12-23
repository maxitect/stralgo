import { integer, pgEnum, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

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
  episodesAdded: integer('episodes_added').notNull().default(0),
  episodesUpdated: integer('episodes_updated').notNull().default(0),
});
