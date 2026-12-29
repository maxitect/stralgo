import { givenBy } from './given.js';
import { foreignKey, integer, pgEnum, pgTable, primaryKey, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { titles } from './titles.js';
import { verdict } from './verdicts.js';
import { viewers } from './viewers.js';

export const versionName = pgEnum('version_name', ['standard', 'chance', 'engine', 'linear', 'tabpfn']);
export const versionSide = pgEnum('version_side', ['present', 'version']);

// SPEC §9.7: a comparison of the served engine with another version of it. None of this is a recommendation run, so
// nothing that serves or learns reads it. All three are histories, only added to
export const versionRuns = pgTable('version_runs', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  version: versionName('version').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** The titles that one side alone put in the first places of a viewer's rows. */
export const versionTitles = pgTable(
  'version_titles',
  {
    versionRunId: integer('version_run_id')
      .notNull()
      .references(() => versionRuns.id),
    viewerId: integer('viewer_id')
      .notNull()
      .references(() => viewers.id),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    side: versionSide('side').notNull(),
  },
  (table) => [primaryKey({ columns: [table.versionRunId, table.viewerId, table.titleId] })],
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
  },
  (table) => [
    foreignKey({
      name: 'version_verdicts_title_fk',
      columns: [table.versionRunId, table.viewerId, table.titleId],
      foreignColumns: [versionTitles.versionRunId, versionTitles.viewerId, versionTitles.titleId],
    }),
    unique().on(table.versionRunId, table.viewerId, table.titleId, table.answeredAt),
  ],
);
