import { date, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { sessions, users } from './auth.js';
import { curatorRuns } from './curator.js';
import { titleQuestion } from './notifications.js';
import { titles } from './titles.js';

// SPEC §8.3: a device that asked to be notified. It hangs on the sign-in of that device, so that signing out, here or
// everywhere, ends it. The account is the session's
export const pushSubscriptions = pgTable('push_subscriptions', {
  sessionId: text('session_id')
    .primaryKey()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
});

const userId = () =>
  text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });
const sentAt = () => timestamp('sent_at', { withTimezone: true }).notNull().defaultNow();

// SPEC §8.3: the items of the notification centre an account was notified of, so that none is told of twice and one
// notification goes out a day. One table for each thing an item is about, as for what was read
export const titlePushes = pgTable(
  'title_pushes',
  {
    userId: userId(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    question: titleQuestion('question').notNull(),
    sentAt: sentAt(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.titleId, table.question] })],
);

export const picksPushes = pgTable(
  'picks_pushes',
  {
    userId: userId(),
    runId: integer('run_id')
      .notNull()
      .references(() => curatorRuns.id),
    sentAt: sentAt(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.runId] })],
);

export const tastePushes = pgTable(
  'taste_pushes',
  {
    userId: userId(),
    changedOn: date('changed_on').notNull(),
    sentAt: sentAt(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.changedOn] })],
);
