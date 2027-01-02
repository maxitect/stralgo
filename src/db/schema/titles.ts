import { sql } from 'drizzle-orm';
import {
  check,
  date,
  doublePrecision,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';

export const titleType = pgEnum('title_type', ['movie', 'series']);

// SPEC §4.2
export const titleSource = pgEnum('title_source', [
  'library',
  'tmdb_related',
  'tmdb_discover',
  'tmdb_trending',
  'people',
  'curator',
  'added',
  'outside',
]);

// TMDB's film series, keyed by its own id. Here and not with the other TMDB entities: `titles` points at it
export const collections = pgTable('collections', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
});

export const titles = pgTable(
  'titles',
  {
    imdbId: text('imdb_id').primaryKey(),
    tmdbId: integer('tmdb_id'),
    type: titleType('type').notNull(),
    name: text('name').notNull(),
    originalLanguage: text('original_language'),
    releaseDate: date('release_date'),
    runtime: integer('runtime'),
    overview: text('overview'),
    tagline: text('tagline'),
    // SPEC §4.3: stored, not scored
    tmdbVoteAverage: doublePrecision('tmdb_vote_average'),
    enrichedAt: timestamp('enriched_at', { withTimezone: true }),
    enrichFailedAt: timestamp('enrich_failed_at', { withTimezone: true }),
    // TMDB's popularity as it was last read
    popularity: doublePrecision('popularity'),
    // When `expand` fetched this title's related titles
    expandedAt: timestamp('expanded_at', { withTimezone: true }),
    // For the version before T150 alone, and for a film that `title_home_releases` has not read yet: its earliest home
    // release in the first household's release regions, and when TMDB was asked. Every other reader takes `homeRelease`
    homeReleaseDate: date('home_release_date'),
    homeReleaseCheckedAt: timestamp('home_release_checked_at', { withTimezone: true }),
    // When the film's rows of `title_home_releases` were last read from TMDB. Null until they are
    homeReleasesReadAt: timestamp('home_releases_read_at', { withTimezone: true }),
    // SPEC §4.1: a film's series, and when TMDB last said it and the production companies. Null until asked
    collectionId: integer('collection_id').references(() => collections.id),
    productionFetchedAt: timestamp('production_fetched_at', { withTimezone: true }),
  },
  // TMDB numbers films and series separately, so the id is only unique within a type
  (table) => [unique().on(table.type, table.tmdbId)],
);

// SPEC §6.1: the earliest digital, physical or TV release of a film in each country that has one
export const titleHomeReleases = pgTable(
  'title_home_releases',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    // ISO 3166-1 alpha-2
    countryCode: text('country_code').notNull(),
    releasedOn: date('released_on').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.titleId, table.countryCode] }),
    check('title_home_releases_country', sql`${table.countryCode} ~ '^[A-Z]{2}$'`),
  ],
);

export const titleSources = pgTable(
  'title_sources',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    source: titleSource('source').notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.source] })],
);

// SPEC §4.2: every seed whose recommendations list a title
export const titleRelated = pgTable(
  'title_related',
  {
    seedTitleId: text('seed_title_id')
      .notNull()
      .references(() => titles.imdbId),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
  },
  (table) => [primaryKey({ columns: [table.seedTitleId, table.titleId] })],
);

// SPEC §4.3: IMDb's whole dataset, so no foreign key to `titles`. A title added later has its rating already
export const imdbRatings = pgTable(
  'imdb_ratings',
  {
    imdbId: text('imdb_id').primaryKey(),
    averageRating: doublePrecision('average_rating').notNull(),
    voteCount: integer('vote_count').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('imdb_ratings_average_rating_check', sql`${table.averageRating} between 1 and 10`),
    check('imdb_ratings_vote_count_check', sql`${table.voteCount} > 0`),
  ],
);
