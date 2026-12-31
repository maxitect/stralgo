import { describe, expect, it } from 'vitest';
import { factLines, ratingText } from './facts';

const named = (...names: string[]) => names.map((name) => ({ name }));
const film = { rating: 8.2, votes: 640_300, runtime: 156, makers: named('Phil Lord'), cast: named('Ryan Gosling', 'Sandra Hüller') };
const series = { rating: 7, votes: 950, seasons: 3, makers: named('Kim Example'), cast: named('Jo Example') };

/** The two lines as they read. */
const lines = (facts: Parameters<typeof factLines>[0]) => {
  const [first, groups] = factLines(facts);
  return [first, groups.map((people) => people.map(({ name }) => name).join(', ')).join(' · ')];
};

describe('the facts of a card', () => {
  it('says them in two lines', () => {
    expect(lines(film)).toEqual(['8.2 on IMDb (640K) · 2 h 36 min', 'Phil Lord · Ryan Gosling, Sandra Hüller']);
    expect(lines(series)).toEqual(['7.0 on IMDb (950) · 3 seasons', 'Kim Example · Jo Example']);
  });

  it('says a short length and one season', () => {
    expect(lines({ ...film, runtime: 45 })[0]).toBe('8.2 on IMDb (640K) · 45 min');
    expect(lines({ ...film, runtime: 120 })[0]).toBe('8.2 on IMDb (640K) · 2 h');
    expect(lines({ ...series, seasons: 1 })[0]).toBe('7.0 on IMDb (950) · 1 season');
  });

  it.each([
    ['film', film],
    ['series', series],
  ])('leaves no empty label where a %s lacks a fact', (_, whole) => {
    for (const fact of Object.keys(whole)) {
      const said = lines({ ...whole, [fact]: fact === 'makers' || fact === 'cast' ? [] : undefined });
      for (const line of said) {
        expect(line).not.toMatch(/undefined|NaN|\(\)|^ ?·|· ?$|· ·/);
      }
    }
    expect(lines({ makers: [], cast: [] })).toEqual(['', '']);
  });

  it('gives a rating alone for a list, or nothing', () => {
    expect(ratingText(6)).toBe('6.0 on IMDb');
    expect(ratingText(undefined)).toBeUndefined();
  });
});
