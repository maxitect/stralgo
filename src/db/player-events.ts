import { gt, sql } from 'drizzle-orm';
import { type HouseholdDb, householdWriteDb } from './index.js';
import { playerEventCounts } from './schema/index.js';

type Count = typeof playerEventCounts.$inferSelect;

export async function countPlayerEvent(db: HouseholdDb, { day, action }: Pick<Count, 'day' | 'action'>): Promise<void> {
  await householdWriteDb(db.household)
    .insert(playerEventCounts)
    .values({ day, action, events: 1 })
    .onConflictDoUpdate({
      target: [playerEventCounts.householdId, playerEventCounts.day, playerEventCounts.action],
      set: { events: sql`${playerEventCounts.events} + 1` },
    });
}

/** The events of each day that had any, over the days that end with `today`, the latest first. */
export async function playerEventDays(db: HouseholdDb, today: Count['day'], days: number) {
  const rows = await db
    .select()
    .from(playerEventCounts)
    .where(gt(playerEventCounts.day, sql`${today}::date - ${days}::int`));
  const count = (day: Count['day'], action: Count['action']) =>
    rows.find((row) => row.day === day && row.action === action)?.events ?? 0;
  return [...new Set(rows.map(({ day }) => day))]
    .sort()
    .reverse()
    .map((day) => ({ day, start: count(day, 'start'), pause: count(day, 'pause'), stop: count(day, 'stop') }));
}
