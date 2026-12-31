import { sql } from 'drizzle-orm';
import { check, date, integer, pgEnum, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { givenBy } from './given.js';
import { companies, keywords, networks, people } from './metadata.js';
import { viewers } from './viewers.js';

export const taste = pgEnum('taste', ['favourite', 'love', 'fine', 'less', 'never', 'skip']);

/** The answers from before the present levels that are asked about again (SPEC §8.3): they said less than one can now. */
export const tastesAskedAgain = ['love', 'fine'] as const satisfies readonly (typeof taste.enumValues)[number][];

const viewerId = () =>
  integer('viewer_id')
    .notNull()
    .references(() => viewers.id);
// Milliseconds, so that a time survives the trip through JavaScript
const answeredAt = () => timestamp('answered_at', { withTimezone: true, precision: 3 }).notNull().defaultNow();
// When it was given or kept with every present level on offer. Null for one from before, which is asked again
const confirmedAt = () => timestamp('confirmed_at', { withTimezone: true, precision: 3 });

// SPEC §8.3: what each viewer says about a person, the latest answer only. The default serves the `favourite_people`
// view alone, through which the previous version adds a favourite
export const personTastes = pgTable(
  'person_tastes',
  {
    viewerId: viewerId(),
    personId: integer('person_id')
      .notNull()
      .references(() => people.id),
    answer: taste('answer').notNull().default('love'),
    answeredAt: answeredAt(),
    confirmedAt: confirmedAt(),
    givenBy: givenBy(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.personId] }),
    check('person_tastes_confirmed_check', sql`${table.confirmedAt} >= ${table.answeredAt}`),
  ],
);

// SPEC §8.3: a studio is a production company, a channel a network
export const companyTastes = pgTable(
  'company_tastes',
  {
    viewerId: viewerId(),
    companyId: integer('company_id')
      .notNull()
      .references(() => companies.id),
    answer: taste('answer').notNull(),
    answeredAt: answeredAt(),
    confirmedAt: confirmedAt(),
    givenBy: givenBy(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.companyId] }),
    check('company_tastes_confirmed_check', sql`${table.confirmedAt} >= ${table.answeredAt}`),
  ],
);

export const networkTastes = pgTable(
  'network_tastes',
  {
    viewerId: viewerId(),
    networkId: integer('network_id')
      .notNull()
      .references(() => networks.id),
    answer: taste('answer').notNull(),
    answeredAt: answeredAt(),
    confirmedAt: confirmedAt(),
    givenBy: givenBy(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.networkId] }),
    check('network_tastes_confirmed_check', sql`${table.confirmedAt} >= ${table.answeredAt}`),
  ],
);

/** SPEC §8.3: a keyword of TMDB's is asked about only where a viewer keeps turning its titles down. */
export const keywordTastes = pgTable(
  'keyword_tastes',
  {
    viewerId: viewerId(),
    keywordId: integer('keyword_id')
      .notNull()
      .references(() => keywords.id),
    answer: taste('answer').notNull(),
    answeredAt: answeredAt(),
    confirmedAt: confirmedAt(),
    givenBy: givenBy(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.keywordId] }),
    check('keyword_tastes_confirmed_check', sql`${table.confirmedAt} >= ${table.answeredAt}`),
  ],
);

/** The concepts and universes are lists in `src/engine/`, so there is no table to point at. */
export const conceptTastes = pgTable(
  'concept_tastes',
  {
    viewerId: viewerId(),
    concept: text('concept').notNull(),
    answer: taste('answer').notNull(),
    answeredAt: answeredAt(),
    confirmedAt: confirmedAt(),
    givenBy: givenBy(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.concept] }),
    check('concept_tastes_concept_slug', sql`${table.concept} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check('concept_tastes_confirmed_check', sql`${table.confirmedAt} >= ${table.answeredAt}`),
  ],
);

// SPEC §8.3: what a viewer was told that they keep turning down, one a day, by the day in the configured timezone. What
// they answered is in the tables above, but for the wish to go on being asked
export const tasteOffers = pgTable(
  'taste_offers',
  {
    viewerId: viewerId(),
    offeredOn: date('offered_on').notNull(),
    // One of the two is what it was about
    concept: text('concept'),
    keywordId: integer('keyword_id').references(() => keywords.id),
    // When each page showed it
    rateAt: timestamp('rate_at', { withTimezone: true, precision: 3 }),
    tastesAt: timestamp('tastes_at', { withTimezone: true, precision: 3 }),
    keptAt: timestamp('kept_at', { withTimezone: true, precision: 3 }),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.offeredOn] }),
    check('taste_offers_subject', sql`num_nonnulls(${table.concept}, ${table.keywordId}) = 1`),
    check('taste_offers_concept_slug', sql`${table.concept} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
);
