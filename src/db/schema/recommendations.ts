import { sql } from 'drizzle-orm';
import { check, doublePrecision, index, integer, pgTable, primaryKey, text, timestamp, unique, foreignKey } from 'drizzle-orm/pg-core';
import { jobOutcome } from './job-runs.js';
import { titles } from './titles.js';
import { householdId, ofHousehold } from './households.js';

export const recommendationRuns = pgTable(
  'recommendation_runs',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    engine: text('engine').notNull(),
    outcome: jobOutcome('outcome').notNull().default('running'),
    householdId: householdId(),
  },
  (table) => [ofHousehold(), unique('recommendation_runs_household_id_unique').on(table.householdId, table.id)],
);

const itemColumns = () => ({
  runId: integer('run_id').notNull(),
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
  householdId: householdId(),
});

export const recommendationItems = pgTable('recommendation_items', itemColumns(), (table) => [
  primaryKey({ columns: [table.runId, table.rowId, table.rank] }),
  // SPEC §2.3: a title appears in at most one of the main rows
  unique().on(table.runId, table.titleId),
  ofHousehold(),
  foreignKey({
    name: 'recommendation_items_run_id_household_fk',
    columns: [table.householdId, table.runId],
    foreignColumns: [recommendationRuns.householdId, recommendationRuns.id],
  }),
]);

// SPEC §2.3: the run's rows of the favourites. A title may stand in several, so they are kept apart
export const favouriteRowItems = pgTable('favourite_row_items', itemColumns(), (table) => [
  primaryKey({ columns: [table.runId, table.rowId, table.rank] }),
  unique().on(table.runId, table.rowId, table.titleId),
  index().on(table.runId, table.titleId),
  check('favourite_row_items_row', sql`${table.rowId} like 'fav-%'`),
  ofHousehold(),
  foreignKey({
    name: 'favourite_row_items_run_id_household_fk',
    columns: [table.householdId, table.runId],
    foreignColumns: [recommendationRuns.householdId, recommendationRuns.id],
  }),
]);

// The current run's picks that the median rule kept out of the picks row (SPEC §7.3), for the admin's Watch page. Such a pick
// may still be an item of another row, so it cannot be a row of `recommendation_items`
export const recommendationOffTastePicks = pgTable(
  'recommendation_off_taste_picks',
  {
    runId: integer('run_id').notNull(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.titleId] }),
    ofHousehold(),
    foreignKey({
      name: 'recommendation_off_taste_picks_run_id_household_fk',
      columns: [table.householdId, table.runId],
      foreignColumns: [recommendationRuns.householdId, recommendationRuns.id],
    }),
  ],
);
