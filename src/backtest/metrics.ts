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
