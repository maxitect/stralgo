import { sql } from 'drizzle-orm';
import { boolean, check, customType, doublePrecision, integer, pgPolicy, pgTable, smallint, text, timestamp } from 'drizzle-orm/pg-core';

const xid8 = customType<{ data: string }>({ dataType: () => 'xid8' });

// SPEC §10.3, _Households_ (D83). The first is the one the migration made, and a trigger keeps it
export const households = pgTable(
  'households',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** What the curator and the dossiers may cost in a month. Null for the first alone, which has no limit (SPEC §10.4). */
    monthUsd: doublePrecision('month_usd'),
    /** SHA-256 of the addon's token, in hexadecimal. The first household's is `ADDON_TOKEN` (SPEC §10.5). */
    tokenHash: text('token_hash').unique(),
    /** Whether the results of its tests go to the system admin (SPEC §9.8). The migration set it for the first household. */
    sharesResults: boolean('shares_results').notNull().default(false),
    /**
     * The transaction that removes the household, and nothing at any other time. The guards of the append-only tables let
     * its rows go in that one alone, and triggers see to the rest (SPEC §10.3). The app's role may not write it.
     */
    leavingIn: xid8('leaving_in'),
  },
  (table) => [
    check('households_month_usd', sql`${table.monthUsd} >= 0 and (${table.id} = 1) = (${table.monthUsd} is null)`),
    check('households_token_hash', sql`${table.tokenHash} is null or (${table.tokenHash} ~ '^[0-9a-f]{64}$' and ${table.id} <> 1)`),
    check('households_first_stays', sql`${table.id} <> 1 or ${table.leavingIn} is null`),
    pgPolicy('of_household', { using: sql`id = current_setting('stralgo.household')::int` }),
  ],
);

// The household of the connection. One past the policies has none, and has to say whose the row is
const ofConnection = sql`nullif(current_setting('stralgo.household', true), '')::int`;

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

/** The key of a table of one row from before there were households. The version before still names it in its queries. */
export const formerKey = () => smallint('id').notNull().default(1);
