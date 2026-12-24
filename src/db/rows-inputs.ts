import { and, asc, eq, inArray } from 'drizzle-orm';
import { concepts } from '../engine/concepts.js';
import { conceptTitles } from '../engine/tastes.js';
import { getDb } from './index.js';
import { poolMeans } from './pool-means.js';
import { readFavourites } from './people.js';
import { loadProfileInputs } from './profile-inputs.js';
import { readConceptTags, readStatedTastes } from './tastes.js';
import { currentModel, imdbRatings, impressions, titleEmbeddings, titlePeople, titles } from './schema/index.js';

/** The `never` answers, with what `neverTitles` finds their titles by. */
async function loadNever() {
  const stated = await readStatedTastes();
  const refused = stated.people.filter((taste) => taste.answer === 'never');
  const refusedConcepts = stated.concepts.filter((taste) => taste.answer === 'never');
  const named = new Set(refusedConcepts.map((taste) => taste.concept));
  return {
    people: refused,
    concepts: refusedConcepts,
    credits: await getDb()
      .select()
      .from(titlePeople)
      .where(inArray(titlePeople.personId, refused.map((taste) => taste.personId))),
    byConcept: conceptTitles(concepts, await readConceptTags(concepts.filter((concept) => named.has(concept.slug)))),
  };
}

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
    favourites: await readFavourites(),
    never: await loadNever(),
    impressions: await getDb()
      .select({ titleId: impressions.titleId, shownOn: impressions.shownOn })
      .from(impressions),
    poolMeans: await poolMeans(),
    catalogue: catalogue.map(({ averageRating, voteCount, ...title }) => ({
      ...title,
      rating: averageRating === null || voteCount === null ? undefined : { averageRating, voteCount },
    })),
  };
}
