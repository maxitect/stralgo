import { eq } from 'drizzle-orm';
import { readPackedVectors } from '../db/embeddings.js';
import { getDb } from '../db/index.js';
import { poolMeans } from '../db/pool-means.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { imdbRatings, titlePeople, titleRelated, titles } from '../db/schema/index.js';
import { readConceptTags, readStatedTastes } from '../db/tastes.js';
import { concepts } from '../engine/concepts.js';
import { conceptTitles } from '../engine/tastes.js';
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
  const inputs = await loadProfileInputs();
  const stated = await readStatedTastes();
  const byConcept = conceptTitles(concepts, await readConceptTags(concepts));
  // `never` is left out: the backtest reads no refusal
  const tastes = new Map(
    inputs.viewers.map(({ id }) => {
      const people = stated.people.filter((taste) => taste.viewerId === id);
      return [
        id,
        {
          loved: people.filter((taste) => taste.answer === 'love'),
          less: people.filter((taste) => taste.answer === 'less'),
          concepts: stated.concepts.filter((taste) => taste.viewerId === id),
          byConcept,
        },
      ];
    }),
  );
  return {
    inputs,
    tastes,
    vectors: await readPackedVectors(catalogue.map((title) => title.imdbId)),
    ratings: new Map(ratings.map(({ titleId, ...rating }) => [titleId, rating])),
    means: await poolMeans(),
    links: await db.select().from(titleRelated),
    credits: await db.select().from(titlePeople),
    titles: catalogue,
  };
}
