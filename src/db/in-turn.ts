import { sql } from 'drizzle-orm';
import type { HouseholdDb } from './index.js';

/**
 * One at a time in the household. The keys from before there were households stand beside the new ones until T144 drops
 * them, and `ON CONFLICT` names one key alone: of two inserts of the same new row at once, the second would fail on the
 * other.
 */
export const inTurn = <T>(db: HouseholdDb, what: string, run: (tx: HouseholdDb) => Promise<T>): Promise<T> =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stralgo.${what}.${db.household}`}))`);
    return run(tx);
  });
