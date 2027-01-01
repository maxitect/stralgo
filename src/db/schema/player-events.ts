import { sql } from 'drizzle-orm';
import { check, date, integer, pgEnum, pgTable, primaryKey, unique } from 'drizzle-orm/pg-core';
import { householdId, ofHousehold } from './households.js';

export const playerAction = pgEnum('player_action', ['start', 'pause', 'stop']);

// SPEC §8.1. How many events the players sent on a day, and nothing of what was played or when
export const playerEventCounts = pgTable(
  'player_event_counts',
  {
    /** The day in the configured timezone (SPEC §10.8). */
    day: date('day').notNull(),
    action: playerAction('action').notNull(),
    events: integer('events').notNull(),
    householdId: householdId(),
  },
  (table) => [
    primaryKey({ columns: [table.day, table.action] }),
    check('player_event_counts_events_check', sql`${table.events} >= 1`),
    ofHousehold(),
    unique('player_event_counts_household_day_action_unique').on(table.householdId, table.day, table.action),
  ],
);
