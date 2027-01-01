import { sql } from 'drizzle-orm';
import { check, integer, pgEnum, pgTable, primaryKey, text, timestamp, unique, foreignKey } from 'drizzle-orm/pg-core';
import { givenBy } from './given.js';
import { opinion } from './opinions.js';
import { recommendationRuns } from './recommendations.js';
import { titles } from './titles.js';
import { viewers } from './viewers.js';
import { householdId, ofHousehold } from './households.js';
import { users } from './auth.js';

export const verdict = pgEnum('verdict', ['yes', 'maybe', 'no', 'unknown', 'seen']);

// Milliseconds, so that a time survives the trip through JavaScript and an export
const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

// SPEC §9.5: would the viewer watch a title of a run's rows. History is only added to
export const verdicts = pgTable(
  'verdicts',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    viewerId: integer('viewer_id').notNull(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    // Null when the verdict was imported from another database, which has runs of its own. The title is an item of the
    // run, of its main rows or a favourite's: a trigger refuses another (SPEC §10.3)
    runId: integer('run_id'),
    // The run's time, copied by a trigger, and the row it was asked under, which the same trigger checks (SPEC §10.3)
    runAt: time('run_at')
      .notNull()
      .default(sql`NULL`),
    rowId: text('row_id')
      .notNull()
      .default(sql`NULL`),
    // Null takes the verdict back
    verdict: verdict('verdict'),
    answeredAt: time('answered_at').notNull(),
    givenBy: givenBy(),
    householdId: householdId(),
  },
  (table) => [
    unique().on(table.viewerId, table.titleId, table.runAt, table.answeredAt),
    ofHousehold(),
    foreignKey({
      name: 'verdicts_given_by_household_fk',
      columns: [table.householdId, table.givenBy],
      foreignColumns: [users.householdId, users.id],
    }),
    foreignKey({
      name: 'verdicts_run_id_household_fk',
      columns: [table.householdId, table.runId],
      foreignColumns: [recommendationRuns.householdId, recommendationRuns.id],
    }),
    foreignKey({
      name: 'verdicts_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

// SPEC §9.5, _I've seen it_: the rating given with a verdict `seen`, and the answer it wrote over, for the undo. It
// holds only while the answer in `title_opinions` was last given at `said_at`
export const seenRatings = pgTable(
  'seen_ratings',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    viewerId: integer('viewer_id').notNull(),
    saidAt: time('said_at').notNull(),
    previousOpinion: opinion('previous_opinion'),
    previousCreatedAt: time('previous_created_at'),
    previousUpdatedAt: time('previous_updated_at'),
    previousConfirmedAt: time('previous_confirmed_at'),
    previousGivenBy: givenBy('previous_given_by'),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.titleId, table.viewerId] }),
    check(
      'seen_ratings_previous_check',
      sql`(${table.previousOpinion} is null) = (${table.previousCreatedAt} is null) and (${table.previousOpinion} is null) = (${table.previousUpdatedAt} is null)`,
    ),
    ofHousehold(),
    foreignKey({
      name: 'seen_ratings_previous_given_by_household_fk',
      columns: [table.householdId, table.previousGivenBy],
      foreignColumns: [users.householdId, users.id],
    }),
    foreignKey({
      name: 'seen_ratings_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);
