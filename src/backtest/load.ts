import { eq } from 'drizzle-orm';
import { readPackedVectors } from '../db/embeddings.js';
import { getDb } from '../db/index.js';
import { poolMeans } from '../db/pool-means.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { imdbRatings, titlePeople, titleRelated, titles } from '../db/schema/index.js';
import type { Data } from './run.js';

/** Everything the backtest reads from the database. */
export async function loadBacktestData(): Promise<Data> {
  const db = getDb();
  const catalogue = await db
    .select({
      imdbId: titles.imdbId,
      type: titles.type,
      name: titles.name,
      releaseDate: titles.releaseDate,
      homeReleaseDate: titles.homeReleaseDate,
    })
    .from(titles);
  // IMDb's table holds its whole dataset, so only the catalogue's rows are read
  const ratings = await db
    .select({ titleId: imdbRatings.imdbId, averageRating: imdbRatings.averageRating, voteCount: imdbRatings.voteCount })
    .from(imdbRatings)
    .innerJoin(titles, eq(titles.imdbId, imdbRatings.imdbId));
  return {
    inputs: await loadProfileInputs(),
    vectors: await readPackedVectors(catalogue.map((title) => title.imdbId)),
    ratings: new Map(ratings.map(({ titleId, ...rating }) => [titleId, rating])),
    means: await poolMeans(),
    links: await db.select().from(titleRelated),
    credits: await db.select().from(titlePeople),
    titles: catalogue,
  };
}
