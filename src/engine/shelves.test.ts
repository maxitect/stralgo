import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import { decay, rotationState, shownDays } from './rotation.js';
import type { Candidate } from './eligibility.js';
import { assembleRows, type RowsInput, type RowViewer } from './rows.js';
import { favouriteShelves, type Shelf } from './shelves.js';

const today = new Date('2026-06-15T00:00:00Z');
const id = (n: number) => `tt${String(n).padStart(7, '0')}`;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

const candidate = (n: number): Candidate => ({
  imdbId: id(n),
  type: n % 4 ? 'movie' : 'series',
  releaseDate: '2015-01-01',
  homeReleaseDate: null,
  rating: { averageRating: 8, voteCount: 50_000 },
});
// The lower the number, the closer to the viewer's taste; `turn` sets two viewers apart
const viewer = (n: number, slug: string, turn = 0): RowViewer => ({
  id: n,
  slug,
  taste: new Map(range(1, 200).map((t) => [id(t), { taste: 1 - ((t + turn) % 201) / 201, exemplars: [] }])),
  clusters: { movie: [], series: [], mixed: [] },
  people: new Map(),
});
const input = (household: RowViewer[], over: Partial<RowsInput> = {}): RowsInput => ({
  viewers: household,
  candidates: range(1, 200).map(candidate),
  titles: [],
  vectors: new Map(),
  library: new Map(),
  dismissals: [],
  seenElsewhere: [],
  never: new Map(),
  opinions: [],
  picks: [],
  recentPicks: [],
  poolMeans: { movie: 6.3, series: 7 },
  impressions: [],
  ...over,
});
const shelf = (viewerIds: number[], numbers: number[], rowId = 'fav-comedy'): Shelf => ({
  rowId,
  viewerIds,
  titleIds: new Set(numbers.map(id)),
});

const households = { one: [viewer(1, 'alex')], two: [viewer(1, 'alex'), viewer(2, 'sam', 40)] };

describe('a favourite’s row', () => {
  it.each(Object.values(households))('moves no main row, title by title (%#)', (...household) => {
    const given = input(household);
    const shelves = [...range(1, 40).map((n) => shelf([1], range(1, 200), `fav-person-${n}`)), shelf([1], range(1, 9))];
    const without = assembleRows(given, today);
    const rows = assembleRows({ ...given, shelves }, today);
    expect(rows.slice(0, without.length)).toEqual(without);
    expect(rows).toHaveLength(without.length + shelves.length);
  });

  it('holds what belongs and can be recommended, in score order, those at the front of the main rows last', () => {
    const given = input(households.one, {
      opinions: [{ titleId: id(150), viewerId: 1, opinion: 'liked' }],
      never: new Map([[1, new Set([id(151)])]]),
    });
    const rows = assembleRows({ ...given, shelves: [shelf([1], [1, 2, 149, 150, 151, 152, 999])] }, today);
    const { items } = rows.at(-1)!;
    expect(rows.find((row) => row.rowId === 'for-alex-movie')!.items.slice(0, params.impression_depth).map((i) => i.titleId)).toContain(id(1));
    expect(items.map((item) => item.titleId)).toEqual([149, 152, 1, 2].map(id));
    expect(items.every((item) => item.breakdown.decay === 0)).toBe(true);
  });

  it('of both viewers holds what both can be recommended, and of one what that viewer can', () => {
    const given = input(households.two, {
      opinions: [{ titleId: id(150), viewerId: 2, opinion: 'liked' }],
      never: new Map([[2, new Set([id(151)])]]),
    });
    const rows = assembleRows(
      { ...given, shelves: [shelf([1, 2], [149, 150, 151], 'fav-drama'), shelf([1], [149, 150, 151])] },
      today,
    );
    expect(rows.at(-2)!.items.map((item) => item.titleId)).toEqual([id(149)]);
    expect(rows.at(-1)!.items.map((item) => item.titleId).toSorted()).toEqual([149, 150, 151].map(id));
  });

  it('keeps a title that is resting from the other rows, and takes nothing for having been shown', () => {
    const impressions = range(1, params.cooldown_after_days).map((day) => ({
      titleId: id(150),
      rowId: 'fav-comedy',
      shownOn: `2026-06-${String(day).padStart(2, '0')}`,
    }));
    const rows = assembleRows({ ...input(households.one, { impressions }), shelves: [shelf([1], [149, 150])] }, today);
    expect(rows.at(-1)!.items.map((item) => item.titleId)).toEqual([id(149), id(150)]);
  });

  it.each(Object.values(households))('moves no main row by what it showed for weeks (%#)', (...household) => {
    const shown = range(1, params.cooldown_after_days + 3).flatMap((day) =>
      range(1, 60).map((n) => ({ titleId: id(n), rowId: 'fav-comedy', shownOn: `2026-06-${String(day).padStart(2, '0')}` })),
    );
    expect(assembleRows(input(household, { impressions: shown }), today)).toEqual(assembleRows(input(household), today));
  });

  it('stands behind the others and is not gone where the household put it on the TV itself', () => {
    const picked = new Set([id(149)]);
    const rows = assembleRows({ ...input(households.one), picked, shelves: [shelf([1], [149, 150, 152])] }, today);
    const items = rows.at(-1)!.items.map((item) => item.titleId);
    expect(items).toHaveLength(3);
    expect(items.at(-1)).toBe(id(149));
  });

  it('counts a title served in several rows on one day once for its rest', () => {
    const served = ['for-us-movie', 'fav-comedy', 'fav-drama', 'fav-person-1', 'fav-studio-2'].map((rowId) => ({
      titleId: id(1),
      rowId,
      shownOn: '2026-06-14',
    }));
    expect(shownDays(served)).toEqual(['2026-06-14']);
    expect(rotationState(shownDays(served), today)).toEqual({ d: 1, coolingUntil: undefined });
    const rows = assembleRows(input(households.one, { impressions: served }), today);
    const item = rows.flatMap((row) => row.items).find((one) => one.titleId === id(1))!;
    expect(item.breakdown.decay).toBeCloseTo(-decay(1), 12);
  });
});

