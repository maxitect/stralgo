import { sql } from 'drizzle-orm';
import { check, date, integer, pgEnum, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { curatorRuns } from './curator.js';
import { titles } from './titles.js';

export const titleQuestion = pgEnum('title_question', ['who', 'how']);

const userId = () =>
  text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });
const readAt = () => timestamp('read_at', { withTimezone: true }).notNull().defaultNow();
const clearedAt = () => timestamp('cleared_at', { withTimezone: true });

// SPEC §8.3: what an account has read in the notification centre, and what it cleared. The items themselves follow from
// the library, the answers, the rows and the list of concepts, and are not stored. One table for each thing an item is
// about, so that each refers to a table of its own
export const titleNotices = pgTable(
  'title_notices',
  {
    userId: userId(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    question: titleQuestion('question').notNull(),
    readAt: readAt(),
    clearedAt: clearedAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.titleId, table.question] }),
    check('title_notices_cleared_check', sql`${table.clearedAt} >= ${table.readAt}`),
  ],
);

export const picksNotices = pgTable(
  'picks_notices',
  {
    userId: userId(),
    runId: integer('run_id')
      .notNull()
      .references(() => curatorRuns.id),
    readAt: readAt(),
    clearedAt: clearedAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.runId] }),
    check('picks_notices_cleared_check', sql`${table.clearedAt} >= ${table.readAt}`),
  ],
);

/** `changed_on` is a day of `retired` in `src/engine/concepts.ts`, a list in code, so there is no table to point at. */
export const tasteNotices = pgTable(
  'taste_notices',
  {
    userId: userId(),
    changedOn: date('changed_on').notNull(),
    readAt: readAt(),
    clearedAt: clearedAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.changedOn] }),
    check('taste_notices_cleared_check', sql`${table.clearedAt} >= ${table.readAt}`),
  ],
);
