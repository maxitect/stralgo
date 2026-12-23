import { readVectors } from '../db/embeddings.js';
import { getDb } from '../db/index.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { titleRelated, titles } from '../db/schema/index.js';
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
  const catalogue = await db.select({ imdbId: titles.imdbId, name: titles.name, popularity: titles.popularity }).from(titles);
  return {
    inputs: await loadProfileInputs(),
    vectors: await packedVectors(catalogue.map((title) => title.imdbId)),
    links: await db.select().from(titleRelated),
    titles: catalogue,
  };
}
