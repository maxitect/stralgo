import { sql } from 'drizzle-orm';
import { check, date, index, integer, pgEnum, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { personRoles } from '../../engine/roles.js';
import { titles } from './titles.js';

export const titleRole = pgEnum('title_role', ['cast', 'director', 'creator']);

const titleId = () =>
  text('title_id')
    .notNull()
    .references(() => titles.imdbId);

/** A TMDB entity, keyed by TMDB's own id. */
const entityColumns = () => ({
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
});

export const genres = pgTable('genres', entityColumns());
export const keywords = pgTable('keywords', entityColumns());
export const people = pgTable(
  'people',
  {
    ...entityColumns(),
    // TMDB's portrait. Null with a time: TMDB has none
    profilePath: text('profile_path'),
    profileFetchedAt: timestamp('profile_fetched_at', { withTimezone: true }),
    // SPEC §4.1: IMDb's id and TMDB's department, and when TMDB was asked what the person does. Null with a time: none
    imdbId: text('imdb_id'),
    knownFor: text('known_for'),
    factsFetchedAt: timestamp('facts_fetched_at', { withTimezone: true }),
    // SPEC §4.1: when TMDB last said that it has no such person. Null as soon as it has
    goneAt: timestamp('gone_at', { withTimezone: true }),
  },
  (table) => [
    check('people_profile_path_asked', sql`${table.profilePath} is null or ${table.profileFetchedAt} is not null`),
    check('people_imdb_id', sql`${table.imdbId} ~ '^nm[0-9]+$'`),
    check(
      'people_facts_asked',
      sql`(${table.imdbId} is null and ${table.knownFor} is null) or ${table.factsFetchedAt} is not null`,
    ),
  ],
);

export const personRole = pgEnum('person_role', personRoles);

// SPEC §4.1: in each role, how many well-known titles a person has and what all of them weigh by TMDB's votes
export const personRoleTallies = pgTable(
  'person_role_tallies',
  {
    personId: integer('person_id')
      .notNull()
      .references(() => people.id),
    role: personRole('role').notNull(),
    titles: integer('titles').notNull(),
    weight: integer('weight').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.personId, table.role] }),
    check('person_role_tallies_counts', sql`${table.titles} >= 0 and ${table.weight} >= 0`),
  ],
);
export const networks = pgTable('networks', entityColumns());
// TMDB's production companies
export const companies = pgTable('companies', entityColumns());

export const titleGenres = pgTable(
  'title_genres',
  {
    titleId: titleId(),
    genreId: integer('genre_id')
      .notNull()
      .references(() => genres.id),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.genreId] })],
);

// IMDb names its genres and gives them no ids. TMDB gives series no horror, thriller or romance genre
export const titleImdbGenres = pgTable(
  'title_imdb_genres',
  {
    titleId: titleId(),
    genre: text('genre').notNull(),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.genre] })],
);

// SPEC §4.3: the years IMDb gives a series. No row where it names no start
export const titleYears = pgTable(
  'title_years',
  {
    titleId: titleId().primaryKey(),
    startYear: integer('start_year').notNull(),
    // Null while IMDb knows of no end
    endYear: integer('end_year'),
  },
  (table) => [check('title_years_order_check', sql`${table.endYear} >= ${table.startYear}`)],
);

const itemId = sql.raw(`'^Q[1-9][0-9]*$'`);

// SPEC §4.1: when Wikidata and Wikipedia were last asked about a title, and the title's item there. Null: it has none
export const titleWikiReads = pgTable(
  'title_wiki_reads',
  {
    titleId: titleId().primaryKey(),
    itemId: text('item_id'),
    readAt: timestamp('read_at', { withTimezone: true }).notNull(),
  },
  (table) => [check('title_wiki_reads_item', sql`${table.itemId} ~ ${itemId}`)],
);

// Keyed by Wikidata's own id. Anybody may change the name, and the next reading of a title with the genre follows it
export const wikidataGenres = pgTable(
  'wikidata_genres',
  { id: text('id').primaryKey(), name: text('name').notNull() },
  (table) => [check('wikidata_genres_id', sql`${table.id} ~ ${itemId}`)],
);

export const titleWikidataGenres = pgTable(
  'title_wikidata_genres',
  {
    titleId: titleId(),
    genreId: text('genre_id')
      .notNull()
      .references(() => wikidataGenres.id),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.genreId] }), index().on(table.genreId)],
);

// The categories of English Wikipedia's articles as they are named there, without the "Category:"
export const wikipediaCategories = pgTable('wikipedia_categories', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  name: text('name').notNull().unique(),
});

export const titleWikipediaCategories = pgTable(
  'title_wikipedia_categories',
  {
    titleId: titleId(),
    categoryId: integer('category_id')
      .notNull()
      .references(() => wikipediaCategories.id),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.categoryId] }), index().on(table.categoryId)],
);

export const titleKeywords = pgTable(
  'title_keywords',
  {
    titleId: titleId(),
    keywordId: integer('keyword_id')
      .notNull()
      .references(() => keywords.id),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.keywordId] })],
);

export const titlePeople = pgTable(
  'title_people',
  {
    titleId: titleId(),
    personId: integer('person_id')
      .notNull()
      .references(() => people.id),
    role: titleRole('role').notNull(),
    // Cast only; lower is billed higher
    billingOrder: integer('billing_order'),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.personId, table.role] })],
);

export const titleNetworks = pgTable(
  'title_networks',
  {
    titleId: titleId(),
    networkId: integer('network_id')
      .notNull()
      .references(() => networks.id),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.networkId] })],
);

export const titleCompanies = pgTable(
  'title_companies',
  {
    titleId: titleId(),
    companyId: integer('company_id')
      .notNull()
      .references(() => companies.id),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.companyId] })],
);

export const titleCountries = pgTable(
  'title_countries',
  {
    titleId: titleId(),
    // ISO 3166-1 alpha-2
    countryCode: text('country_code').notNull(),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.countryCode] })],
);

export const seriesEpisodes = pgTable(
  'series_episodes',
  {
    titleId: titleId(),
    // Season 0 holds the specials
    seasonNumber: integer('season_number').notNull(),
    episodeNumber: integer('episode_number').notNull(),
    airDate: date('air_date'),
    // SPEC §4.1: when the episode was last in the list, to within `tmdb_recent_refresh_days`
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.titleId, table.seasonNumber, table.episodeNumber] })],
);
