import type { poolMeans } from '../db/pool-means.js';
import type { conceptTastes, imdbRatings, personTastes, titlePeople, titleRelated, titles } from '../db/schema/index.js';
import type { Context } from '../engine/eligibility.js';
import { isWatched, rankNaive } from '../engine/naive.js';
import type { buildProfile, ProfileInputs } from '../engine/profile.js';
import { weightedRating } from '../engine/score.js';

/** All a ranker may see: the history before the cutoff, what follows from it, and the candidates to order. */
export type RankerInput = {
  visible: ProfileInputs;
  profile: ReturnType<typeof buildProfile>;
  /** In id order */
  pool: ReadonlySet<string>;
  /** Of every candidate, by IMDb id */
  ratings: ReadonlyMap<string, Pick<typeof imdbRatings.$inferSelect, 'averageRating' | 'voteCount'>>;
  means: Awaited<ReturnType<typeof poolMeans>>;
  /** The catalogue's vectors by IMDb id, the candidates' among them */
  vectors: ReadonlyMap<string, Float32Array>;
  links: (typeof titleRelated.$inferSelect)[];
  /** Who is in each title of the catalogue. It says nothing of any viewer */
  credits: (typeof titlePeople.$inferSelect)[];
  /** What the viewer said of people and concepts */
  tastes?: {
    loved: (Pick<typeof personTastes.$inferSelect, 'personId'> & Partial<Pick<typeof personTastes.$inferSelect, 'answer'>>)[];
    less: Pick<typeof personTastes.$inferSelect, 'personId'>[];
    concepts: Pick<typeof conceptTastes.$inferSelect, 'concept' | 'answer'>[];
    byConcept: ReadonlyMap<string, ReadonlySet<string>>;
  };
  titles: Pick<typeof titles.$inferSelect, 'imdbId' | 'type' | 'name' | 'releaseDate' | 'homeReleaseDate'>[];
  /** The engagement kind of each library title on the cutoff date */
  library: Context['library'];
  today: Date;
};

/**
 * Orders candidates of the pool, best first. It may leave some out. A ranker not built yet has no `rank`. An engine
 * ranker sees only the candidates that pass eligibility on the cutoff date; a baseline sees them all.
 */
export type Ranker = { name: string; engine?: boolean; rank?: (input: RankerInput) => string[] };

// The sort is stable, so ties stay in the pool's order
const highestFirst = (pool: ReadonlySet<string>, score: (titleId: string) => number) =>
  [...pool].sort((a, b) => score(b) - score(a));

export const imdbVotes = ({ pool, ratings }: RankerInput) =>
  highestFirst(pool, (titleId) => ratings.get(titleId)!.voteCount);

export function imdbWeightedRating({ pool, ratings, means, titles }: RankerInput): string[] {
  const types = new Map(titles.map((title) => [title.imdbId, title.type]));
  const scores = new Map(
    [...pool].map((titleId) => {
      const { averageRating, voteCount } = ratings.get(titleId)!;
      const type = types.get(titleId)!;
      return [titleId, weightedRating(averageRating, voteCount, means[type]!, type)];
    }),
  );
  return highestFirst(pool, (titleId) => scores.get(titleId)!);
}

export function tmdbRecommendations({ visible, links, titles, ratings }: RankerInput): string[] {
  // Library titles, the hidden ones among them, have no TMDB popularity and would lose every tie (SPEC §9.2)
  const known = titles.map((title) => ({ ...title, popularity: ratings.get(title.imdbId)?.voteCount ?? null }));
  const library = visible.titles.flatMap(({ item }) => item ?? []);
  return rankNaive({ watched: library.filter(isWatched), library, links, titles: known }).map(({ titleId }) => titleId);
}
