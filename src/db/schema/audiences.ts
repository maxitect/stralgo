import { sql } from 'drizzle-orm';
import { boolean, check, doublePrecision, integer, pgEnum, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { outsideSources } from './outside.js';
import { titles } from './titles.js';
import { viewers } from './viewers.js';

export const audienceSource = pgEnum('audience_source', ['guess', 'auto', 'manual']);

// SPEC §4.5. Triggers reject, at commit, an audience with no viewer, and one of nobody that names somebody
export const titleAudiences = pgTable(
  'title_audiences',
  {
    titleId: text('title_id')
      .primaryKey()
      .references(() => titles.imdbId),
    source: audienceSource('source').notNull(),
    // The household's answer that nobody watched it. An audience that lost its viewers does not say so
    nobody: boolean('nobody').notNull().default(false),
    confidence: doublePrecision('confidence'),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('title_audiences_confidence_check', sql`${table.confidence} between 0 and 1`),
    // Only a person says so
    check('title_audiences_nobody_check', sql`not ${table.nobody} or ${table.source} = 'manual'`),
  ],
);

export const titleAudienceViewers = pgTable(
  'title_audience_viewers',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titleAudiences.titleId, { onDelete: 'cascade' }),
    viewerId: integer('viewer_id')
      .notNull()
      .references(() => viewers.id),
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
    // Added on the Dismiss page, which can take back only its own marks
    fromDismiss: boolean('from_dismiss').notNull().default(false),
    // The source that wrote the mark (SPEC §4.7). Null for a person's
    outsideSourceId: integer('outside_source_id').references(() => outsideSources.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.titleId, table.viewerId] }),
    check('external_watches_source_check', sql`${table.outsideSourceId} is null or not ${table.fromDismiss}`),
  ],
);
