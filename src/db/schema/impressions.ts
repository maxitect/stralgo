import { sql } from 'drizzle-orm';
import { check, date, index, integer, pgTable, primaryKey, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { titles } from './titles.js';
import { householdId, ofHousehold } from './households.js';

// SPEC §6.6. Append-only: a trigger rejects UPDATE and DELETE
export const impressions = pgTable(
  'impressions',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    // The id of the row's catalog, matched whole and never parsed
    rowId: text('row_id').notNull(),
    position: integer('position').notNull(),
    /** The day in the configured timezone (SPEC §10.8). */
    shownOn: date('shown_on').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.titleId, table.rowId, table.shownOn] }),
    index().on(table.shownOn),
    check('impressions_position_check', sql`${table.position} >= 1`),
    ofHousehold(),
    unique('impressions_household_title_id_row_id_shown_on_unique').on(table.householdId, table.titleId, table.rowId, table.shownOn),
  ],
);
