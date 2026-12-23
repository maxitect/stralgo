import { describe, expect, it } from 'vitest';
import { buildProfile } from '../engine/profile.js';
import { tmdbRecommendations } from './baselines.js';
import { day, inputs } from './test-history.js';

const title = (imdbId: string, popularity: number) => ({ imdbId, name: imdbId, popularity });
const titles = [title('a', 1), title('b', 9), title('c', 5), title('d', 7), title('e', 2), title('f', 99)];
const from = (titleId: string, ...seeds: string[]) => seeds.map((seedTitleId) => ({ seedTitleId, titleId }));
const visible = inputs(3, 1);
const input = {
  visible,
  profile: buildProfile({ id: 1 }, visible, day(20)),
  pool: new Set(titles.map((item) => item.imdbId)),
  vectors: new Map(),
  links: [...from('a', 'f01', 'f02', 'f03'), ...from('b', 'f01'), ...from('c', 'f02', 'f03'), ...from('d', 'f03')],
  titles: [...titles, title('f01', 1), title('f02', 1), title('f03', 1)],
  today: day(20),
};

describe('tmdbRecommendations', () => {
  it('orders by the number of watched titles that led there, then popularity, and leaves the rest unranked', () => {
    expect(tmdbRecommendations(input)).toEqual(['a', 'c', 'b', 'd']);
  });
});
