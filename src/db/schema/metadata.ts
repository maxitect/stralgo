import { date, integer, pgEnum, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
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
export const people = pgTable('people', entityColumns());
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
  },
  (table) => [primaryKey({ columns: [table.titleId, table.seasonNumber, table.episodeNumber] })],
);
