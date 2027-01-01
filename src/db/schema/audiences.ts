import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { outsideSources } from './outside.js';
import { titles } from './titles.js';
import { viewers } from './viewers.js';
import { householdId, ofHousehold } from './households.js';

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
    householdId: householdId(),
  },
  (table) => [
    check('title_audiences_confidence_check', sql`${table.confidence} between 0 and 1`),
    // Only a person says so
    check('title_audiences_nobody_check', sql`not ${table.nobody} or ${table.source} = 'manual'`),
    ofHousehold(),
    unique('title_audiences_household_title_id_unique').on(table.householdId, table.titleId),
  ],
);

export const titleAudienceViewers = pgTable(
  'title_audience_viewers',
  {
    titleId: text('title_id').notNull(),
    viewerId: integer('viewer_id').notNull(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.titleId, table.viewerId] }),
    ofHousehold(),
    foreignKey({
      name: 'title_audience_viewers_title_id_household_fk',
      columns: [table.householdId, table.titleId],
      foreignColumns: [titleAudiences.householdId, titleAudiences.titleId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'title_audience_viewers_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

// Who saw a title outside Stremio
export const externalWatches = pgTable(
  'external_watches',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    viewerId: integer('viewer_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // Added on the Dismiss page, which can take back only its own marks
    fromDismiss: boolean('from_dismiss').notNull().default(false),
    // The source that wrote the mark (SPEC §4.7). Null for a person's
    outsideSourceId: integer('outside_source_id'),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.titleId, table.viewerId] }),
    check('external_watches_source_check', sql`${table.outsideSourceId} is null or not ${table.fromDismiss}`),
    ofHousehold(),
    foreignKey({
      name: 'external_watches_outside_source_id_household_fk',
      columns: [table.householdId, table.outsideSourceId],
      foreignColumns: [outsideSources.householdId, outsideSources.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'external_watches_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);
