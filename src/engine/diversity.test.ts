import { describe, expect, it } from 'vitest';
import { applyCaps, holdsCaps, mmr } from './diversity.js';
import { params } from './params.js';

const id = (i: number) => `t${String(i).padStart(3, '0')}`;

// Mulberry32, so that the generated pools are the same on every run
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pool(length: number, seed: number, dimensions = 8) {
  const random = seeded(seed);
  const candidates = Array.from({ length }, (_, i) => ({ titleId: id(i), total: random() })).sort(
    (a, b) => b.total - a.total,
  );
  const vectors = new Map(
    candidates.map(({ titleId }) => [titleId, Array.from({ length: dimensions }, () => random() - 0.5)]),
  );
  return { candidates, vectors };
}

const cases = Array.from({ length: 30 }, (_, seed) => ({ seed, length: seed * 3, size: 1 + (seed % 7) * 6 }));
const lambdas = [0.01, 0.3, params.mmr_lambda, 1];

describe('mmr', () => {
  it('keeps the score order when relevance is everything', () => {
    for (const { seed, length } of cases) {
      const { candidates, vectors } = pool(length, seed);
      expect(mmr(candidates, vectors, 1, length)).toEqual(candidates);
    }
  });

  it('keeps the best title first', () => {
    for (const { seed, length, size } of cases.slice(1)) {
      const { candidates, vectors } = pool(length, seed);
      for (const lambda of lambdas) expect(mmr(candidates, vectors, lambda, size)[0]).toBe(candidates[0]);
    }
  });

  it('gives a clean selection, the same each time', () => {
    for (const { seed, length, size } of cases) {
      const { candidates, vectors } = pool(length, seed);
      for (const lambda of lambdas) {
        const picked = mmr(candidates, vectors, lambda, size);
        expect(picked).toHaveLength(Math.min(size, length));
        expect(new Set(picked).size).toBe(picked.length);
        expect(picked.every((title) => candidates.includes(title))).toBe(true);
        expect(mmr(candidates, vectors, lambda, size)).toEqual(picked);
      }
    }
  });

  it('puts a different title before a near-duplicate that scores a little higher', () => {
    const candidates = [
      { titleId: 'first', total: 0.9 },
      { titleId: 'copy', total: 0.89 },
      { titleId: 'other', total: 0.7 },
    ];
    const vectors = new Map([
      ['first', [1, 0]],
      ['copy', [1, 0.01]],
      ['other', [0, 1]],
    ]);
    expect(mmr(candidates, vectors, params.mmr_lambda, 3).map((c) => c.titleId)).toEqual(['first', 'other', 'copy']);
  });

  it('selects from the top of the window only', () => {
    const candidates = Array.from({ length: params.mmr_window + 1 }, (_, i) => ({ titleId: id(i), total: 1 - i / 1000 }));
    const vectors = new Map(candidates.map(({ titleId }, i) => [titleId, i < params.mmr_window ? [1, 0] : [0, 1]]));
    expect(mmr(candidates, vectors, params.mmr_lambda, 10).map((c) => c.titleId)).not.toContain(id(params.mmr_window));
    expect(mmr(candidates, vectors, params.mmr_lambda, candidates.length)).toHaveLength(candidates.length);
  });

  it('treats a title with no vector as similar to nothing', () => {
    const candidates = [
      { titleId: 'first', total: 0.9 },
      { titleId: 'copy', total: 0.89 },
      { titleId: 'unembedded', total: 0.7 },
    ];
    const vectors = new Map([
      ['first', [1, 0]],
      ['copy', [1, 0]],
    ]);
    expect(mmr(candidates, vectors, params.mmr_lambda, 2).map((c) => c.titleId)).toEqual(['first', 'unembedded']);
  });
});

const axis = (i: number) => [0, 1, 2, 3].map((j) => (i === j ? 1 : 0));
const clusters = [0, 1, 2].map((i) => ({ centroid: axis(i) }));

const titles = (count: number, cluster: number, type: 'movie' | 'series' = 'movie', from = 0) =>
  Array.from({ length: count }, (_, i) => ({ titleId: `${type}-${cluster}-${from + i}`, type, vector: axis(cluster) }));

const head = <T>(row: readonly T[]) => row.slice(0, params.cap_top_n);
const inCluster = (row: readonly { vector?: number[] }[], cluster: number) =>
  head(row).filter((title) => title.vector?.[cluster] === 1).length;
const ofType = (row: readonly { type: string }[], type: string) => head(row).filter((t) => t.type === type).length;

