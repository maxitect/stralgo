import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './auth.js';

// SPEC §8.3: who put the setup flow away. Everything else about it is read from the data
export const setupPutAway = pgTable('setup_put_away', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  putAwayAt: timestamp('put_away_at', { withTimezone: true }).notNull().defaultNow(),
});
