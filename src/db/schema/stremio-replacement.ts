import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';
import { titles } from './titles.js';
import { householdId, ofHousehold } from './households.js';

const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });
const titleId = () =>
  text('title_id')
    .notNull()
    .references(() => titles.imdbId);

/**
 * SPEC §4.4: the switch _stralgo's answers replace what is in Stremio_. One row, none while it is off. It is on once
 * `confirmed_at` is set, and only for the kinds that were counted.
 */
export const stremioReplacement = pgTable(
  'stremio_replacement',
  {
    id: smallint('id').primaryKey().default(1),
    askedAt: time('asked_at').notNull(),
    countedAt: time('counted_at'),
    /** The counting did not get through. */
    failedAt: time('failed_at'),
    confirmedAt: time('confirmed_at'),
    /** Whether marks, and likes, were on when the changes were counted. */
    marks: boolean('marks').notNull().default(false),
    likes: boolean('likes').notNull().default(false),
    marksAdded: integer('marks_added').notNull().default(0),
    marksRemoved: integer('marks_removed').notNull().default(0),
    likesSet: integer('likes_set').notNull().default(0),
    likesRemoved: integer('likes_removed').notNull().default(0),
    householdId: householdId(),
  },
  (table) => [
    check('stremio_replacement_one_row', sql`${table.id} = 1`),
    check(
      'stremio_replacement_counts_check',
      sql`least(${table.marksAdded}, ${table.marksRemoved}, ${table.likesSet}, ${table.likesRemoved}) >= 0`,
    ),
    check('stremio_replacement_confirmed_check', sql`${table.confirmedAt} is null or ${table.countedAt} is not null`),
    ofHousehold(),
    unique('stremio_replacement_household_unique').on(table.householdId),
  ],
);

export const stremioKind = pgEnum('stremio_kind', ['mark', 'like']);
export const stremioWanted = pgEnum('stremio_wanted', ['watched', 'unwatched', 'loved', 'liked', 'none']);

/**
 * What was last settled for a title, so that it is done once for each answer and Stremio is not fought. The count settles
 * what needs no change, so that nothing is changed that it did not name.
 */
export const stremioDecisions = pgTable(
  'stremio_decisions',
  {
    titleId: titleId(),
    kind: stremioKind('kind').notNull(),
    wanted: stremioWanted('wanted').notNull(),
    /** The latest answer on the title then. */
    answeredAt: time('answered_at').notNull(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.titleId, table.kind] }),
    check('stremio_decisions_kind_check', sql`(${table.kind} = 'mark') = (${table.wanted} in ('watched', 'unwatched'))`),
    ofHousehold(),
    unique('stremio_decisions_household_title_id_kind_unique').on(table.householdId, table.titleId, table.kind),
  ],
);

/**
 * Every change of a film's count or position made to replace what was there, stored before it is sent. A trigger keeps
 * it append-only: `sync` needs every row to read the item as the household left it.
 */
export const stremioRewrites = pgTable(
  'stremio_rewrites',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    titleId: titleId(),
    /** The `_ctime` of the item written, which no other account's item of the title has. */
    itemCtime: time('item_ctime').notNull(),
    /** The item's `lastWatched`, which is left as it is: a later one says that it was played since. */
    lastWatched: time('last_watched'),
    /** What was written, and what was there before by the household. */
    timesWatched: integer('times_watched').notNull(),
    timeOffset: bigint('time_offset', { mode: 'number' }).notNull(),
    ownTimesWatched: integer('own_times_watched').notNull(),
    ownTimeOffset: bigint('own_time_offset', { mode: 'number' }).notNull(),
    createdAt: time('created_at').notNull().defaultNow(),
    householdId: householdId(),
  },
  (table) => [
    index().on(table.titleId),
    check(
      'stremio_rewrites_counts_check',
      sql`least(${table.timesWatched}, ${table.timeOffset}, ${table.ownTimesWatched}, ${table.ownTimeOffset}) >= 0`,
    ),
    ofHousehold(),
  ],
);
