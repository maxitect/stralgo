import { givenBy } from './given.js';
import { foreignKey, integer, pgEnum, pgTable, primaryKey, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { titles } from './titles.js';
import { verdict } from './verdicts.js';
import { viewers } from './viewers.js';
import { householdId, ofHousehold } from './households.js';
import { users } from './auth.js';

export const versionName = pgEnum('version_name', ['standard', 'chance', 'engine', 'linear', 'tabpfn']);
export const versionSide = pgEnum('version_side', ['present', 'version']);

// SPEC §9.7: a comparison of the served engine with another version of it. None of this is a recommendation run, so
// nothing that serves or learns reads it. All three are histories, only added to
export const versionRuns = pgTable(
  'version_runs',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    version: versionName('version').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    householdId: householdId(),
  },
  (table) => [ofHousehold(), unique('version_runs_household_id_unique').on(table.householdId, table.id)],
);

/** The titles that one side alone put in the first places of a viewer's rows. */
export const versionTitles = pgTable(
  'version_titles',
  {
    versionRunId: integer('version_run_id').notNull(),
    viewerId: integer('viewer_id').notNull(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    side: versionSide('side').notNull(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.versionRunId, table.viewerId, table.titleId] }),
    ofHousehold(),
    unique('version_titles_household_unique').on(
      table.householdId,
      table.versionRunId,
      table.viewerId,
      table.titleId,
    ),
    foreignKey({
      name: 'version_titles_version_run_id_household_fk',
      columns: [table.householdId, table.versionRunId],
      foreignColumns: [versionRuns.householdId, versionRuns.id],
    }),
    foreignKey({
      name: 'version_titles_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

export const versionVerdicts = pgTable(
  'version_verdicts',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    versionRunId: integer('version_run_id').notNull(),
    viewerId: integer('viewer_id').notNull(),
    titleId: text('title_id').notNull(),
    // Null takes the verdict back
    verdict: verdict('verdict'),
    // Milliseconds, as `verdicts.answered_at`
    answeredAt: timestamp('answered_at', { withTimezone: true, precision: 3 }).notNull(),
    givenBy: givenBy(),
    householdId: householdId(),
  },
  (table) => [
    foreignKey({
      name: 'version_verdicts_title_fk',
      columns: [table.householdId, table.versionRunId, table.viewerId, table.titleId],
      foreignColumns: [versionTitles.householdId, versionTitles.versionRunId, versionTitles.viewerId, versionTitles.titleId],
    }),
    unique().on(table.versionRunId, table.viewerId, table.titleId, table.answeredAt),
    ofHousehold(),
    foreignKey({
      name: 'version_verdicts_given_by_household_fk',
      columns: [table.householdId, table.givenBy],
      foreignColumns: [users.householdId, users.id],
    }),
  ],
);