describe('what the household put on the TV itself', () => {
  it.each(Object.values(households))('takes no place in another row, which is as long and scored as before (%#)', (...household) => {
    const given = input(household);
    const before = assembleRows(given, today);
    const picked = new Set(before.flatMap((row) => row.items.slice(0, 3).map((item) => item.titleId)));
    const after = assembleRows({ ...given, picked }, today);
    expect(picked.size).toBeGreaterThan(0);
    expect(after.map(({ rowId }) => rowId)).toEqual(before.map(({ rowId }) => rowId));
    expect(after.flatMap((row) => row.items.filter((item) => picked.has(item.titleId)))).toEqual([]);
    const films = (rows: typeof before) => rows.find((row) => /^for-(us|alex)-movie$/.test(row.rowId))!.items.length;
    expect(films(after)).toBe(params.row_size);
    expect(films(before)).toBe(params.row_size);
    const totals = new Map(before.flatMap((row) => row.items.map((item) => [`${row.rowId} ${item.titleId}`, item.total])));
    for (const row of after) {
      for (const item of row.items) {
        const total = totals.get(`${row.rowId} ${item.titleId}`);
        if (total !== undefined) expect(item.total).toBe(total);
      }
    }
  });
});

describe('the matter of the favourites’ rows', () => {
  const credit = (titleId: string, personId: number, billingOrder: number | null = 0) => ({
    titleId,
    personId,
    role: 'cast' as const,
    billingOrder,
  });

  it('is one row for a favourite, whoever has it, a person’s without guest parts', () => {
    const found = favouriteShelves(
      [
        { viewerId: 1, personId: 7 },
        { viewerId: 2, personId: 7 },
      ],
      [{ viewerId: 2, concept: 'studio-3' }],
      [credit(id(1), 7), credit(id(2), 7, params.guest_billing_order), credit(id(3), 8)],
      new Map([['studio-3', new Set([id(4)])]]),
    );
    expect(found).toEqual([
      { rowId: 'fav-studio-3', viewerIds: [2], titleIds: new Set([id(4)]) },
      { rowId: 'fav-person-7', viewerIds: [1, 2], titleIds: new Set([id(1)]) },
    ]);
  });
});
