import { and, asc, eq, inArray } from 'drizzle-orm';
import { concepts } from '../engine/concepts.js';
import { conceptTitles } from '../engine/tastes.js';
import { getDb } from './index.js';
import { poolMeans } from './pool-means.js';
import { readFavourites } from './people.js';
import { loadProfileInputs } from './profile-inputs.js';
import { readConceptTags, readStatedTastes } from './tastes.js';
import { currentModel, imdbRatings, impressions, titleEmbeddings, titlePeople, titles } from './schema/index.js';

/** The answers that act on the rows, with what their titles are found by. A loved person is read as a favourite. */
async function loadTastes() {
  const stated = await readStatedTastes();
  const named = new Set(stated.concepts.map((taste) => taste.concept));
  const refused = stated.people.filter((taste) => taste.answer === 'never');
  return {
    never: {
      people: refused,
      concepts: stated.concepts.filter((taste) => taste.answer === 'never'),
      credits: await getDb()
        .select()
        .from(titlePeople)
        .where(inArray(titlePeople.personId, refused.map((taste) => taste.personId))),
    },
    less: stated.people.filter((taste) => taste.answer === 'less'),
    concepts: stated.concepts,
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
    tastes: await loadTastes(),
    impressions: await getDb()
      .select({ titleId: impressions.titleId, rowId: impressions.rowId, shownOn: impressions.shownOn })
      .from(impressions),
    poolMeans: await poolMeans(),
    catalogue: catalogue.map(({ averageRating, voteCount, ...title }) => ({
      ...title,
      rating: averageRating === null || voteCount === null ? undefined : { averageRating, voteCount },
    })),
  };
}
