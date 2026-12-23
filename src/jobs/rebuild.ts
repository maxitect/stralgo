import { asc, eq } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import {
  libraryItems,
  recommendationItems,
  recommendationRuns,
  titleRelated,
  titles,
  titleType,
  viewers,
} from '../db/schema/index.js';
import { isWatched, rankNaive } from '../engine/naive.js';
import { params } from '../engine/params.js';
import { splitRowId } from '../engine/rows.js';

/** Writes a new recommendation run holding the household's first pair of rows (SPEC §2.3). */
export async function rebuild(rank: typeof rankNaive = rankNaive) {
  const db = getDb();
  const active = await db.select().from(viewers).where(eq(viewers.active, true)).orderBy(asc(viewers.position));
  const [first] = active;
  if (!first) throw new Error('No active viewer: nothing to rank for');
  const pairId = active.length > 1 ? 'for-us' : `for-${first.slug}`;

  const library = await db.select().from(libraryItems);
  const known = await db
    .select({ imdbId: titles.imdbId, type: titles.type, name: titles.name, popularity: titles.popularity })
    .from(titles);
  const ranked = rank({
    watched: library.filter(isWatched),
    library,
    links: await db.select().from(titleRelated),
    titles: known,
  });
  const types = new Map(known.map((title) => [title.imdbId, title.type]));
  const rows = titleType.enumValues.map((type) => ({
    rowId: splitRowId(pairId, type),
    items: ranked.filter(({ titleId }) => types.get(titleId) === type).slice(0, params.row_size),
  }));
  const placed = rows.flatMap(({ rowId, items }) => items.map((item, index) => ({ ...item, rowId, rank: index + 1 })));

  await db.transaction(async (tx) => {
    const [run] = await tx.insert(recommendationRuns).values({ engine: 'naive' }).returning();
    if (placed.length) {
      await tx.insert(recommendationItems).values(placed.map((item) => ({ ...item, runId: run!.id })));
    }
    await tx.update(recommendationRuns).set({ outcome: 'succeeded' }).where(eq(recommendationRuns.id, run!.id));
  });

  console.log(`rebuild: ${rows.map(({ rowId, items }) => `${items.length} titles in row ${rowId}`).join(', ')}`);
  return { rowsRead: library.length, rowsWritten: placed.length };
}
