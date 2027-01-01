import { inArray } from 'drizzle-orm';
import { readAudiences } from './audiences.js';
import type { HouseholdDb } from './index.js';
import { externalWatches, libraryItems, titleOpinions } from './schema/index.js';

/** What is known of who has watched each of the titles: the library item, the audience, the marks and the answers. */
export async function readWatches(db: HouseholdDb, titleIds: string[]) {
  const items = new Map(
    (await db.select().from(libraryItems).where(inArray(libraryItems.titleId, titleIds))).map((item) => [item.titleId, item]),
  );
  const audiences = await readAudiences(db, titleIds);
  const marks = Map.groupBy(
    await db.select().from(externalWatches).where(inArray(externalWatches.titleId, titleIds)),
    (mark) => mark.titleId,
  );
  const answers = Map.groupBy(
    await db.select().from(titleOpinions).where(inArray(titleOpinions.titleId, titleIds)),
    (answer) => answer.titleId,
  );
  return new Map(
    titleIds.map((titleId) => [
      titleId,
      {
        item: items.get(titleId),
        audience: audiences.get(titleId),
        seen: marks.get(titleId) ?? [],
        opinions: answers.get(titleId) ?? [],
      },
    ]),
  );
}
