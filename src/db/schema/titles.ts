import { date, doublePrecision, integer, pgEnum, pgTable, primaryKey, text, timestamp, unique } from 'drizzle-orm/pg-core';

export const titleType = pgEnum('title_type', ['movie', 'series']);

// SPEC §4.2
export const titleSource = pgEnum('title_source', [
  'library',
  'tmdb_related',
  'tmdb_discover',
  'tmdb_trending',
  'people',
  'curator',
]);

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
    seasonCount: integer('season_count'),
    episodeCount: integer('episode_count'),
    // SPEC §4.3: stored, not scored
    tmdbVoteAverage: doublePrecision('tmdb_vote_average'),
    enrichedAt: timestamp('enriched_at', { withTimezone: true }),
    enrichFailedAt: timestamp('enrich_failed_at', { withTimezone: true }),
    // TMDB's popularity as first seen in a list response
    popularity: doublePrecision('popularity'),
    // When `expand` fetched this title's related titles
    expandedAt: timestamp('expanded_at', { withTimezone: true }),
  },
  // TMDB numbers films and series separately, so the id is only unique within a type
  (table) => [unique().on(table.type, table.tmdbId)],
);

export const titleSources = pgTable(
  'title_sources',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    source: titleSource('source').notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    seedTitleId: text('seed_title_id').references(() => titles.imdbId),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.source] })],
);

// SPEC §4.2: every seed that led to a title. `title_sources` keeps only the first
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
