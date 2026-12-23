import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import { weightedRating } from './score.js';

const types = ['movie', 'series'] as const;

/** A repeatable stream of numbers in [0, 1). */
function* random(seed: number): Generator<number, never> {
  for (let state = seed; ; ) {
    state = (state * 48_271) % 2_147_483_647;
    yield state / 2_147_483_647;
  }
}

describe('weightedRating', () => {
  it.each(types)('is the pool mean for a %s with no votes', (type) => {
    expect(weightedRating(9.4, 0, 6.3, type)).toBe(6.3);
  });

  it.each(types)('is the own rating of a %s with very many votes', (type) => {
    expect(weightedRating(9.4, 1e9, 6.3, type)).toBeCloseTo(9.4, 2);
    expect(weightedRating(2.1, 1e9, 6.3, type)).toBeCloseTo(2.1, 2);
  });

  it.each(types)('lies between the rating and the pool mean for a %s', (type) => {
    const numbers = random(1);
    const next = () => numbers.next().value;
    for (let i = 0; i < 10_000; i++) {
      const [R, C, n] = [1 + 9 * next(), 1 + 9 * next(), Math.floor(10 ** (7 * next()))];
      const wr = weightedRating(R, n, C, type);
      expect(wr).toBeGreaterThanOrEqual(Math.min(R, C) - 1e-9);
      expect(wr).toBeLessThanOrEqual(Math.max(R, C) + 1e-9);
    }
  });

  it('weighs films and series with their own m', () => {
    // At m votes the result is halfway
    expect(weightedRating(8, params.quality_m_film, 6, 'movie')).toBeCloseTo(7);
    expect(weightedRating(8, params.quality_m_series, 6, 'series')).toBeCloseTo(7);
    expect(weightedRating(8, 2000, 6, 'movie')).toBeCloseTo(6 + 4 / 7);
    expect(weightedRating(8, 2000, 6, 'series')).toBeCloseTo(7);
  });
});
