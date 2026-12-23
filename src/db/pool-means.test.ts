import { describe, expect, it } from 'vitest';
import { poolMeans } from './pool-means.js';
import { imdbRatings, titles } from './schema/index.js';
import { useTestDb } from './test-db.js';

const db = useTestDb();

const rating = (imdbId: string, averageRating: number) => ({ imdbId, averageRating, voteCount: 100 });

describe('poolMeans', () => {
  it('has no mean with no rated title', async () => {
    await db.insert(titles).values({ imdbId: 'tt99000001', name: 'Unrated', type: 'movie' });
    await db.insert(imdbRatings).values(rating('tt99000009', 9));
    expect(await poolMeans()).toEqual({});
  });

  it('takes one mean per type over the rated titles alone', async () => {
    await db.insert(titles).values([
      { imdbId: 'tt99000001', name: 'First Film', type: 'movie' },
      { imdbId: 'tt99000002', name: 'Second Film', type: 'movie' },
      { imdbId: 'tt99000003', name: 'Unrated Film', type: 'movie' },
      { imdbId: 'tt99000004', name: 'Only Series', type: 'series' },
    ]);
    await db
      .insert(imdbRatings)
      // The last is no title of the catalogue
      .values([rating('tt99000001', 6), rating('tt99000002', 7), rating('tt99000004', 8.5), rating('tt99000009', 1)]);
    expect(await poolMeans()).toEqual({ movie: 6.5, series: 8.5 });
  });

  it('keeps ratings and vote counts in range', async () => {
    const insert = (values: typeof imdbRatings.$inferInsert) => db.insert(imdbRatings).values(values);
    await expect(insert(rating('tt99000001', 10.1))).rejects.toThrow();
    await expect(insert(rating('tt99000001', 0.9))).rejects.toThrow();
    await expect(insert({ ...rating('tt99000001', 5), voteCount: 0 })).rejects.toThrow();
    await expect(insert(rating('tt99000001', 10))).resolves.toBeDefined();
  });
});
