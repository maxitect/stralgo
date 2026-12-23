import { and, asc, eq } from 'drizzle-orm';
import { getDb } from './index.js';
import { poolMeans } from './pool-means.js';
import { readOpinions } from './opinions.js';
import { loadProfileInputs } from './profile-inputs.js';
import { currentModel, imdbRatings, titleEmbeddings, titles } from './schema/index.js';

/** What the rows are assembled from: every embedded title, and the household. The candidates' vectors come apart. */
export async function loadRowsInputs() {
  const catalogue = await getDb()
    .select({
      imdbId: titles.imdbId,
      type: titles.type,
      name: titles.name,
      releaseDate: titles.releaseDate,
      homeReleaseDate: titles.homeReleaseDate,
      averageRating: imdbRatings.averageRating,
      voteCount: imdbRatings.voteCount,
    })
    .from(titles)
    .innerJoin(titleEmbeddings, and(eq(titleEmbeddings.titleId, titles.imdbId), eq(titleEmbeddings.modelId, currentModel.id)))
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId))
    .orderBy(asc(titles.imdbId));
  return {
    inputs: await loadProfileInputs(),
    opinions: await readOpinions(),
    poolMeans: await poolMeans(),
    catalogue: catalogue.map(({ averageRating, voteCount, ...title }) => ({
      ...title,
      rating: averageRating === null || voteCount === null ? undefined : { averageRating, voteCount },
    })),
  };
}
