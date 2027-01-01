import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgTable, smallint, text, timestamp, uniqueIndex, unique } from 'drizzle-orm/pg-core';
import { titles } from './titles.js';
import { householdId, ofHousehold } from './households.js';

// Milliseconds, as Stremio writes a time: `marked_at` is how a mark is recognised in the item
const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

/**
 * SPEC §4.4: every mark stralgo made or set out to make, stored before it is sent. A row is never deleted: `sync` needs
 * it for as long as the item may carry the mark.
 */
export const stremioMarks = pgTable(
  'stremio_marks',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    /** The `_ctime` of the item written, which no other account's item of the title has. */
    itemCtime: time('item_ctime').notNull(),
    /** Whether there was no item before. */
    created: boolean('created').notNull(),
    /** The `lastWatched` written. */
    markedAt: time('marked_at').notNull(),
    previousWatched: time('previous_watched'),
    sentAt: time('sent_at'),
    takenBackAt: time('taken_back_at'),
    householdId: householdId(),
  },
  (table) => [
    uniqueIndex('stremio_marks_standing_unique')
      .on(table.titleId)
      .where(sql`${table.takenBackAt} is null`),
    uniqueIndex('stremio_marks_household_standing_unique')
      .on(table.householdId, table.titleId)
      .where(sql`${table.takenBackAt} is null`),
    ofHousehold(),
  ],
);

/** Since when marking has been on. Answers from before are sent only by hand. No row: it is off. */
export const stremioMarking = pgTable(
  'stremio_marking',
  { id: smallint('id').primaryKey().default(1), since: time('since').notNull(), householdId: householdId() },
  (table) => [
    check('stremio_marking_one_row', sql`${table.id} = 1`),
    ofHousehold(),
    unique('stremio_marking_household_unique').on(table.householdId),
  ],
);
