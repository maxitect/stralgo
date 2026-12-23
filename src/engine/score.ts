import type { titles } from '../db/schema/index.js';
import { params } from './params.js';

/**
 * A rating `R` of `n` votes, pulled towards the pool mean `C` the fewer votes it has.
 */
export function weightedRating(R: number, n: number, C: number, type: (typeof titles.$inferSelect)['type']): number {
  const m = type === 'movie' ? params.quality_m_film : params.quality_m_series;
  // SPEC §6.3
  return (n / (n + m)) * R + (m / (n + m)) * C;
}
