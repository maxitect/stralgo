import { asc, eq } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import {
  libraryItems,
  recommendationItems,
  recommendationRuns,
  titleRelated,
  titles,
  viewers,
} from '../db/schema/index.js';
import { isWatched, rankNaive } from '../engine/naive.js';
import { params } from '../engine/params.js';

/** Writes a new recommendation run holding the household's first row (SPEC §2.3). */
export async function rebuild(rank: typeof rankNaive = rankNaive) {
  const db = getDb();
  const active = await db.select().from(viewers).where(eq(viewers.active, true)).orderBy(asc(viewers.position));
  const [first] = active;
  if (!first) throw new Error('No active viewer: nothing to rank for');
  const rowId = active.length > 1 ? 'for-us' : `for-${first.slug}`;

  const library = await db.select().from(libraryItems);
  const ranked = rank({
    watched: library.filter(isWatched),
    library,
    links: await db.select().from(titleRelated),
    titles: await db.select({ imdbId: titles.imdbId, name: titles.name, popularity: titles.popularity }).from(titles),
  }).slice(0, params.row_size);

  await db.transaction(async (tx) => {
    const [run] = await tx.insert(recommendationRuns).values({ engine: 'naive' }).returning();
    if (ranked.length) {
      await tx
        .insert(recommendationItems)
        .values(ranked.map((item, index) => ({ ...item, runId: run!.id, rowId, rank: index + 1 })));
    }
    await tx.update(recommendationRuns).set({ outcome: 'succeeded' }).where(eq(recommendationRuns.id, run!.id));
  });

  console.log(`rebuild: ${ranked.length} titles in row ${rowId}`);
  return { rowsRead: library.length, rowsWritten: ranked.length };
}
