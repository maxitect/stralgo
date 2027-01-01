import { describe, expect, it } from 'vitest';
import { params } from '../engine/params.js';
import { dueForRefresh } from './tmdb-refresh.js';

const DAY_MS = 86_400_000;
const START = Date.UTC(2027, 0, 1);
const at = (day: number) => new Date(START + day * DAY_MS);
const { tmdb_refresh_days: PERIOD, tmdb_recent_refresh_days: RECENT, tmdb_max_age_days: LIMIT } = params;

/** Daily runs over `sizes` things in rounds of `periods` days, all read `age` days before the first. `off`: no run. */
function simulate({ groups, days, age = 0, off = () => false }: {
  groups: { size: number; period: number }[];
  days: number;
  age?: number;
  off?: (day: number) => boolean;
}) {
  const held = groups.map(({ size, period }) => ({ period, read: Array.from({ length: size }, () => ({ readAt: at(-age) })) }));
  const asked: number[] = [];
  let oldest = 0;
  for (let day = 0; day < days; day++) {
    for (const { read } of held) for (const { readAt } of read) oldest = Math.max(oldest, day - (readAt.getTime() - START) / DAY_MS);
    asked.push(0);
    if (off(day)) continue;
    for (const { read, period } of held) {
      const due = dueForRefresh(read, period, at(day));
      asked[day]! += due.length;
      for (const one of due) one.readAt = at(day);
    }
  }
  const settled = asked.slice(150);
  return { asked, oldest, most: Math.max(...settled), average: settled.reduce((sum, count) => sum + count, 0) / settled.length };
}

// A tenth of the catalogue the feature was built for, and of its people
const catalogue = [{ size: 2457, period: PERIOD }, { size: 344, period: RECENT }];
const everybody = [{ size: 7845, period: PERIOD }];

describe('a year of daily runs, from a catalogue read on one day', () => {
  it.each([['titles', catalogue], ['people', everybody]])('keeps the %s under the limit at an even pace', (_, groups) => {
    const { asked, oldest, most, average } = simulate({ groups, days: 365 });
    expect(oldest).toBeLessThan(LIMIT);
    expect(most).toBeLessThanOrEqual(3 * average);
    // Nor do the first weeks fall on one day
    expect(Math.max(...asked.slice(0, 150))).toBeLessThanOrEqual(3 * average);
    expect(asked[0]).toBeGreaterThan(0);
  });

  it.each([5, 60, 200, 300])('makes up for a week without runs from day %i in time', (from) => {
    for (const groups of [catalogue, everybody]) {
      const { oldest, most, average } = simulate({ groups, days: 365, off: (day) => day >= from && day < from + 7 });
      expect(oldest).toBeLessThan(LIMIT);
      expect(most).toBeLessThanOrEqual(3 * average);
    }
  });

  it('gets through all of it before the limit when it is due at the start', () => {
    expect(simulate({ groups: everybody, days: 365, age: PERIOD }).oldest).toBeLessThan(LIMIT);
  });

  it('asks no fewer after a missed day', () => {
    const [one] = everybody;
    const held = (age: number) => Array.from({ length: one!.size }, () => ({ readAt: at(-age) }));
    expect(dueForRefresh(held(11), PERIOD, at(0)).length).toBeGreaterThanOrEqual(dueForRefresh(held(10), PERIOD, at(0)).length);
  });
});

describe('the share of a day', () => {
  const read = (...ages: number[]) => ages.map((age) => ({ age, readAt: at(-age) }));
  const ages = (found: { age: number }[]) => found.map(({ age }) => age);

  it('takes the oldest first, and nothing of a few before its day', () => {
    expect(ages(dueForRefresh(read(3, PERIOD + 1, 50, PERIOD + 5), PERIOD, at(0)))).toEqual([PERIOD + 5, PERIOD + 1]);
    expect(dueForRefresh(read(3, 50, PERIOD - 1), PERIOD, at(0))).toEqual([]);
    expect(dueForRefresh([], PERIOD, at(0))).toEqual([]);
  });

  it('takes at once what is at the limit, however much', () => {
    const late = read(...Array.from({ length: 1000 }, () => LIMIT));
    expect(dueForRefresh(late, PERIOD, at(0))).toHaveLength(1000);
  });
});
