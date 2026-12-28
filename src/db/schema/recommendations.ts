import { doublePrecision, integer, pgTable, primaryKey, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { jobOutcome } from './job-runs.js';
import { titles } from './titles.js';

export const recommendationRuns = pgTable('recommendation_runs', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  engine: text('engine').notNull(),
  outcome: jobOutcome('outcome').notNull().default('running'),
});

export const recommendationItems = pgTable(
  'recommendation_items',
  {
    runId: integer('run_id')
      .notNull()
      .references(() => recommendationRuns.id),
    rowId: text('row_id').notNull(),
    rank: integer('rank').notNull(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    reason: text('reason').notNull(),
    // SPEC §6.4 breakdown, the one stored derived value
    score: doublePrecision('score'),
    taste: doublePrecision('taste'),
    quality: doublePrecision('quality'),
    freshness: doublePrecision('freshness'),
    intent: doublePrecision('intent'),
    curator: doublePrecision('curator'),
    people: doublePrecision('people'),
    decay: doublePrecision('decay'),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.rowId, table.rank] }),
    // SPEC §2.3: a title appears in at most one row
    unique().on(table.runId, table.titleId),
  ],
);

// The current run's picks that the median rule kept out of the picks row (SPEC §7.3), for the admin's Watch page. Such a pick
// may still be an item of another row, so it cannot be a row of `recommendation_items`
export const recommendationOffTastePicks = pgTable(
  'recommendation_off_taste_picks',
  {
    runId: integer('run_id')
      .notNull()
      .references(() => recommendationRuns.id),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
  },
  (table) => [primaryKey({ columns: [table.runId, table.titleId] })],
);
