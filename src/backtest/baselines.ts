import type { titleRelated, titles } from '../db/schema/index.js';
import { isWatched, rankNaive } from '../engine/naive.js';
import type { buildProfile, ProfileInputs } from '../engine/profile.js';

/** All a ranker may see: the history before the cutoff, what follows from it, and the candidates to order. */
export type RankerInput = {
  visible: ProfileInputs;
  profile: ReturnType<typeof buildProfile>;
  pool: ReadonlySet<string>;
  /** The catalogue's vectors by IMDb id, the candidates' among them */
  vectors: ReadonlyMap<string, readonly number[]>;
  links: (typeof titleRelated.$inferSelect)[];
  titles: Pick<typeof titles.$inferSelect, 'imdbId' | 'name' | 'popularity'>[];
  today: Date;
};

/** Orders candidates of the pool, best first. It may leave some out. A ranker not built yet has no `rank`. */
export type Ranker = { name: string; rank?: (input: RankerInput) => string[] };

export function tmdbRecommendations({ visible, links, titles }: RankerInput): string[] {
  const library = visible.titles.flatMap(({ item }) => item ?? []);
  return rankNaive({ watched: library.filter(isWatched), library, links, titles }).map(({ titleId }) => titleId);
}
