import { sql } from 'drizzle-orm';
import { check, doublePrecision, index, integer, pgTable, timestamp } from 'drizzle-orm/pg-core';
import { aiFeature } from './ai.js';
import { householdId, ofHousehold } from './households.js';

// SPEC §10.4: the ledger of what is paid for one household, a row for each curator run and each dossier. It is booked at
// the most it can cost before anything is sent, and holds its cost once that is known. Shared work has `category_calls`
export const householdCosts = pgTable(
  'household_costs',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    feature: aiFeature('feature').notNull(),
    bookedAt: timestamp('booked_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    mostUsd: doublePrecision('most_usd').notNull(),
    // Null: under way, or ended without saying. It counts at its most
    costUsd: doublePrecision('cost_usd'),
    householdId: householdId(),
  },
  (table) => [
    check('household_costs_feature', sql`${table.feature} <> 'categories'`),
    check('household_costs_usd', sql`${table.mostUsd} >= 0 and ${table.costUsd} >= 0`),
    index().on(table.householdId, table.bookedAt),
    ofHousehold(),
  ],
);
