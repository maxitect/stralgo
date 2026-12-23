import type { titleRelated, titles } from '../db/schema/index.js';
import { isWatched, rankNaive } from '../engine/naive.js';
import type { History } from './split.js';

/** All a ranker may see: the history before the cutoff, what follows from it, and the candidates to order. */
export type RankerInput = {
  visible: History;
  pool: ReadonlySet<string>;
  links: (typeof titleRelated.$inferSelect)[];
  titles: Pick<typeof titles.$inferSelect, 'imdbId' | 'name' | 'popularity'>[];
  today: Date;
};

/** Orders candidates of the pool, best first. It may leave some out. A ranker not built yet has no `rank`. */
export type Ranker = { name: string; rank?: (input: RankerInput) => string[] };

export const tmdbRecommendations = ({ visible, links, titles }: RankerInput) =>
  rankNaive({ watched: visible.items.filter(isWatched), library: visible.items, links, titles }).map(
    ({ titleId }) => titleId,
  );
