import { boolean, date, integer, pgTable, primaryKey, text, timestamp, foreignKey } from 'drizzle-orm/pg-core';
import { sessions, users } from './auth.js';
import { curatorRuns } from './curator.js';
import { titleQuestion } from './notifications.js';
import { titles } from './titles.js';
import { householdId, ofHousehold } from './households.js';

// SPEC §8.3: a device that asked to be notified. It hangs on the sign-in of that device, so that signing out, here or
// everywhere, ends it. The account is the session's
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    sessionId: text('session_id')
      .primaryKey()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    householdId: householdId(),
  },
  () => [ofHousehold()],
);

const userId = () => text('user_id').notNull();
const sentAt = () => timestamp('sent_at', { withTimezone: true }).notNull().defaultNow();

// SPEC §8.3: the items of the notification centre an account was notified of, so that none is told of twice and the
// morning sends one a day. One table for each thing an item is about, as for what was read
export const titlePushes = pgTable(
  'title_pushes',
  {
    userId: userId(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    question: titleQuestion('question').notNull(),
    sentAt: sentAt(),
    // Sent right after a viewing: it does not use up the morning's one. Only a title is told of so
    afterViewing: boolean('after_viewing').notNull().default(false),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.titleId, table.question] }),
    ofHousehold(),
    foreignKey({
      name: 'title_pushes_user_id_household_fk',
      columns: [table.householdId, table.userId],
      foreignColumns: [users.householdId, users.id],
    }).onDelete('cascade'),
  ],
);

export const picksPushes = pgTable(
  'picks_pushes',
  {
    userId: userId(),
    runId: integer('run_id').notNull(),
    sentAt: sentAt(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.runId] }),
    ofHousehold(),
    foreignKey({
      name: 'picks_pushes_run_id_household_fk',
      columns: [table.householdId, table.runId],
      foreignColumns: [curatorRuns.householdId, curatorRuns.id],
    }),
    foreignKey({
      name: 'picks_pushes_user_id_household_fk',
      columns: [table.householdId, table.userId],
      foreignColumns: [users.householdId, users.id],
    }).onDelete('cascade'),
  ],
);

export const tastePushes = pgTable(
  'taste_pushes',
  {
    userId: userId(),
    changedOn: date('changed_on').notNull(),
    sentAt: sentAt(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.changedOn] }),
    ofHousehold(),
    foreignKey({
      name: 'taste_pushes_user_id_household_fk',
      columns: [table.householdId, table.userId],
      foreignColumns: [users.householdId, users.id],
    }).onDelete('cascade'),
  ],
);
