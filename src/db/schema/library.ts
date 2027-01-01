import { desc, getTableColumns } from 'drizzle-orm';
import { bigint, boolean, index, integer, pgTable, pgView, text, timestamp } from 'drizzle-orm/pg-core';
import { titles } from './titles.js';
import { householdId, ofHousehold } from './households.js';

const time = (name: string) => timestamp(name, { withTimezone: true });
const milliseconds = (name: string) => bigint(name, { mode: 'number' }).notNull();

// Append-only: a trigger rejects UPDATE and DELETE
export const librarySnapshots = pgTable(
  'library_snapshots',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    // The Stremio item fields of SPEC §1.3
    name: text('name').notNull(),
    stremioType: text('stremio_type').notNull(),
    removed: boolean('removed').notNull(),
    temp: boolean('temp').notNull(),
    ctime: time('ctime'),
    mtime: time('mtime').notNull(),
    lastWatched: time('last_watched'),
    timeWatched: milliseconds('time_watched'),
    timeOffset: milliseconds('time_offset'),
    duration: milliseconds('duration'),
    overallTimeWatched: milliseconds('overall_time_watched'),
    timesWatched: integer('times_watched').notNull(),
    flaggedWatched: integer('flagged_watched').notNull(),
    videoId: text('video_id'),
    watched: text('watched'),
    capturedAt: time('captured_at').notNull().defaultNow(),
    householdId: householdId(),
  },
  (table) => [
    index('library_snapshots_latest_index').on(
      table.householdId,
      table.titleId,
      table.capturedAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    ofHousehold(),
  ],
);

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the view holds every column but these
const { id, capturedAt, householdId: household, ...itemColumns } = getTableColumns(librarySnapshots);

/** The current state of each item: its latest snapshot, by time and then by insertion (SPEC §4.4). */
export const libraryItems = pgView('library_items')
  .with({ securityInvoker: true })
  .as((qb) =>
    qb
      .selectDistinctOn([librarySnapshots.householdId, librarySnapshots.titleId], itemColumns)
      .from(librarySnapshots)
      .orderBy(librarySnapshots.householdId, librarySnapshots.titleId, desc(librarySnapshots.capturedAt), desc(librarySnapshots.id)),
  );
