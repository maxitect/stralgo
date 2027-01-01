import { boolean, integer, pgTable, text, unique } from 'drizzle-orm/pg-core';
import { householdId, ofHousehold } from './households.js';

export const viewers = pgTable(
  'viewers',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    /** The name was saved in the app, so that of `config.json` no longer counts (SPEC §10.8). */
    nameChosen: boolean('name_chosen').notNull().default(false),
    active: boolean('active').notNull().default(true),
    position: integer('position').notNull(),
    householdId: householdId(),
  },
  (table) => [
    ofHousehold(),
    unique('viewers_household_slug_unique').on(table.householdId, table.slug),
    unique('viewers_household_id_unique').on(table.householdId, table.id),
  ],
);
