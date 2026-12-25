import { and, count, eq, ne } from 'drizzle-orm';
import { getDb } from './index.js';
import { currentModel, setupPutAway, titleEmbeddings, titleOpinions } from './schema/index.js';

export async function isPutAway(userId: string): Promise<boolean> {
  const found = await getDb().select().from(setupPutAway).where(eq(setupPutAway.userId, userId));
  return found.length > 0;
}

export async function setPutAway(userId: string, away: boolean): Promise<void> {
  if (away) await getDb().insert(setupPutAway).values({ userId }).onConflictDoNothing();
  else await getDb().delete(setupPutAway).where(eq(setupPutAway.userId, userId));
}

/** The viewer's answers about titles, without the skips. */
export async function countRatings(viewerId: number): Promise<number> {
  const [row] = await getDb()
    .select({ count: count() })
    .from(titleOpinions)
    .where(and(eq(titleOpinions.viewerId, viewerId), ne(titleOpinions.opinion, 'skip')));
  return row!.count;
}

/** Whether any title has a vector, without which there is nothing to ask about or to place. */
export async function hasEmbeddedTitles(): Promise<boolean> {
  const found = await getDb()
    .select({ titleId: titleEmbeddings.titleId })
    .from(titleEmbeddings)
    .where(eq(titleEmbeddings.modelId, currentModel.id))
    .limit(1);
  return found.length > 0;
}
