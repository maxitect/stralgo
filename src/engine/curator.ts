import type { viewers } from '../db/schema/index.js';

/** A viewer, or null for the viewers together. */
type Audience = (typeof viewers.$inferSelect)['id'] | null;

function median(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * The picks that stay in the row, in their order: those scoring above the pool median for their audience (SPEC §7.3).
 * An audience with no pool scores keeps none.
 */
export function aboveMedian<P extends { audience: Audience; score: number }>(
  picks: readonly P[],
  poolScores: ReadonlyMap<Audience, readonly number[]>,
): P[] {
  const medians = new Map([...poolScores].map(([audience, scores]) => [audience, median(scores)]));
  return picks.filter(({ audience, score }) => score > (medians.get(audience) ?? Infinity));
}
