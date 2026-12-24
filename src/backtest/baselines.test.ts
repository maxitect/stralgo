import { describe, expect, it } from 'vitest';
import { buildProfile } from '../engine/profile.js';
import { imdbVotes, imdbWeightedRating, tmdbRecommendations } from './baselines.js';
import { day, inputs } from './test-history.js';

const title = (imdbId: string, type: 'movie' | 'series' = 'movie') => ({
  imdbId,
  type,
  name: imdbId,
  releaseDate: null,
  homeReleaseDate: null,
});
const titles = [title('a'), title('b'), title('c'), title('d'), title('e', 'series'), title('f', 'series')];
const rating = (averageRating: number, voteCount: number) => ({ averageRating, voteCount });
// c and d tie on votes; e and f hold the same rating, on few and on many votes
const ratings = new Map([
  ['a', rating(9, 100)],
  ['b', rating(8, 500_000)],
  ['c', rating(5, 20_000)],
  ['d', rating(7, 20_000)],
  ['e', rating(9, 2000)],
  ['f', rating(9, 200_000)],
]);
const from = (titleId: string, ...seeds: string[]) => seeds.map((seedTitleId) => ({ seedTitleId, titleId }));
const visible = inputs(3, 1);
const input = {
  visible,
  profile: buildProfile({ id: 1 }, visible, day(20)),
  pool: new Set(titles.map((item) => item.imdbId)),
  vectors: new Map(),
  library: new Map(),
  ratings,
  means: { movie: 6.5, series: 7 },
  links: [...from('a', 'f01'), ...from('b', 'f03'), ...from('c', 'f01', 'f02', 'f03'), ...from('d', 'f02', 'f03')],
  titles: [...titles, title('f01'), title('f02'), title('f03')],
  credits: [],
  today: day(20),
};

describe('tmdbRecommendations', () => {
  it('orders by the number of watched titles that led there, then votes, and leaves the rest unranked', () => {
    expect(tmdbRecommendations(input)).toEqual(['c', 'd', 'b', 'a']);
  });
});

describe('imdbVotes', () => {
  it('orders the pool by votes, a tie in pool order', () => {
    expect(imdbVotes(input)).toEqual(['b', 'f', 'c', 'd', 'e', 'a']);
  });
});

describe('imdbWeightedRating', () => {
  it('orders the pool by the rating pulled towards the mean of its type', () => {
    // f 8.98, b 7.99, e 8.00, d 6.90, a 6.55, c 5.30
    expect(imdbWeightedRating(input)).toEqual(['f', 'e', 'b', 'd', 'a', 'c']);
  });
});
