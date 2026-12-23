import { readVectors } from '../db/embeddings.js';
import { getDb } from '../db/index.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { titleRelated, titles } from '../db/schema/index.js';
import type { Data } from './run.js';

/** Everything the backtest reads from the database. */
export async function loadBacktestData(): Promise<Data> {
  const db = getDb();
  return {
    inputs: await loadProfileInputs(),
    vectors: await readVectors(),
    links: await db.select().from(titleRelated),
    titles: await db.select({ imdbId: titles.imdbId, name: titles.name, popularity: titles.popularity }).from(titles),
  };
}
