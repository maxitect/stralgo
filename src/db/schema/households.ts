import { sql } from 'drizzle-orm';
import { integer, pgPolicy, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// SPEC §10.3, _Households_ (D83). The first is the one the migration made, and a trigger keeps it
export const households = pgTable(
  'households',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  () => [pgPolicy('of_household', { using: sql`id = current_setting('stralgo.household')::int` })],
);

// The household of the connection, or the first where none is set: the version before sets none
const ofConnection = sql`coalesce(nullif(current_setting('stralgo.household', true), '')::int, 1)`;

/** Whose the row is. Every table of a household, a viewer or an account has it, with `ofHousehold`. */
export const householdId = () =>
  integer('household_id')
    .notNull()
    .default(ofConnection)
    .references(() => households.id);

/** For work of the instance too, whose rows are of no household. */
export const householdIdOrNone = () =>
  integer('household_id')
    .default(ofConnection)
    .references(() => households.id);

/** A connection reaches the rows of its own household alone, and with none set it fails. */
export const ofHousehold = () => pgPolicy('of_household', { using: sql`household_id = current_setting('stralgo.household')::int` });

/** Its own household's rows and those of none. */
export const ofHouseholdOrNone = () =>
  pgPolicy('of_household', {
    using: sql`household_id is null or household_id = nullif(current_setting('stralgo.household', true), '')::int`,
  });
