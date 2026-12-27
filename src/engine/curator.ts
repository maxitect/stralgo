import type { viewers } from '../db/schema/index.js';
import { params } from './params.js';
import { watchableDate } from './score.js';

const DAY_MS = 86_400_000;

/** Whether the title became watchable at home in the last `curator_new_days` days before the day, that one included. */
export function isNew(title: Parameters<typeof watchableDate>[0], day: string): boolean {
  const since = watchableDate(title);
  if (since === null || since > day) return false;
  return (Date.parse(day) - Date.parse(since)) / DAY_MS <= params.curator_new_days;
}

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
