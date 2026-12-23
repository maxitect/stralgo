import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import { rotationState } from './rotation.js';
import { assembleRows, type Row, type RowsInput } from './rows.js';

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
const at = (n: number) => new Date(`${day(n)}T12:00:00Z`);
const id = (n: number) => `tt${String(n).padStart(7, '0')}`;

const POOL = 500;
// Taste falls with the id, so a title's rank is its number. The first few stay in the top until they cool
const FAVOURITES = 5;
const taste = new Map(
  Array.from({ length: POOL }, (_, i) => [
    id(i + 1),
    { taste: i < FAVOURITES ? 1 : 0.4 * (1 - i / POOL), exemplars: [] },
  ]),
);

const input = (slugs: string[], impressions: RowsInput['impressions'] = []): RowsInput => ({
  viewers: slugs.map((slug, index) => ({ id: index + 1, slug, taste, clusters: [] })),
  titles: [],
  vectors: new Map(),
  candidates: Array.from({ length: POOL }, (_, i) => ({
    imdbId: id(i + 1),
    type: 'movie' as const,
    releaseDate: '2015-01-01',
    homeReleaseDate: null,
    rating: { averageRating: 8, voteCount: 50_000 },
  })),
  library: new Map(),
  dismissals: [],
  seenElsewhere: [],
  opinions: [],
  curatorPicks: new Set(),
  poolMeans: { movie: 6.3 },
  impressions,
});

const top = ({ items }: Row) => items.slice(0, params.explore_top_n);

/** One row set a day, each row's top logged as the catalog route logs it. */
function simulate(slugs: string[], length: number) {
  const impressions: { titleId: string; shownOn: string }[] = [];
  return Array.from({ length }, (_, n) => {
    const rows = assembleRows(input(slugs, [...impressions]), at(n));
    for (const row of rows) for (const { titleId } of top(row)) impressions.push({ titleId, shownOn: day(n) });
    return {
      titles: new Set(rows.flatMap((row) => row.items.map((item) => item.titleId))),
      shown: new Set(rows.flatMap((row) => top(row).map((item) => item.titleId))),
      impressions: [...impressions],
    };
  });
}

describe.each([[['alex']], [['alex', 'sam']]])('the rotation of the rows of %j (SPEC §9.4 check 3)', (slugs) => {
  const length = params.cooldown_after_days + params.cooldown_days + 40;
  const days = simulate(slugs, length);
  /** Each title's tenth shown day, for those that have one early enough to see it return. */
  const tenth = [...taste.keys()].flatMap((titleId) => {
    const shownOn = days.flatMap(({ shown }, n) => (shown.has(titleId) ? [n] : []));
    const last = shownOn[params.cooldown_after_days - 1];
    return last !== undefined && last + params.cooldown_days + 1 < length ? [{ titleId, last }] : [];
  });

  it('removes a title from every row for the cooldown after its tenth shown day, and no longer', () => {
    expect(tenth.map(({ titleId }) => titleId)).toEqual(expect.arrayContaining([id(1), id(FAVOURITES)]));
    for (const { titleId, last } of tenth) {
      const back = last + params.cooldown_days + 1;
      expect(days.slice(last + 1, back).filter(({ titles }) => titles.has(titleId))).toEqual([]);
      const shown = [...new Set(days[back - 1]!.impressions.filter((i) => i.titleId === titleId).map((i) => i.shownOn))];
      expect(rotationState(shown, at(back))).toEqual({ d: 5 });
    }
    // A favourite is back on the first day it may be
    expect(days[tenth[0]!.last + params.cooldown_days + 1]!.titles.has(tenth[0]!.titleId)).toBe(true);
  });
});

describe('the rows of a date (SPEC §6.6)', () => {
  const [first] = assembleRows(input(['alex']), at(0));
  const rank = (titleId: string) => Number(titleId.slice(2));
  const explored = (n: number) =>
    top(assembleRows(input(['alex']), at(n))[0]!)
      .map((item) => rank(item.titleId))
      .filter((value) => value >= params.explore_rank_min);

  it('are the same however often they are assembled', () => {
    expect(assembleRows(input(['alex']), at(0))[0]).toEqual(first);
  });

  it('take exactly the slots of each top from the band', () => {
    for (let n = 0; n < 30; n++) {
      const found = explored(n);
      expect(found).toHaveLength(params.explore_slots);
      expect(Math.max(...found)).toBeLessThanOrEqual(params.explore_rank_max);
    }
  });

  it('do not explore the same titles every day', () => {
    const seen = new Set(Array.from({ length: 30 }, (_, n) => explored(n)).flat());
    expect(seen.size).toBeGreaterThan(params.explore_slots);
  });
});
