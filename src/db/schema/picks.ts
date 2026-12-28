import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { titles } from './titles.js';

// SPEC §8.3, "Picked by us": what stands in the household's own row, the latest first. A title leaves it by being
// taken off, or once it was watched
export const pickedTitles = pgTable('picked_titles', {
  titleId: text('title_id')
    .primaryKey()
    .references(() => titles.imdbId),
  addedAt: timestamp('added_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  // Shown in the app alone. Null once the account is removed
  addedBy: text('added_by').references(() => users.id, { onDelete: 'set null' }),
});
