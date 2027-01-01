import { pgTable, primaryKey, text, timestamp, foreignKey } from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { titles } from './titles.js';
import { householdId, ofHousehold } from './households.js';

// SPEC §8.3, "Picked by us": what stands in the household's own row, the latest first. A title leaves it by being
// taken off, or once it was watched
export const pickedTitles = pgTable(
  'picked_titles',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    addedAt: timestamp('added_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    // Shown in the app alone. Null once the account is removed
    addedBy: text('added_by'),
    householdId: householdId(),
  },
  (table) => [
    ofHousehold(),
    primaryKey({ columns: [table.householdId, table.titleId] }),
    foreignKey({
      name: 'picked_titles_added_by_household_fk',
      columns: [table.householdId, table.addedBy],
      foreignColumns: [users.householdId, users.id],
    }).onDelete('set null'),
  ],
);
