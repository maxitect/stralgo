import { sql } from 'drizzle-orm';
import { type AnyPgColumn, check, date, integer, pgEnum, pgTable, primaryKey, text, timestamp, foreignKey } from 'drizzle-orm/pg-core';
import { givenBy } from './given.js';
import { companies, keywords, networks, people } from './metadata.js';
import { titles } from './titles.js';
import { viewers } from './viewers.js';
import { householdId, ofHousehold } from './households.js';
import { users } from './auth.js';

export const taste = pgEnum('taste', ['favourite', 'love', 'fine', 'less', 'never', 'skip']);

/** The answers from before the present levels that are asked about again (SPEC §8.3): they said less than one can now. */
export const tastesAskedAgain = ['love', 'fine'] as const satisfies readonly (typeof taste.enumValues)[number][];

const viewerId = () => integer('viewer_id').notNull();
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
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.personId] }),
    check('person_tastes_confirmed_check', sql`${table.confirmedAt} >= ${table.answeredAt}`),
    ofHousehold(),
    foreignKey({
      name: 'person_tastes_given_by_household_fk',
      columns: [table.householdId, table.givenBy],
      foreignColumns: [users.householdId, users.id],
    }),
    foreignKey({
      name: 'person_tastes_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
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
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.companyId] }),
    check('company_tastes_confirmed_check', sql`${table.confirmedAt} >= ${table.answeredAt}`),
    ofHousehold(),
    foreignKey({
      name: 'company_tastes_given_by_household_fk',
      columns: [table.householdId, table.givenBy],
      foreignColumns: [users.householdId, users.id],
    }),
    foreignKey({
      name: 'company_tastes_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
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
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.networkId] }),
    check('network_tastes_confirmed_check', sql`${table.confirmedAt} >= ${table.answeredAt}`),
    ofHousehold(),
    foreignKey({
      name: 'network_tastes_given_by_household_fk',
      columns: [table.householdId, table.givenBy],
      foreignColumns: [users.householdId, users.id],
    }),
    foreignKey({
      name: 'network_tastes_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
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
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.keywordId] }),
    check('keyword_tastes_confirmed_check', sql`${table.confirmedAt} >= ${table.answeredAt}`),
    ofHousehold(),
    foreignKey({
      name: 'keyword_tastes_given_by_household_fk',
      columns: [table.householdId, table.givenBy],
      foreignColumns: [users.householdId, users.id],
    }),
    foreignKey({
      name: 'keyword_tastes_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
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
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.concept] }),
    check('concept_tastes_concept_slug', sql`${table.concept} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check('concept_tastes_confirmed_check', sql`${table.confirmedAt} >= ${table.answeredAt}`),
    ofHousehold(),
    foreignKey({
      name: 'concept_tastes_given_by_household_fk',
      columns: [table.householdId, table.givenBy],
      foreignColumns: [users.householdId, users.id],
    }),
    foreignKey({
      name: 'concept_tastes_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

// What an offer or a check is about, one of these: the subjects that a taste can be about
const subject = () => ({
  concept: text('concept'),
  keywordId: integer('keyword_id').references(() => keywords.id),
  companyId: integer('company_id').references(() => companies.id),
  networkId: integer('network_id').references(() => networks.id),
  personId: integer('person_id').references(() => people.id),
});
const oneSubject = (table: Record<keyof ReturnType<typeof subject>, AnyPgColumn>) =>
  sql`num_nonnulls(${table.concept}, ${table.keywordId}, ${table.companyId}, ${table.networkId}, ${table.personId}) = 1`;

/** `refused`: what they keep turning down. `doubted`: a `never` that their own answers speak against. */
export const tasteOfferKind = pgEnum('taste_offer_kind', ['refused', 'doubted']);

// SPEC §8.3: what a viewer was offered about a taste, one a day, by the day in the configured timezone. What they
// answered is in the tables above, but for the wish to leave it as it is
export const tasteOffers = pgTable(
  'taste_offers',
  {
    viewerId: viewerId(),
    offeredOn: date('offered_on').notNull(),
    kind: tasteOfferKind('kind').notNull().default('refused'),
    ...subject(),
    // When each page showed it
    rateAt: timestamp('rate_at', { withTimezone: true, precision: 3 }),
    tastesAt: timestamp('tastes_at', { withTimezone: true, precision: 3 }),
    keptAt: timestamp('kept_at', { withTimezone: true, precision: 3 }),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.offeredOn] }),
    check('taste_offers_subject', oneSubject(table)),
    check('taste_offers_concept_slug', sql`${table.concept} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    ofHousehold(),
    foreignKey({
      name: 'taste_offers_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

// SPEC §8.3, "Is it still never?": the titles each viewer was asked about though a `never` keeps them out, with that
// `never` and when. What they said of the title is in `title_opinions`
export const neverChecks = pgTable(
  'never_checks',
  {
    viewerId: viewerId(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    ...subject(),
    // The last time a page showed it
    checkedAt: timestamp('checked_at', { withTimezone: true, precision: 3 }).notNull(),
    // They said "Still never", which leaves the title unanswered
    stillAt: timestamp('still_at', { withTimezone: true, precision: 3 }),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.titleId] }),
    check('never_checks_subject', oneSubject(table)),
    check('never_checks_concept_slug', sql`${table.concept} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check('never_checks_still_check', sql`${table.stillAt} >= ${table.checkedAt}`),
    ofHousehold(),
    foreignKey({
      name: 'never_checks_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

/** The titles that `rebuild` found to check each viewer's `never`s by, one for each that has one. */
export const neverCandidates = pgTable(
  'never_candidates',
  {
    viewerId: viewerId(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.titleId] }),
    ofHousehold(),
    foreignKey({
      name: 'never_candidates_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);
