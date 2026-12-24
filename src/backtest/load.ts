import { eq } from 'drizzle-orm';
import { readVectors } from '../db/embeddings.js';
import { getDb } from '../db/index.js';
import { poolMeans } from '../db/pool-means.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { imdbRatings, titlePeople, titleRelated, titles } from '../db/schema/index.js';
import type { Data } from './run.js';

// Holds the memory of reading the whole catalogue's vectors down: each batch is packed before the next is parsed
const VECTOR_BATCH = 2000;

async function packedVectors(titleIds: string[]): Promise<Data['vectors']> {
  const vectors = new Map<string, Float32Array>();
  for (let start = 0; start < titleIds.length; start += VECTOR_BATCH) {
    for (const [titleId, vector] of await readVectors(titleIds.slice(start, start + VECTOR_BATCH))) {
      vectors.set(titleId, Float32Array.from(vector));
    }
  }
  return vectors;
}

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
    vectors: await packedVectors(catalogue.map((title) => title.imdbId)),
    ratings: new Map(ratings.map(({ titleId, ...rating }) => [titleId, rating])),
    means: await poolMeans(),
    links: await db.select().from(titleRelated),
    credits: await db.select().from(titlePeople),
    titles: catalogue,
  };
}
