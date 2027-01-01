import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgEnum, pgTable, text, timestamp, unique, uniqueIndex, foreignKey } from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { givenBy } from './given.js';
import { opinion } from './opinions.js';
import { titles, titleType } from './titles.js';
import { viewers } from './viewers.js';
import { householdId, ofHousehold } from './households.js';

// SPEC §4.7: an account or a file from another service
export const outsideKind = pgEnum('outside_kind', ['imdb_file', 'netflix_file', 'letterboxd_file', 'letterboxd_feed', 'trakt']);

export const outsideOutcome = pgEnum('outside_outcome', ['waiting', 'matched', 'unmatched']);

// Milliseconds, as `title_opinions`, so that an answer's time can be compared with the rating it came from
const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

export const outsideSources = pgTable(
  'outside_sources',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    kind: outsideKind('kind').notNull(),
    viewerId: integer('viewer_id').notNull(),
    /** What the page shows: a file's name or an account's. It may hold a person's name, so it is never logged. */
    name: text('name').notNull(),
    /** Whether its ratings are taken. */
    ratings: boolean('ratings').notNull().default(true),
    addedAt: time('added_at').notNull().defaultNow(),
    /** Who added it for the viewer (SPEC §8.3). Null: the viewer. */
    addedBy: text('added_by'),
    /** When its items were last read from the file or the service. */
    readAt: time('read_at'),
    /** The status a feed answered with in place of the feed, since when and when last (SPEC §4.7). Null once read. */
    refusedStatus: integer('refused_status'),
    refusedSince: time('refused_since'),
    refusedAt: time('refused_at'),
    householdId: householdId(),
  },
  (table) => [
    check('outside_sources_refused_check', sql`num_nulls(${table.refusedStatus}, ${table.refusedSince}, ${table.refusedAt}) in (0, 3)`),
    // A viewer connects a member's feed once, however the name is written
    uniqueIndex('outside_sources_feed_unique')
      .on(table.viewerId, sql`lower(${table.name})`)
      .where(sql`${table.kind} = 'letterboxd_feed'`),
    // A viewer's Trakt account is one person's: one at most
    uniqueIndex('outside_sources_trakt_unique')
      .on(table.viewerId)
      .where(sql`${table.kind} = 'trakt'`),
    ofHousehold(),
    unique('outside_sources_household_id_unique').on(table.householdId, table.id),
    foreignKey({
      name: 'outside_sources_added_by_household_fk',
      columns: [table.householdId, table.addedBy],
      foreignColumns: [users.householdId, users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'outside_sources_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

export const outsideItems = pgTable(
  'outside_items',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    sourceId: integer('source_id').notNull(),
    name: text('name').notNull(),
    year: integer('year'),
    type: titleType('type'),
    imdbId: text('imdb_id'),
    tmdbId: integer('tmdb_id'),
    titleId: text('title_id').references(() => titles.imdbId),
    outcome: outsideOutcome('outcome').notNull().default('waiting'),
    householdId: householdId(),
  },
  (table) => [
    check('outside_items_matched_check', sql`(${table.outcome} = 'matched') = (${table.titleId} is not null)`),
    // One title of a source, as far as the source can tell it apart
    uniqueIndex('outside_items_imdb_unique')
      .on(table.sourceId, table.imdbId)
      .where(sql`${table.imdbId} is not null`),
    uniqueIndex('outside_items_tmdb_unique')
      .on(table.sourceId, table.tmdbId, table.type)
      .where(sql`${table.imdbId} is null and ${table.tmdbId} is not null`),
    uniqueIndex('outside_items_name_unique')
      .on(
        table.sourceId,
        table.name,
        sql`coalesce(${table.year}, 0)`,
        // A cast of the enum to text may not be indexed, so no type is told apart from `movie` by itself
        sql`(${table.type} is null)`,
        sql`coalesce(${table.type}, 'movie'::title_type)`,
      )
      .where(sql`${table.imdbId} is null and ${table.tmdbId} is null`),
    ofHousehold(),
    unique('outside_items_household_id_unique').on(table.householdId, table.id),
    foreignKey({
      name: 'outside_items_source_id_household_fk',
      columns: [table.householdId, table.sourceId],
      foreignColumns: [outsideSources.householdId, outsideSources.id],
    }).onDelete('cascade'),
  ],
);

export const outsidePlays = pgTable(
  'outside_plays',
  {
    itemId: integer('item_id').notNull(),
    season: integer('season'),
    episode: integer('episode'),
    watchedAt: time('watched_at').notNull(),
    householdId: householdId(),
  },
  (table) => [
    unique('outside_plays_unique').on(table.itemId, table.season, table.episode, table.watchedAt).nullsNotDistinct(),
    check('outside_plays_episode_check', sql`(${table.season} is null) = (${table.episode} is null)`),
    ofHousehold(),
    foreignKey({
      name: 'outside_plays_item_id_household_fk',
      columns: [table.householdId, table.itemId],
      foreignColumns: [outsideItems.householdId, outsideItems.id],
    }).onDelete('cascade'),
  ],
);

export const outsideRatings = pgTable(
  'outside_ratings',
  {
    itemId: integer('item_id').primaryKey(),
    rating: integer('rating').notNull(),
    ratedAt: time('rated_at').notNull(),
    /** The `updated_at` it was written with as an answer, whether or not a later answer stood in its way. */
    appliedAt: time('applied_at'),
    /** The value has changed at its source since it was applied, so that it is applied again whatever its date. */
    revalued: boolean('revalued').notNull().default(false),
    householdId: householdId(),
  },
  (table) => [
    check('outside_ratings_rating_check', sql`${table.rating} between 1 and 10`),
    ofHousehold(),
    foreignKey({
      name: 'outside_ratings_item_id_household_fk',
      columns: [table.householdId, table.itemId],
      foreignColumns: [outsideItems.householdId, outsideItems.id],
    }).onDelete('cascade'),
  ],
);

/** That the mark of an item was written once, so that a mark taken back stays back. */
export const outsideMarks = pgTable(
  'outside_marks',
  {
    itemId: integer('item_id').primaryKey(),
    appliedAt: time('applied_at').notNull().defaultNow(),
    householdId: householdId(),
  },
  (table) => [
    ofHousehold(),
    foreignKey({
      name: 'outside_marks_item_id_household_fk',
      columns: [table.householdId, table.itemId],
      foreignColumns: [outsideItems.householdId, outsideItems.id],
    }).onDelete('cascade'),
  ],
);

/**
 * The answer that an item's rating replaced, for the removal of its source (SPEC §4.7): the last one that was not this
 * source's own.
 */
export const outsideReplacedOpinions = pgTable(
  'outside_replaced_opinions',
  {
    itemId: integer('item_id').primaryKey(),
    opinion: opinion('opinion').notNull(),
    createdAt: time('created_at').notNull(),
    updatedAt: time('updated_at').notNull(),
    confirmedAt: time('confirmed_at'),
    givenBy: givenBy(),
    /** The item of another source whose rating the answer was, and goes with. Null: a person's. */
    fromItemId: integer('from_item_id'),
    householdId: householdId(),
  },
  (table) => [
    index('outside_replaced_opinions_from_item_id_index').on(table.fromItemId),
    check(
      'outside_replaced_opinions_from_check',
      sql`${table.fromItemId} is null or (${table.givenBy} is null and ${table.fromItemId} <> ${table.itemId})`,
    ),
    check('outside_replaced_opinions_confirmed_check', sql`${table.confirmedAt} >= ${table.updatedAt}`),
    ofHousehold(),
    foreignKey({
      name: 'outside_replaced_opinions_from_item_id_household_fk',
      columns: [table.householdId, table.fromItemId],
      foreignColumns: [outsideItems.householdId, outsideItems.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'outside_replaced_opinions_given_by_household_fk',
      columns: [table.householdId, table.givenBy],
      foreignColumns: [users.householdId, users.id],
    }),
    foreignKey({
      name: 'outside_replaced_opinions_item_id_household_fk',
      columns: [table.householdId, table.itemId],
      foreignColumns: [outsideItems.householdId, outsideItems.id],
    }).onDelete('cascade'),
  ],
);
