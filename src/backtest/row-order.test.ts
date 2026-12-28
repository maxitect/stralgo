import { describe, expect, it } from 'vitest';
import { params } from '../engine/params.js';
import { assembleRows } from '../engine/rows.js';
import { withSettings } from './compare.js';
import type { FullData } from './full.js';
import { rowsInput } from './full-rows.js';
import { lowestCounts, partShares, rowTops, tasteLeads } from './row-order.js';
import { answer, audience, day, entry, film, viewers } from './test-history.js';
import { engine } from './trial.js';

const none = { taste: 0, quality: 0, freshness: 0, intent: 0, curator: 0, people: 0, concept: 0, learned: 0, decay: 0 };
const item = (titleId: string, taste: number, freshness: number) => ({
  titleId,
  total: taste + freshness,
  breakdown: { ...none, taste, freshness },
});

describe('what a part decides', () => {
  it('is all of the order for the part that alone differs, and the shares sum to 1', () => {
    const flat = Array.from({ length: 40 }, (_, i) => item(`t${i}`, 0.5, 0.1 - i / 1000));
    const shares = partShares(flat);
    expect(shares.freshness.order).toBeCloseTo(1, 10);
    expect(shares.taste).toEqual({ order: 0, choice: 0 });
    expect(shares.freshness.choice).toBe(0);
    expect(tasteLeads(shares)).toBe(false);
    const mixed = partShares(flat.map((one, i) => item(one.titleId, 0.5 + (i % 3) / 10, i / 100)).sort((a, b) => b.total - a.total));
    expect(Object.values(mixed).reduce((sum, { order }) => sum + order, 0)).toBeCloseTo(1, 10);
  });

  it('counts the titles that leave without the part, and taste leads when it comes first by both', () => {
    // The 20 of highest taste are first; without taste the other 20 are fresher
    const ranked = Array.from({ length: 40 }, (_, i) => item(`t${i}`, 1 - i / 40, i / 1000));
    const shares = partShares(ranked);
    expect(shares.taste.choice).toBe(20);
    expect(shares.freshness.order).toBeLessThan(0);
    expect(tasteLeads(shares)).toBe(true);
  });
});

describe('the rows by score', () => {
  const ids = Array.from({ length: 150 }, (_, i) => `c${i}`);
  const date = day(70);

  function data(viewerCount: number): FullData {
    const used = viewers.slice(0, viewerCount);
    const vector = (i: number) => Float32Array.of(1, (i % 11) / 11, (i % 7) / 7);
    const films = Array.from({ length: 12 }, (_, i) =>
      entry(film(`f${i}`, i + 1), {
        ...(viewerCount > 1 && { audience: audience(1, 2) }),
        vector: Array.from(vector(i)),
        // The second viewer likes only some, so that their tastes differ
        opinions: used.map(({ id }) => answer(id, id === 2 && i % 3 ? 'disliked' : 'liked')),
      }),
    );
    const all = [...films.map(({ titleId }) => titleId), ...ids];
    return {
      inputs: { viewers: used, titles: films },
      vectors: new Map(all.map((id, i) => [id, vector(i)])),
      ratings: new Map(all.map((id, i) => [id, { averageRating: 7 + (i % 5) / 5, voteCount: 5000 + i }])),
      means: { movie: 7, series: 7 },
      links: [],
      credits: [],
      titles: all.map((imdbId) => ({ imdbId, type: 'movie' as const, name: imdbId, releaseDate: '2015-01-01', homeReleaseDate: null })),
      byConcept: new Map(),
      dismissals: [],
      never: new Map(),
    };
  }

  it.each([1, 2])('are in score order, without the titles of an earlier row, with %i viewers', (viewerCount) => {
    const tops = rowTops(data(viewerCount), engine, date).filter(({ ranked }) => ranked.length);
    expect(tops.map(({ rowId }) => rowId)).toEqual(viewerCount > 1 ? ['for-us-movie', 'for-alex-movie', 'for-sam-movie'] : ['for-alex-movie']);
    const earlier = new Set<string>();
    for (const { finished, ranked, totals } of tops) {
      expect(ranked.map(({ total }) => total)).toEqual(ranked.map(({ total }) => total).sort((a, b) => b - a));
      expect(ranked.some(({ titleId }) => earlier.has(titleId))).toBe(false);
      expect(ranked).toHaveLength(Math.min(100, 150 - earlier.size));
      expect(totals).toHaveLength(ranked.length);
      for (const { titleId } of finished) earlier.add(titleId);
    }
  });

  it('hold the finished rows of the engine and leave its parameters as they were', () => {
    const before = { ...params };
    const all = data(2);
    const tops = rowTops(all, engine, date);
    expect(params).toEqual(before);
    const rows = withSettings({}, () => assembleRows(rowsInput(all, all.inputs, engine, date), date));
    for (const { rowId, finished } of tops) expect(finished).toEqual(rows.find((row) => row.rowId === rowId)!.items);
  });

  it('count whose score is the lower', () => {
    expect(lowestCounts([[1, 2], [3, 2], [1, 1], [0, 5]])).toEqual([2, 1]);
    expect(lowestCounts([])).toEqual([]);
  });
});
