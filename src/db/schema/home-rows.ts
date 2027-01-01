import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgTable, text, unique } from 'drizzle-orm/pg-core';
import { titleType } from './titles.js';
import { householdId, ofHousehold } from './households.js';

// SPEC §8.3: how the admin arranged the rows. A row that is not here is where the code puts it: a main row on, and a
// favourite's off
export const homeRows = pgTable(
  'home_rows',
  {
    rowId: text('row_id').primaryKey(),
    shown: boolean('shown').notNull(),
    // Null until a row was moved
    position: integer('position'),
    // The type a favourite's catalog declares, chosen when it was first turned on: clients keep it
    type: titleType('type'),
    householdId: householdId(),
  },
  (table) => [
    check('home_rows_position', sql`${table.position} >= 0`),
    ofHousehold(),
    unique('home_rows_household_row_id_unique').on(table.householdId, table.rowId),
  ],
);

// The rows Stremio holds, as the admin last said it was upgraded. A client keeps the manifest of the day it installed it
export const installedRows = pgTable(
  'installed_rows',
  {
    rowId: text('row_id').primaryKey(),
    name: text('name').notNull(),
    position: integer('position').notNull().unique(),
    householdId: householdId(),
  },
  (table) => [
    check('installed_rows_position', sql`${table.position} >= 0`),
    ofHousehold(),
    unique('installed_rows_household_row_id_unique').on(table.householdId, table.rowId),
    unique('installed_rows_household_position_unique').on(table.householdId, table.position),
  ],
);
