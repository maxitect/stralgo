import { sql } from 'drizzle-orm';
import { check, index, integer, pgEnum, pgTable, primaryKey, text, timestamp, foreignKey } from 'drizzle-orm/pg-core';
import { givenBy } from './given.js';
import { titles } from './titles.js';
import { viewers } from './viewers.js';
import { householdId, ofHousehold } from './households.js';
import { users } from './auth.js';

export const opinion = pgEnum('opinion', ['favourite', 'loved', 'liked', 'fine', 'disliked', 'interested', 'not_interested', 'skip']);

/** The answers from before the present levels that are asked about again (SPEC §8.3): they said less than one can now. */
export const opinionsAskedAgain = ['liked'] as const satisfies readonly (typeof opinion.enumValues)[number][];

// Milliseconds, so that a time survives the trip through JavaScript and an export
const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 }).notNull().defaultNow();

// SPEC §8.3: each viewer's own answer on a title, the latest one only
export const titleOpinions = pgTable(
  'title_opinions',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    viewerId: integer('viewer_id').notNull(),
    opinion: opinion('opinion').notNull(),
    createdAt: time('created_at'),
    /** What the answer's age counts from (SPEC §5.2). Refining an answer from before the present levels leaves it. */
    updatedAt: time('updated_at'),
    /** When it was given or kept with every present level on offer. Null for one from before, which is asked again. */
    confirmedAt: timestamp('confirmed_at', { withTimezone: true, precision: 3 }),
    givenBy: givenBy(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.titleId, table.viewerId] }),
    index().on(table.viewerId),
    check('title_opinions_confirmed_check', sql`${table.confirmedAt} >= ${table.updatedAt}`),
    ofHousehold(),
    foreignKey({
      name: 'title_opinions_given_by_household_fk',
      columns: [table.householdId, table.givenBy],
      foreignColumns: [users.householdId, users.id],
    }),
    foreignKey({
      name: 'title_opinions_viewer_id_household_fk',
      columns: [table.householdId, table.viewerId],
      foreignColumns: [viewers.householdId, viewers.id],
    }),
  ],
);
