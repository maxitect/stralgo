import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { titles, titleType } from './titles.js';
import { viewers } from './viewers.js';

export const curatorStatus = pgEnum('curator_status', ['succeeded', 'failed']);

// SPEC §7.2 step 4
export const pickOutcome = pgEnum('pick_outcome', [
  'valid',
  'unresolved',
  'engaged',
  'repeated',
  'dismissed',
  'duplicate',
]);

const time = (name: string) => timestamp(name, { withTimezone: true }).notNull();

// The three tables are append-only: a trigger rejects UPDATE and DELETE. A run is inserted once, when it has ended
export const curatorRuns = pgTable(
  'curator_runs',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    startedAt: time('started_at'),
    finishedAt: time('finished_at'),
    status: curatorStatus('status').notNull(),
    failureReason: text('failure_reason'),
    // What the agent printed. No code reads it
    raw: text('raw').notNull(),
  },
  (table) => [
    check('curator_runs_failure_reason_check', sql`(${table.status} = 'failed') = (${table.failureReason} is not null)`),
    check('curator_runs_failure_reason_text_check', sql`${table.failureReason} <> ''`),
    check('curator_runs_finished_at_check', sql`${table.finishedAt} >= ${table.startedAt}`),
  ],
);

export const curatorPicks = pgTable(
  'curator_picks',
  {
    runId: integer('run_id')
      .notNull()
      .references(() => curatorRuns.id),
    position: integer('position').notNull(),
    // As the agent gave them
    title: text('title').notNull(),
    year: integer('year').notNull(),
    type: titleType('type').notNull(),
    // Null for the shared audience
    viewerId: integer('viewer_id').references(() => viewers.id),
    reason: text('reason').notNull(),
    // Null when the pick resolved to nothing, or to a title a failed run did not add
    titleId: text('title_id').references(() => titles.imdbId),
    outcome: pickOutcome('outcome').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.position] }),
    uniqueIndex('curator_picks_valid_title_unique')
      .on(table.runId, table.titleId)
      .where(sql`${table.outcome} = 'valid'`),
    check('curator_picks_position_check', sql`${table.position} > 0`),
    check('curator_picks_unresolved_check', sql`${table.outcome} <> 'unresolved' or ${table.titleId} is null`),
  ],
);

export const curatorPickSources = pgTable(
  'curator_pick_sources',
  {
    runId: integer('run_id').notNull(),
    position: integer('position').notNull(),
    url: text('url').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.position, table.url] }),
    foreignKey({
      // The generated name would pass Postgres's 63 characters
      name: 'curator_pick_sources_pick_fk',
      columns: [table.runId, table.position],
      foreignColumns: [curatorPicks.runId, curatorPicks.position],
    }),
  ],
);
