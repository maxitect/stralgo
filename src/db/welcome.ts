import { eq, sql } from 'drizzle-orm';
import { setAccountViewer } from './accounts.js';
import type { HouseholdDb } from './index.js';
import { households, householdSettings, users } from './schema/index.js';
import { setSharing } from './strategies.js';
import { addViewer } from './viewers.js';

// SPEC §8.3, _Joining_: what an invited household is told and asked before anything else

/** What the admin of a household with nobody in it says: who watches, themselves first, and where their clock is. */
export type Beginning = { viewers: string[]; timezone: string };

/**
 * Notes that the account was told what is kept, with what it answered there: all of it, or nothing. `shares` is not given
 * where it was not asked. Sent twice, the names of the first stand.
 */
export const begin = (db: HouseholdDb, userId: string, { shares, beginning }: { shares?: boolean; beginning?: Beginning }, now = new Date()): Promise<void> =>
  db.transaction(async (tx) => {
    // One at a time, so that two tabs do not both name who watches
    const [account] = await tx.select({ viewerId: users.viewerId }).from(users).where(eq(users.id, userId)).for('update');
    if (beginning && account?.viewerId == null) {
      for (const [at, name] of beginning.viewers.entries()) {
        const added = await addViewer(tx, name);
        if (at === 0 && typeof added === 'object') await setAccountViewer(tx, userId, added.id);
      }
      const clock = { timezone: beginning.timezone, timezoneChosenAt: now };
      await tx.insert(householdSettings).values(clock).onConflictDoUpdate({ target: householdSettings.householdId, set: clock });
    }
    if (shares !== undefined) await setSharing(tx, shares);
    await tx.update(users).set({ toldAt: sql`coalesce(${users.toldAt}, ${now.toISOString()}::timestamptz)` }).where(eq(users.id, userId));
  });

/** The household's own line: what it is called, since when it is here, and whether its addon has an address. */
export async function ownHousehold(db: HouseholdDb) {
  const [own] = await db.select({ name: households.name, createdAt: households.createdAt, hasToken: sql<boolean>`${households.tokenHash} is not null` }).from(households);
  return own!;
}
