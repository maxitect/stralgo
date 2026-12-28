import { check, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { givenBy } from './given.js';
import { opinion } from './opinions.js';
import { titles } from './titles.js';
import { viewers } from './viewers.js';

// Milliseconds, so that an undo can name the action by its time
const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

// SPEC §8.3, "Not for us"
export const dismissals = pgTable('dismissals', {
  titleId: text('title_id')
    .primaryKey()
    .references(() => titles.imdbId),
  createdAt: time('created_at').notNull().defaultNow(),
});

// SPEC §8.3, what "Not for {viewer}" wrote over, for its undo. It holds only while the answer in
// `title_opinions` is still the one given at `created_at`
export const opinionDismissals = pgTable(
  'opinion_dismissals',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    viewerId: integer('viewer_id')
      .notNull()
      .references(() => viewers.id),
    createdAt: time('created_at').notNull(),
    previousOpinion: opinion('previous_opinion'),
    previousUpdatedAt: time('previous_updated_at'),
    previousGivenBy: givenBy('previous_given_by'),
  },
  (table) => [
    primaryKey({ columns: [table.titleId, table.viewerId] }),
    check(
      'opinion_dismissals_previous_check',
      sql`(${table.previousOpinion} is null) = (${table.previousUpdatedAt} is null)`,
    ),
  ],
);
