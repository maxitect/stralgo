import { pgTable, text, timestamp, foreignKey } from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { householdId, ofHousehold } from './households.js';

// SPEC §8.3: who put the setup flow away. Everything else about it is read from the data
export const setupPutAway = pgTable(
  'setup_put_away',
  {
    userId: text('user_id').primaryKey(),
    putAwayAt: timestamp('put_away_at', { withTimezone: true }).notNull().defaultNow(),
    householdId: householdId(),
  },
  (table) => [
    ofHousehold(),
    foreignKey({
      name: 'setup_put_away_user_id_household_fk',
      columns: [table.householdId, table.userId],
      foreignColumns: [users.householdId, users.id],
    }).onDelete('cascade'),
  ],
);
