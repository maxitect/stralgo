import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgTable, text } from 'drizzle-orm/pg-core';
import { titleType } from './titles.js';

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
  },
  (table) => [check('home_rows_position', sql`${table.position} >= 0`)],
);

// The rows Stremio holds, as the admin last said it was upgraded. A client keeps the manifest of the day it installed it
export const installedRows = pgTable(
  'installed_rows',
  {
    rowId: text('row_id').primaryKey(),
    name: text('name').notNull(),
    position: integer('position').notNull().unique(),
  },
  (table) => [check('installed_rows_position', sql`${table.position} >= 0`)],
);
