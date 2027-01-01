import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgEnum, pgTable, smallint, text, timestamp, uniqueIndex, unique, foreignKey } from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { titles } from './titles.js';
import { householdId, ofHousehold } from './households.js';

const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

/** The two statuses of Stremio that are an opinion. Its third, `watched`, is none. */
export const stremioRating = pgEnum('stremio_rating', ['liked', 'loved']);

/**
 * SPEC §4.4: what stralgo asked Stremio to say of a title, stored before it is sent. `status` is what the answers asked
 * for, `sent_status` what arrived. A row that was `left` found somebody else's like or love there, which stays.
 */
export const stremioLikes = pgTable(
  'stremio_likes',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    status: stremioRating('status').notNull(),
    sentStatus: stremioRating('sent_status'),
    /** Stremio said `watched` before ours, which is put back when ours is taken back. */
    previousWatched: boolean('previous_watched').notNull().default(false),
    leftAt: time('left_at'),
    takenBackAt: time('taken_back_at'),
    householdId: householdId(),
  },
  (table) => [
    uniqueIndex('stremio_likes_standing_unique')
      .on(table.titleId)
      .where(sql`${table.takenBackAt} is null`),
    uniqueIndex('stremio_likes_household_standing_unique')
      .on(table.householdId, table.titleId)
      .where(sql`${table.takenBackAt} is null`),
    check('stremio_likes_left_check', sql`${table.leftAt} is null or ${table.sentStatus} is null`),
    ofHousehold(),
  ],
);

/** When the admin was told that ratings now go to Stremio, and when sending was started before its day. One row. */
export const stremioAnnouncement = pgTable(
  'stremio_announcement',
  {
    id: smallint('id').primaryKey().default(1),
    announcedAt: time('announced_at').notNull(),
    startedAt: time('started_at'),
    householdId: householdId(),
  },
  (table) => [
    check('stremio_announcement_one_row', sql`${table.id} = 1`),
    check('stremio_announcement_started_check', sql`${table.startedAt} >= ${table.announcedAt}`),
    ofHousehold(),
    unique('stremio_announcement_household_unique').on(table.householdId),
  ],
);

/** What an account has read or cleared of that announcement (SPEC §8.3). */
export const stremioNotices = pgTable(
  'stremio_notices',
  {
    userId: text('user_id').primaryKey(),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
    clearedAt: timestamp('cleared_at', { withTimezone: true }),
    householdId: householdId(),
  },
  (table) => [
    check('stremio_notices_cleared_check', sql`${table.clearedAt} >= ${table.readAt}`),
    ofHousehold(),
    foreignKey({
      name: 'stremio_notices_user_id_household_fk',
      columns: [table.householdId, table.userId],
      foreignColumns: [users.householdId, users.id],
    }).onDelete('cascade'),
  ],
);
