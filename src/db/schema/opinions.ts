import { index, integer, pgEnum, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { titles } from './titles.js';
import { viewers } from './viewers.js';

export const opinion = pgEnum('opinion', ['favourite', 'liked', 'disliked', 'interested', 'not_interested', 'skip']);

// Milliseconds, so that a time survives the trip through JavaScript and an export
const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 }).notNull().defaultNow();

// SPEC §8.3: each viewer's own answer on a title, the latest one only
export const titleOpinions = pgTable(
  'title_opinions',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    viewerId: integer('viewer_id')
      .notNull()
      .references(() => viewers.id),
    opinion: opinion('opinion').notNull(),
    createdAt: time('created_at'),
    updatedAt: time('updated_at'),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.viewerId] }), index().on(table.viewerId)],
);
