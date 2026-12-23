import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import { decay, explore, rotationState, shownDays } from './rotation.js';

type Item = NonNullable<Parameters<typeof shownDays>[1]>;

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
const at = (n: number) => new Date(`${day(n)}T12:00:00Z`);
const days = (from: number, count: number) => Array.from({ length: count }, (_, i) => day(from + i));
const impressions = (shown: string[]) => shown.map((shownOn) => ({ shownOn }));

const item = (over: Partial<Item> = {}): Item => ({
  titleId: 'tt0000001',
  stremioType: 'movie',
  removed: false,
  ctime: at(0),
  mtime: at(2),
  lastWatched: at(2),
  timeWatched: 0,
  timeOffset: 0,
  duration: 0,
  overallTimeWatched: 0,
  timesWatched: 0,
  flaggedWatched: 0,
  videoId: null,
  watched: null,
  ...over,
});

describe('decay', () => {
  it('is 0 for a title never shown', () => {
    expect(decay(0)).toBe(0);
  });

  it('rises with every shown day and stays below decay_max', () => {
    for (let d = 1; d <= 100; d++) {
      expect(decay(d)).toBeGreaterThan(decay(d - 1));
      expect(decay(d)).toBeLessThan(params.decay_max);
    }
  });
});

describe('shownDays', () => {
  const shown = impressions([day(3), day(1), day(2), day(1)]);

  it('gives each day once, in order, whatever the number of rows', () => {
    expect(shownDays(shown, undefined)).toEqual([day(1), day(2), day(3)]);
  });

  it('adds nothing for the day the title was opened', () => {
    expect(shownDays(shown, item({ timeWatched: 60_000 }))).toEqual([day(1), day(3)]);
    expect(shownDays(impressions([day(2)]), item({ timesWatched: 1 }))).toEqual([]);
  });

  it('takes a lastWatched with no play as not opened', () => {
    expect(shownDays(shown, item())).toEqual([day(1), day(2), day(3)]);
  });
});

describe('rotationState', () => {
  const after = params.cooldown_after_days;
  const cooldown = params.cooldown_days;
  const half = Math.floor(after / 2);
  const first = days(0, after);
  const end = after + cooldown;

  it('starts at 0', () => {
    expect(rotationState([], at(0))).toEqual({ d: 0 });
  });

  it('counts the days before the date only', () => {
    expect(rotationState(days(0, 3), at(2))).toEqual({ d: 2 });
  });

  it('starts the cooldown the day after the last day that fills it', () => {
    expect(rotationState(first, at(after - 1))).toEqual({ d: after - 1 });
    expect(rotationState(first, at(after))).toEqual({ d: after, coolingUntil: day(end) });
  });

  it(`lasts ${cooldown} days, then restarts d at half`, () => {
    expect(rotationState(first, at(end - 1))).toEqual({ d: after, coolingUntil: day(end) });
    expect(rotationState(first, at(end))).toEqual({ d: half });
  });

  it('ignores impressions of a title while it cools', () => {
    expect(rotationState([...first, day(after), day(end - 1)], at(end))).toEqual({ d: half });
  });

  it('cools again once d fills up again', () => {
    const again = [...first, ...days(end, after - half)];
    const last = end + after - half - 1;
    expect(rotationState(again, at(last + 1))).toEqual({ d: after, coolingUntil: day(last + cooldown + 1) });
    expect(rotationState(again, at(last + cooldown + 1))).toEqual({ d: half });
  });

  it('gives the same state whatever the order of the days', () => {
    expect(rotationState(first.toReversed(), at(end))).toEqual({ d: half });
  });
});

describe('explore', () => {
  const ranking = Array.from({ length: 400 }, (_, index) => ({ titleId: `tt${index + 1}`, rank: index + 1 }));
  const row = ranking.slice(0, params.row_size);
  const drawn = (items: typeof ranking) => items.slice(0, params.explore_top_n).filter((i) => i.rank >= 50);

  it('fills the slots from the band and keeps the row at its size', () => {
    const explored = explore(row, ranking, at(0), 'for-us-movie');
    expect(explored).toHaveLength(params.row_size);
    expect(new Set(explored.map((item) => item.titleId)).size).toBe(params.row_size);
    expect(drawn(explored)).toHaveLength(params.explore_slots);
    expect(drawn(explored).every((item) => item.rank <= params.explore_rank_max)).toBe(true);
  });

  it('is seeded by the date and the row id', () => {
    const of = (date: number, rowId: string) => explore(row, ranking, at(date), rowId);
    expect(of(0, 'for-us-movie')).toEqual(of(0, 'for-us-movie'));
    expect(of(0, 'for-us-movie')).not.toEqual(of(1, 'for-us-movie'));
    expect(of(0, 'for-us-movie')).not.toEqual(of(0, 'for-us-series'));
  });

  it('replaces a draw that does not fit with the next', () => {
    const even = (result: readonly { rank: number }[]) => drawn([...result] as typeof ranking).every((i) => i.rank % 2 === 0);
    const found = drawn(explore(row, ranking, at(0), 'for-us-movie', even));
    expect(found).toHaveLength(params.explore_slots);
    expect(found.every((item) => item.rank % 2 === 0)).toBe(true);
    expect(explore(row, ranking, at(0), 'for-us-movie', () => false)).toEqual(row);
  });

  it('asks about the row with the draw in its final place, so that a cap on the top holds', () => {
    const capped = (result: readonly { rank: number }[]) => result.slice(0, 10).every((item) => item.rank < 50);
    for (let date = 0; date < 30; date++) {
      const explored = explore(row, ranking, at(date), 'for-us-movie', capped);
      expect(capped(explored)).toBe(true);
    }
    const seen: string[] = [];
    const explored = explore(row, ranking, at(0), 'for-us-movie', (result) => {
      seen.push(result.map((item) => item.titleId).join());
      return true;
    });
    expect(seen.at(-1)).toBe(explored.map((item) => item.titleId).join());
  });

  it('leaves a row whose ranking stops short of the band', () => {
    const short = ranking.slice(0, params.explore_rank_min - 1);
    expect(explore(short.slice(0, params.row_size), short, at(0), 'for-us-movie')).toEqual(row);
  });
});
