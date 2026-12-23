import { doublePrecision, integer, pgEnum, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { titles } from './titles.js';
import { viewers } from './viewers.js';

export const audienceSource = pgEnum('audience_source', ['guess', 'auto', 'manual']);

// SPEC §4.5: a title's audience is the set of its rows, and all of them carry the same source
export const titleAudiences = pgTable(
  'title_audiences',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    viewerId: integer('viewer_id')
      .notNull()
      .references(() => viewers.id),
    source: audienceSource('source').notNull(),
    confidence: doublePrecision('confidence'),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.viewerId] })],
);

// Who saw a title outside Stremio
export const externalWatches = pgTable(
  'external_watches',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    viewerId: integer('viewer_id')
      .notNull()
      .references(() => viewers.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.viewerId] })],
);
