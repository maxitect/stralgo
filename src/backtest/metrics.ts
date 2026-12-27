import { unit } from '../engine/clusters.js';

/** The ranks of the hidden titles: 1 is first, and an unranked title has none. */
type Ranks = readonly (number | undefined)[];

export function recallAtK(ranks: Ranks, k: number) {
  const hits = ranks.filter((rank) => rank !== undefined && rank <= k).length;
  return { hits, total: ranks.length, recall: hits / ranks.length };
}

/** The middle rank, an unranked title counting as one past the pool. */
export function medianRank(ranks: Ranks, poolSize: number): number {
  const sorted = ranks.map((rank) => rank ?? poolSize + 1).sort((a, b) => a - b);
  const middle = (sorted.length - 1) / 2;
  return (sorted[Math.floor(middle)]! + sorted[Math.ceil(middle)]!) / 2;
}

/** The mean of log2 of the ranks, an unranked title counting as one past the pool: a place gained near the top counts most. */
export function meanLog2Rank(ranks: Ranks, poolSize: number): number {
  return ranks.reduce<number>((sum, rank) => sum + Math.log2(rank ?? poolSize + 1), 0) / ranks.length;
}

/** The mean cosine similarity of every pair, or nothing for fewer than two vectors. */
export function meanSimilarity(vectors: readonly ArrayLike<number>[]): number | undefined {
  const units = vectors.map((vector) => unit(Array.from(vector)));
  const pairs = units.flatMap((a, i) => units.slice(i + 1).map((b) => a.reduce((sum, value, j) => sum + value * b[j]!, 0)));
  return pairs.length ? pairs.reduce((sum, value) => sum + value, 0) / pairs.length : undefined;
}
