import { sql } from 'drizzle-orm';
import { check, integer, pgEnum, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { companies, networks, people } from './metadata.js';
import { viewers } from './viewers.js';

export const taste = pgEnum('taste', ['love', 'fine', 'less', 'never', 'skip']);

const viewerId = () =>
  integer('viewer_id')
    .notNull()
    .references(() => viewers.id);
// Milliseconds, so that a time survives the trip through JavaScript
const answeredAt = () => timestamp('answered_at', { withTimezone: true, precision: 3 }).notNull().defaultNow();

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
  },
  (table) => [primaryKey({ columns: [table.viewerId, table.personId] })],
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
  },
  (table) => [primaryKey({ columns: [table.viewerId, table.companyId] })],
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
  },
  (table) => [primaryKey({ columns: [table.viewerId, table.networkId] })],
);

/** The concepts and universes are lists in `src/engine/`, so there is no table to point at. */
export const conceptTastes = pgTable(
  'concept_tastes',
  {
    viewerId: viewerId(),
    concept: text('concept').notNull(),
    answer: taste('answer').notNull(),
    answeredAt: answeredAt(),
  },
  (table) => [
    primaryKey({ columns: [table.viewerId, table.concept] }),
    check('concept_tastes_concept_slug', sql`${table.concept} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
);
