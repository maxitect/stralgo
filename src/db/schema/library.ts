import { bigint, boolean, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { titles } from './titles.js';

const time = (name: string) => timestamp(name, { withTimezone: true });
const milliseconds = (name: string) => bigint(name, { mode: 'number' }).notNull();

/** The Stremio item fields of SPEC §1.3, shared by the current state and its history. */
const itemColumns = () => ({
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
});

export const libraryItems = pgTable('library_items', {
  titleId: text('title_id')
    .primaryKey()
    .references(() => titles.imdbId),
  ...itemColumns(),
});

// Append-only: a trigger rejects UPDATE and DELETE
export const librarySnapshots = pgTable(
  'library_snapshots',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    ...itemColumns(),
    capturedAt: time('captured_at').notNull().defaultNow(),
  },
  (table) => [index().on(table.titleId, table.capturedAt)],
);
