import { and, asc, eq, inArray } from 'drizzle-orm';
import { homeRelease } from './home-releases.js';
import type { HouseholdDb } from './index.js';
import { poolMeans } from './pool-means.js';
import { readFavourites } from './people.js';
import { loadProfileInputs } from './profile-inputs.js';
import { readNarrowFine, readStatedTastes, readSubjectTitles } from './tastes.js';
import { currentModel, imdbRatings, impressions, titleEmbeddings, titlePeople, titles } from './schema/index.js';

/** The answers that act on the rows, with what their titles are found by. A loved person is read as a favourite. */
export async function loadTastes(db: HouseholdDb) {
  const stated = await readStatedTastes(db);
  const concepts = [...stated.concepts, ...(await readNarrowFine(db))];
  const named = new Set(concepts.map((taste) => taste.concept));
  const refused = stated.people.filter((taste) => taste.answer === 'never');
  return {
    never: {
      people: refused,
      concepts: stated.concepts.filter((taste) => taste.answer === 'never'),
      credits: await db
        .select()
        .from(titlePeople)
        .where(inArray(titlePeople.personId, refused.map((taste) => taste.personId))),
    },
    less: stated.people.filter((taste) => taste.answer === 'less'),
    concepts,
    byConcept: await readSubjectTitles(db, named),
  };
}

/**
 * What the rows are assembled from: every embedded title, and the household, whose `releaseRegions` say when a film came
 * out at home. The candidates' vectors come apart.
 */
export async function loadRowsInputs(db: HouseholdDb, releaseRegions: readonly string[]) {
  const catalogue = await db
    .select({
      imdbId: titles.imdbId,
      type: titles.type,
      name: titles.name,
      releaseDate: titles.releaseDate,
      homeReleaseDate: await homeRelease(db, releaseRegions),
      averageRating: imdbRatings.averageRating,
      voteCount: imdbRatings.voteCount,
    })
    .from(titles)
    .innerJoin(titleEmbeddings, and(eq(titleEmbeddings.titleId, titles.imdbId), eq(titleEmbeddings.modelId, currentModel.id)))
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId))
    .orderBy(asc(titles.imdbId));
  return {
    inputs: await loadProfileInputs(db),
    favourites: await readFavourites(db),
    tastes: await loadTastes(db),
    impressions: await db
      .select({ titleId: impressions.titleId, rowId: impressions.rowId, shownOn: impressions.shownOn })
      .from(impressions),
    poolMeans: await poolMeans(),
    catalogue: catalogue.map(({ averageRating, voteCount, ...title }) => ({
      ...title,
      rating: averageRating === null || voteCount === null ? undefined : { averageRating, voteCount },
    })),
  };
}
