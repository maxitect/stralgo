import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  foreignKey,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { opinion } from './opinions.js';
import { taste } from './tastes.js';
import { titles, titleType } from './titles.js';
import { viewers } from './viewers.js';
import { householdId, ofHousehold } from './households.js';

// SPEC §8.3: what a page asked TMDB for, and what came of it. Working data, dropped after a day

export const lookupSubject = pgEnum('lookup_subject', ['title', 'person']);
export const additionOutcome = pgEnum('addition_outcome', ['added', 'no_imdb_id', 'gone', 'failed']);

const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });
const id = () => integer('id').primaryKey().generatedAlwaysAsIdentity();

export const lookups = pgTable(
  'lookups',
  {
    id: id(),
    // Who asked, for the limit, and whose pages they asked on
    userId: text('user_id').notNull(),
    viewerId: integer('viewer_id').notNull(),
    subject: lookupSubject('subject').notNull(),
    // The search words. They are never logged
    query: text('query').notNull(),
    requestedAt: time('requested_at').notNull().defaultNow(),
    startedAt: time('started_at'),
    finishedAt: time('finished_at'),
    failed: boolean('failed').notNull().default(false),
    householdId: householdId(),
  },
  (table) => [
    check('lookups_failed_check', sql`not ${table.failed} or ${table.finishedAt} is not null`),
    ofHousehold(),
    unique('lookups_household_id_unique').on(table.householdId, table.id),
    foreignKey({
      name: 'lookups_user_id_household_fk',
      columns: [table.householdId, table.userId],
      foreignColumns: [users.householdId, users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'lookups_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);

export const lookupResults = pgTable(
  'lookup_results',
  {
    lookupId: integer('lookup_id').notNull(),
    position: integer('position').notNull(),
    tmdbId: integer('tmdb_id').notNull(),
    // A title's. A person has none
    type: titleType('type'),
    name: text('name').notNull(),
    // A person's job, as TMDB names it
    department: text('department'),
    year: integer('year'),
    // TMDB's poster or photo
    imagePath: text('image_path'),
    popularity: doublePrecision('popularity').notNull(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.lookupId, table.position] }),
    ofHousehold(),
    unique('lookup_results_household_lookup_id_position_unique').on(table.householdId, table.lookupId, table.position),
    foreignKey({
      name: 'lookup_results_lookup_id_household_fk',
      columns: [table.householdId, table.lookupId],
      foreignColumns: [lookups.householdId, lookups.id],
    }).onDelete('cascade'),
  ],
);

// The titles TMDB says a person is known for
export const lookupResultTitles = pgTable(
  'lookup_result_titles',
  {
    lookupId: integer('lookup_id').notNull(),
    position: integer('position').notNull(),
    rank: integer('rank').notNull(),
    name: text('name').notNull(),
    year: integer('year'),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.lookupId, table.position, table.rank] }),
    foreignKey({
      name: 'lookup_result_titles_result_fk',
      columns: [table.householdId, table.lookupId, table.position],
      foreignColumns: [lookupResults.householdId, lookupResults.lookupId, lookupResults.position],
    }).onDelete('cascade'),
    ofHousehold(),
  ],
);

// One result picked and answered: an opinion about a title, or a taste about a person
export const additions = pgTable(
  'additions',
  {
    id: id(),
    lookupId: integer('lookup_id').notNull(),
    position: integer('position').notNull(),
    opinion: opinion('opinion'),
    taste: taste('taste'),
    answeredAt: time('answered_at').notNull(),
    requestedAt: time('requested_at').notNull().defaultNow(),
    startedAt: time('started_at'),
    finishedAt: time('finished_at'),
    outcome: additionOutcome('outcome'),
    // The title it became. A person is known by the result's TMDB id
    titleId: text('title_id').references(() => titles.imdbId),
    householdId: householdId(),
  },
  (table) => [
    foreignKey({
      name: 'additions_result_fk',
      columns: [table.householdId, table.lookupId, table.position],
      foreignColumns: [lookupResults.householdId, lookupResults.lookupId, lookupResults.position],
    }).onDelete('cascade'),
    check('additions_one_answer_check', sql`num_nonnulls(${table.opinion}, ${table.taste}) = 1`),
    check('additions_outcome_check', sql`(${table.outcome} is null) = (${table.finishedAt} is null)`),
    ofHousehold(),
  ],
);