describe('applyCaps', () => {
  it('holds one cluster to the cluster cap', () => {
    const row = [...titles(10, 0), ...titles(4, 1), ...titles(4, 2), ...titles(4, 3)];
    const capped = applyCaps(row, [...clusters, { centroid: axis(3) }]);
    for (const cluster of [0, 1, 2, 3]) expect(inCluster(capped, cluster)).toBeLessThanOrEqual(params.cluster_cap);
    expect(capped).toHaveLength(row.length);
    expect(new Set(capped)).toEqual(new Set(row));
    expect(capped.slice(0, 3)).toEqual(row.slice(0, 3));
  });

  it('fills the tenth place in the order given when three clusters cannot fill ten', () => {
    const row = [...titles(10, 0), ...titles(5, 1), ...titles(5, 2)];
    const capped = applyCaps(row, clusters);
    expect(head(capped).map((t) => t.titleId)).toEqual(
      [...row.slice(0, 4), ...row.slice(10, 13), ...row.slice(15, 18)].map((t) => t.titleId),
    );
    expect(capped.slice(params.cap_top_n)).toEqual(row.filter((t) => !head(capped).includes(t)));
  });

  it('keeps the row full when a single cluster holds it', () => {
    const row = titles(20, 0);
    expect(applyCaps(row, clusters)).toEqual(row);
  });

  it('gives a mixed row the floor of series', () => {
    const row = [...titles(5, 0), ...titles(5, 1), ...titles(5, 2), ...titles(4, 1, 'series')];
    const capped = applyCaps(row, clusters);
    expect(ofType(capped, 'series')).toBe(params.type_floor);
    expect(capped).toHaveLength(row.length);
    for (const cluster of [0, 1, 2]) expect(inCluster(capped, cluster)).toBeLessThanOrEqual(4);
  });

  it('gives a mixed row the floor of films', () => {
    const row = [...titles(12, 0, 'series'), ...titles(3, 1)];
    expect(ofType(applyCaps(row, []), 'movie')).toBe(params.type_floor);
  });

  it('lets the scarce type take the places of the cluster it shares', () => {
    const row = [...titles(5, 0), ...titles(5, 1), ...titles(5, 2), ...titles(3, 0, 'series')];
    const capped = applyCaps(row, clusters);
    expect(ofType(capped, 'series')).toBe(params.type_floor);
    expect(inCluster(capped, 0)).toBe(params.cluster_cap + 1);
  });

  it('takes every series when there are fewer than the floor', () => {
    const row = [...titles(12, 0), ...titles(2, 1, 'series')];
    const capped = applyCaps(row, clusters);
    expect(ofType(capped, 'series')).toBe(2);
    expect(head(capped)).toHaveLength(params.cap_top_n);
  });

  it('leaves a single-type row to the cluster cap alone', () => {
    const row = [...titles(4, 0, 'series'), ...titles(4, 1, 'series'), ...titles(4, 2, 'series')];
    // Nine places under the cap, and the tenth goes to the first title left over
    expect(head(applyCaps(row, clusters))).toEqual([0, 1, 2, 3, 4, 5, 6, 8, 9, 10].map((i) => row[i]));
    expect(applyCaps(row, [])).toEqual(row);
  });

  it('lets near-identical clusters of two viewers each take the cap', () => {
    const lean = (side: number, from: number) =>
      titles(8, 0, 'movie', from).map((title) => ({ ...title, vector: [1, side, 0, 0] }));
    const row = [...lean(0.02, 0), ...lean(-0.02, 8), ...titles(8, 1)];
    const twins = [{ centroid: [1, 0.02, 0, 0] }, { centroid: [1, -0.02, 0, 0] }, { centroid: axis(1) }];
    const sharedTaste = head(applyCaps(row, twins)).filter((title) => title.vector[0] === 1);
    expect(sharedTaste.length).toBeGreaterThanOrEqual(2 * params.cluster_cap);
  });
});

describe('the type floor alone', () => {
  it('promotes the best of the scarce type and keeps each type in the order given', () => {
    const row = [...titles(12, 0), ...titles(5, 0, 'series')];
    const floored = applyCaps(row, []);
    expect(head(floored)).toEqual([...row.slice(0, 7), ...row.slice(12, 15)]);
    for (const type of ['movie', 'series']) {
      expect(floored.filter((t) => t.type === type)).toEqual(row.filter((t) => t.type === type));
    }
  });
});

describe('holdsCaps', () => {
  const row = [...titles(10, 0), ...titles(5, 1), ...titles(5, 2)];

  it('accepts a capped row, one that could not meet every cap included', () => {
    expect(holdsCaps(row, clusters)).toBe(false);
    expect(holdsCaps(applyCaps(row, clusters), clusters)).toBe(true);
    expect(holdsCaps(titles(20, 0), clusters)).toBe(true);
  });

  it('refuses a row with a title moved into the top past the cap', () => {
    const capped = applyCaps(row, clusters);
    const drawn = capped[params.cap_top_n]!;
    expect(holdsCaps([drawn, ...capped.filter((title) => title !== drawn)], clusters)).toBe(false);
  });
});
