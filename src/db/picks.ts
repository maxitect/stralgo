import { desc, eq, inArray, sql } from 'drizzle-orm';
import { PICKED_ROW } from '../addon/rows.js';
import { inTurn } from './in-turn.js';
import type { HouseholdDb } from './index.js';
import { homeRows, pickedTitles, titles, users } from './schema/index.js';

/** The household's row, the title added last first, each with the name of who added it. */
export const readPicked = (db: HouseholdDb) =>
  db
    .select({
      titleId: pickedTitles.titleId,
      name: titles.name,
      type: titles.type,
      releaseDate: titles.releaseDate,
      addedBy: users.name,
    })
    .from(pickedTitles)
    .innerJoin(titles, eq(titles.imdbId, pickedTitles.titleId))
    .leftJoin(users, eq(users.id, pickedTitles.addedBy))
    .orderBy(desc(pickedTitles.addedAt), pickedTitles.titleId);

/** What the other rows leave out: what stands in the household's row, and nothing where that row is off. */
export async function standingPicks(db: HouseholdDb): Promise<Set<string>> {
  const found = await db
    .select({ titleId: pickedTitles.titleId })
    .from(pickedTitles)
    .where(sql`not exists (select 1 from ${homeRows} where ${homeRows.rowId} = ${PICKED_ROW} and not ${homeRows.shown})`);
  return new Set(found.map(({ titleId }) => titleId));
}

/** Puts a title first in the row, also one that is there already. */
export async function addPick(db: HouseholdDb, titleId: string, addedBy: string): Promise<void> {
  await inTurn(db, 'pick', (tx) =>
    tx
      .insert(pickedTitles)
      .values({ titleId, addedBy })
      .onConflictDoUpdate({ target: [pickedTitles.householdId, pickedTitles.titleId], set: { addedBy, addedAt: sql`now()` } }),
  );
}

export async function removePicks(db: HouseholdDb, titleIds: string[]): Promise<void> {
  await db.delete(pickedTitles).where(inArray(pickedTitles.titleId, titleIds));
}
