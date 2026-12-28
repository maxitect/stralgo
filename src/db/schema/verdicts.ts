import { sql } from 'drizzle-orm';
import { integer, pgEnum, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { givenBy } from './given.js';
import { recommendationRuns } from './recommendations.js';
import { titles } from './titles.js';
import { viewers } from './viewers.js';

export const verdict = pgEnum('verdict', ['yes', 'maybe', 'no', 'unknown']);

// Milliseconds, so that a time survives the trip through JavaScript and an export
const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

// SPEC §9.5: would the viewer watch a title of a run's rows. History is only added to
export const verdicts = pgTable(
  'verdicts',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    viewerId: integer('viewer_id')
      .notNull()
      .references(() => viewers.id),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    // Null when the verdict was imported from another database, which has runs of its own. The title is an item of the
    // run, of its main rows or a favourite's: a trigger refuses another (SPEC §10.3)
    runId: integer('run_id').references(() => recommendationRuns.id),
    // The run's time, copied by a trigger, and the row it was asked under, which the same trigger checks (SPEC §10.3)
    runAt: time('run_at').notNull().default(sql`NULL`),
    rowId: text('row_id').notNull().default(sql`NULL`),
    // Null takes the verdict back
    verdict: verdict('verdict'),
    answeredAt: time('answered_at').notNull(),
    givenBy: givenBy(),
  },
  (table) => [
    unique().on(table.viewerId, table.titleId, table.runAt, table.answeredAt),
  ],
);
