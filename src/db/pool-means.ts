import { avg, eq } from 'drizzle-orm';
import { getDb } from './index.js';
import { imdbRatings, titles } from './schema/index.js';

/** The pool mean `C` of SPEC §6.3 per title type: the mean rating of the rated titles. A type with none is absent. */
export async function poolMeans(): Promise<Partial<Record<(typeof titles.$inferSelect)['type'], number>>> {
  const means = await getDb()
    .select({ type: titles.type, mean: avg(imdbRatings.averageRating).mapWith(Number) })
    .from(titles)
    .innerJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId))
    .groupBy(titles.type);
  return Object.fromEntries(means.map(({ type, mean }) => [type, mean]));
}
