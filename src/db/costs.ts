import { eq, gte, sql, sum } from 'drizzle-orm';
import { monthOf } from './ai-settings.js';
import type { HouseholdDb, Queries } from './index.js';
import { householdCosts, households } from './schema/index.js';

type Cost = typeof householdCosts.$inferSelect;

const counted = sql`coalesce(${householdCosts.costUsd}, ${householdCosts.mostUsd})`;

/**
 * What the household may pay for in a month, and what counts for this one: each run at its cost, or at its most while
 * that is not known. The first household has no limit (SPEC §10.4).
 */
export async function householdMoney(db: Queries, timezone: string, now: Date): Promise<{ limit: number | null; spent: number }> {
  const [own] = await db.select({ limit: households.monthUsd }).from(households);
  const [found] = await db
    .select({ spent: sum(counted).mapWith(Number) })
    .from(householdCosts)
    .where(gte(householdCosts.bookedAt, monthOf(timezone, now)));
  return { limit: own!.limit, spent: found?.spent ?? 0 };
}

/**
 * Books a paid run at the most it can cost, before anything is sent. Nothing where the month has no room for it: then it
 * must not start. One after another, so that two processes never take the same room.
 */
export const bookCost = (
  db: HouseholdDb,
  { feature, mostUsd }: Pick<Cost, 'feature' | 'mostUsd'>,
  timezone: string,
  now = new Date(),
): Promise<Cost['id'] | undefined> =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stralgo.costs.${db.household}`}))`);
    const { limit, spent } = await householdMoney(tx, timezone, now);
    if (limit !== null && spent + mostUsd > limit) return undefined;
    const [booked] = await tx.insert(householdCosts).values({ feature, mostUsd, bookedAt: now }).returning({ id: householdCosts.id });
    return booked!.id;
  });

/** What the run cost, once it has ended. Null where it is not known: it goes on counting at its most. */
export async function settleCost(db: HouseholdDb, id: Cost['id'], costUsd: number | null): Promise<void> {
  if (costUsd !== null) await db.update(householdCosts).set({ costUsd }).where(eq(householdCosts.id, id));
}
