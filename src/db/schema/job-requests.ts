import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

// A job a person asked for on a page. The scheduler runs it, one at a time and never beside a chain (SPEC §10.4)
export const jobRequests = pgTable(
  'job_requests',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    jobName: text('job_name').notNull(),
    // The job's one argument, empty when it takes none
    argument: text('argument').notNull().default(''),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    // The request stands for answers still coming in, and waits until they stop. Null: as soon as the scheduler is free
    notBefore: timestamp('not_before', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    // A second tap while the first waits asks for nothing more
    uniqueIndex('job_requests_waiting_unique').on(table.jobName, table.argument).where(sql`${table.startedAt} is null`),
    check('job_requests_finished_check', sql`${table.finishedAt} is null or ${table.startedAt} is not null`),
  ],
);
