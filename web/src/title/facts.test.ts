import { describe, expect, it } from 'vitest';
import { factLines, ratingText } from './facts';

const film = { rating: 8.2, votes: 640_300, runtime: 156, makers: ['Phil Lord'], cast: ['Ryan Gosling', 'Sandra Hüller'] };
const series = { rating: 7, votes: 950, seasons: 3, makers: ['Kim Example'], cast: ['Jo Example'] };

describe('the facts of a card', () => {
  it('says them in two lines', () => {
    expect(factLines(film)).toEqual(['8.2 on IMDb (640.3K) · 2 h 36 min', 'Phil Lord · Ryan Gosling, Sandra Hüller']);
    expect(factLines(series)).toEqual(['7.0 on IMDb (950) · 3 seasons', 'Kim Example · Jo Example']);
  });

  it('says a short length and one season', () => {
    expect(factLines({ ...film, runtime: 45 })[0]).toBe('8.2 on IMDb (640.3K) · 45 min');
    expect(factLines({ ...film, runtime: 120 })[0]).toBe('8.2 on IMDb (640.3K) · 2 h');
    expect(factLines({ ...series, seasons: 1 })[0]).toBe('7.0 on IMDb (950) · 1 season');
  });

  it.each([
    ['film', film],
    ['series', series],
  ])('leaves no empty label where a %s lacks a fact', (_, whole) => {
    for (const fact of Object.keys(whole)) {
      const lines = factLines({ ...whole, [fact]: fact === 'makers' || fact === 'cast' ? [] : undefined });
      for (const line of lines) {
        expect(line).not.toMatch(/undefined|NaN|\(\)|^ ?·|· ?$|· ·/);
      }
    }
    expect(factLines({ makers: [], cast: [] })).toEqual(['', '']);
  });

  it('gives a rating alone for a list, or nothing', () => {
    expect(ratingText(6)).toBe('6.0 on IMDb');
    expect(ratingText(undefined)).toBeUndefined();
  });
});
