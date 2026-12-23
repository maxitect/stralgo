import { describe, expect, it } from 'vitest';
import { applyCaps, mmr, placeDraw, typeClusters } from './diversity.js';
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

  it('gives a title with no vector no gain over the most alike of those left', () => {
    const candidates = [
      { titleId: 'first', total: 0.9 },
      { titleId: 'copy', total: 0.89 },
      { titleId: 'unembedded', total: 0.8 },
      { titleId: 'other', total: 0.7 },
    ];
    const vectors = new Map([
      ['first', [1, 0]],
      ['copy', [1, 0]],
      ['other', [0, 1]],
    ]);
    const picked = mmr(candidates, vectors, params.mmr_lambda, 4).map((c) => c.titleId);
    expect(picked).toEqual(['first', 'other', 'copy', 'unembedded']);
  });
});

const axis = (i: number): number[] => [0, 1, 2, 3].map((j) => (i === j ? 1 : 0));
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

  it('lets scarce films take the places of the cluster they share', () => {
    const row = [...titles(5, 0, 'series'), ...titles(5, 1, 'series'), ...titles(5, 2, 'series'), ...titles(3, 0)];
    const capped = applyCaps(row, clusters);
    expect(ofType(capped, 'movie')).toBe(params.type_floor);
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

describe('placeDraw', () => {
  const place = (row: ReturnType<typeof titles>, draw: ReturnType<typeof titles>[number], at: number, keep?: Set<string>) =>
    placeDraw(
      row,
      draw,
      at,
      new Map([...row, draw].map((title) => [title.titleId, title.vector])),
      clusters,
      (title) => title.type,
      keep,
    );
  // Capped: four of cluster 0 (one past the cap), three of 1 and three of 2, then the rest
  const row = applyCaps([...titles(10, 0), ...titles(5, 1), ...titles(5, 2)], clusters);
  const counts = (placed: ReturnType<typeof titles>) => [0, 1, 2].map((n) => inCluster(placed, n));

  it('takes the place of the last title of its own cluster when that is at the cap', () => {
    const draw = titles(1, 1, 'movie', 99)[0]!;
    const own = head(row).findLast((title) => title.vector[1] === 1)!;
    const placed = place(row, draw, 0);
    expect(placed[row.indexOf(own)]).toBe(draw);
    expect(placed[params.cap_top_n]).toBe(own);
    expect(counts(placed)).toEqual(counts(row));
    expect(placed).toHaveLength(row.length + 1);
  });

  it('takes the place of the last title of the fullest cluster when its own is under the cap', () => {
    const under = applyCaps([...titles(5, 0), ...titles(3, 1), ...titles(2, 2), ...titles(5, 0, 'movie', 5)], clusters);
    const draw = titles(1, 2, 'movie', 99)[0]!;
    const fullest = head(under).findLast((title) => title.vector[0] === 1)!;
    const placed = place(under, draw, 3);
    expect(placed[under.indexOf(fullest)]).toBe(draw);
    expect(placed[params.cap_top_n]).toBe(fullest);
    expect(counts(placed)).toEqual([counts(under)[0]! - 1, 3, 3]);
  });

  it('inserts below the top without a check', () => {
    const draw = titles(1, 0, 'movie', 99)[0]!;
    const placed = place(row, draw, params.cap_top_n + 2);
    expect(placed).toEqual(row.toSpliced(params.cap_top_n + 2, 0, draw));
  });

  it('takes the last title of the fullest cluster for a draw with no cluster, and replaces no kept title', () => {
    const draw = { ...titles(1, 3, 'movie', 99)[0]!, vector: undefined as unknown as number[] };
    const last = head(row).findLast((title) => title.vector[0] === 1)!;
    expect(place(row, draw, 0)[params.cap_top_n]).toBe(last);
    expect(place(row, draw, 0, new Set([last.titleId]))[params.cap_top_n]).not.toBe(last);
  });

  it('puts a draw just below the top when its cluster is at the cap with no title to spare', () => {
    const mixed = applyCaps([...titles(3, 1, 'series'), ...titles(4, 0), ...titles(3, 2), ...titles(3, 0, 'movie', 4)], clusters);
    const draw = titles(1, 1, 'movie', 99)[0]!;
    expect(place(mixed, draw, 0)).toEqual(mixed.toSpliced(params.cap_top_n, 0, draw));
  });

  it('keeps the type floor of a mixed row', () => {
    const mixed = applyCaps([...titles(12, 0), ...titles(3, 1, 'series'), ...titles(5, 2)], clusters);
    const film = titles(1, 2, 'movie', 99)[0]!;
    const series = titles(1, 0, 'series', 99)[0]!;
    for (const draw of [film, series]) {
      const placed = place(mixed, draw, 0);
      expect(head(placed)).toContain(draw);
      expect(ofType(placed, 'series')).toBeGreaterThanOrEqual(params.type_floor);
      expect(ofType(placed, 'movie')).toBeGreaterThanOrEqual(params.type_floor);
    }
  });
});

describe('typeClusters', () => {
  it('clusters each type by itself, passing over a title with no vector', () => {
    const exemplars = ['f1', 'f2', 's1', 'unembedded'].map((titleId) => ({ titleId }));
    const found = typeClusters(
      exemplars,
      (titleId) => (titleId.startsWith('s') ? 'series' : 'movie'),
      new Map([
        ['f1', Float32Array.of(1, 0)],
        ['f2', Float32Array.of(1, 0)],
        ['s1', Float32Array.of(0, 1)],
      ]),
    );
    expect(found.movie.map((cluster) => cluster.titleIds)).toEqual([['f1', 'f2']]);
    expect(found.series.map((cluster) => cluster.titleIds)).toEqual([['s1']]);
  });
});
