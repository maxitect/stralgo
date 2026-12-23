import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import { freshness, intent, quality, watchableDate, weightedRating } from './score.js';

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

describe('quality', () => {
  it.each(types)('lies in [0, 1] and never falls as the rating of a %s rises', (type) => {
    const numbers = random(2);
    const next = () => numbers.next().value;
    for (let i = 0; i < 1000; i++) {
      const [C, voteCount] = [1 + 9 * next(), Math.floor(10 ** (7 * next()))];
      let previous = 0;
      for (let averageRating = 1; averageRating <= 10; averageRating += 0.1) {
        const value = quality({ averageRating, voteCount }, C, type);
        expect(value).toBeGreaterThanOrEqual(previous);
        expect(value).toBeLessThanOrEqual(1);
        previous = value;
      }
    }
  });

  it('runs from 0 at a weighted rating of 5 to 1 at 9', () => {
    expect(quality({ averageRating: 7, voteCount: 1e9 }, 7, 'movie')).toBeCloseTo(0.5);
    expect(quality({ averageRating: 10, voteCount: 1e9 }, 7, 'movie')).toBe(1);
    expect(quality({ averageRating: 2, voteCount: 1e9 }, 7, 'movie')).toBe(0);
    expect(quality(undefined, 7, 'movie')).toBe(0);
  });
});

const today = new Date('2026-06-15T23:00:00Z');
const daysAgo = (days: number) => new Date(today.getTime() - days * 86_400_000).toISOString().slice(0, 10);
const show = (releaseDate: string | null) => ({ type: 'series' as const, releaseDate, homeReleaseDate: null });

describe('watchableDate', () => {
  it('is the earlier of a film home release and the end of its window', () => {
    const film = (homeReleaseDate: string | null) =>
      watchableDate({ type: 'movie', releaseDate: '2020-01-01', homeReleaseDate });
    expect(film(null)).toBe('2020-05-01');
    expect(film('2020-03-01')).toBe('2020-03-01');
    expect(film('2024-01-01')).toBe('2020-05-01');
  });

  it('is the first air date of a series', () => {
    expect(watchableDate(show('2020-01-01'))).toBe('2020-01-01');
    expect(watchableDate(show(null))).toBeNull();
  });
});

describe('freshness', () => {
  const at = (age: number) => freshness(show(daysAgo(age)), today);

  it('is 1 inside the full days and 0 from the zero age', () => {
    for (let age = 0; age <= params.fresh_full_days; age++) expect(at(age)).toBe(1);
    for (let age = params.fresh_zero_days; age < params.fresh_zero_days + 500; age++) expect(at(age)).toBe(0);
    expect(at((params.fresh_full_days + params.fresh_zero_days) / 2 - 0.5)).toBeCloseTo(0.5, 2);
  });

  it('never rises with age', () => {
    for (let age = -30; age < 2000; age++) expect(at(age + 1)).toBeLessThanOrEqual(at(age));
  });

  it('counts a film from its home release, and an undated title not at all', () => {
    const film = { type: 'movie' as const, releaseDate: daysAgo(100), homeReleaseDate: daysAgo(10) };
    expect(freshness(film, today)).toBe(1);
    expect(freshness(show(null), today)).toBe(0);
  });
});

describe('intent', () => {
  it('is 1 for a watchlist title and 0 otherwise', () => {
    const library = new Map([
      ['tt0000001', 'watchlist' as const],
      ['tt0000002', 'watched' as const],
    ]);
    expect(['tt0000001', 'tt0000002', 'tt0000003'].map((id) => intent(id, library))).toEqual([1, 0, 0]);
  });
});
