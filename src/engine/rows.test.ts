import { describe, expect, it } from 'vitest';
import { type Candidate, eligible } from './eligibility.js';
import { params } from './params.js';
import { assembleRows, type CuratorPick, curatorSets, reason, type Row, type RowItem, type RowsInput, type RowViewer } from './rows.js';

const today = new Date('2026-06-15T12:00:00Z');
const id = (n: number) => `tt${String(n).padStart(7, '0')}`;

/** A repeatable stream of numbers in [0, 1). */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

const title = (n: number, over: Partial<Candidate> = {}): Candidate => ({
  imdbId: id(n),
  type: 'movie',
  releaseDate: '2015-01-01',
  homeReleaseDate: null,
  rating: { averageRating: 8, voteCount: 50_000 },
  ...over,
});

const viewer = (n: number, slug: string, tastes: Record<string, number> = {}): RowViewer => ({
  id: n,
  slug,
  taste: new Map(Object.entries(tastes).map(([titleId, taste]) => [titleId, { taste, exemplars: [] }])),
  clusters: { movie: [], series: [], mixed: [] },
  people: new Map(),
});

const input = (over: Partial<RowsInput>): RowsInput => ({
  viewers: [viewer(1, 'alex'), viewer(2, 'sam')],
  candidates: [],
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

const ids = (rows: Row[], rowId: string) => rows.find((row) => row.rowId === rowId)!.items.map((item) => item.titleId);

const PAIR = ['movie', 'series'];
const rowIds = (...keys: string[]) => {
  const pairs = keys.map((key) => PAIR.map((type) => `for-${key}-${type}`));
  const together = keys[0] === 'us' ? pairs.shift()! : [];
  return [...together, 'picks', ...pairs.flat()];
};

/** A pool with more of each type than the rows hold, and random states on some of its titles. */
function generated(seed: number, slugs: string[]): RowsInput {
  const next = random(seed);
  const pick = <T>(values: readonly T[]) => values[Math.floor(next() * values.length)]!;
  const candidates = Array.from({ length: 600 }, (_, index) =>
    title(index + 1, {
      type: next() < 0.5 ? 'movie' : 'series',
      releaseDate: pick(['2015-01-01', '2026-05-01', '2027-01-01', null]),
      rating: pick([undefined, { averageRating: 3, voteCount: 50_000 }, { averageRating: 8, voteCount: 50_000 }]),
    }),
  ).map((candidate, index) =>
    // Enough that pass to fill the rows
    index % 3 ? candidate : { ...candidate, releaseDate: '2015-01-01', rating: { averageRating: 8, voteCount: 50_000 } },
  );
  const some = (share: number) => candidates.filter(() => next() < share).map((candidate) => candidate.imdbId);
  const household = slugs.map((slug, index) =>
    viewer(index + 1, slug, Object.fromEntries(candidates.map(({ imdbId }) => [imdbId, next()]))),
  );
  return input({
    viewers: household,
    candidates,
    library: new Map(some(0.2).map((titleId) => [titleId, pick(['watchlist', 'watched', 'abandoned'] as const)])),
    dismissals: some(0.2).map((titleId) => ({ titleId, viewerId: pick([null, ...household.map((v) => v.id)]) })),
    seenElsewhere: some(0.05).map((titleId) => ({ titleId })),
    opinions: some(0.1).map((titleId) => ({
      titleId,
      viewerId: pick(household.map((v) => v.id)),
      opinion: pick(['liked', 'not_interested', 'interested', 'skip'] as const),
    })),
  });
}

/** The viewers each row serves, by its id. */
const serves = ({ viewers }: RowsInput, rowId: string) =>
  viewers.filter((v) => rowId.startsWith('for-us-') || rowId.startsWith(`for-${v.slug}-`)).map((v) => v.id);

function expectWellFormed(rows: Row[]) {
  const placed = rows.flatMap((row) => row.items.map((item) => item.titleId));
  expect(new Set(placed).size).toBe(placed.length);
  for (const { items } of rows) {
    expect(items.length).toBeLessThanOrEqual(params.row_size);
    // In score order but for the titles explored into the top
    const ahead = items.filter((item, index) => items.slice(index + 1).some((later) => later.total > item.total));
    expect(ahead.length).toBeLessThanOrEqual(params.explore_slots);
  }
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

function expectAccountedFor(rows: Row[]) {
  for (const { items } of rows) {
    for (const { total, breakdown } of items) {
      expect(Math.abs(sum(Object.values(breakdown)) - total)).toBeLessThan(1e-10);
    }
  }
}

function expectEligible(given: RowsInput, rows: Row[]) {
  const candidates = new Map(given.candidates.map((candidate) => [candidate.imdbId, candidate]));
  for (const { rowId, items } of rows) {
    const viewerIds = serves(given, rowId);
    for (const { titleId } of items) {
      const context = { ...given, cooling: new Set<string>(), curatorPicks: new Set<string>(), viewerIds };
      expect(eligible(candidates.get(titleId)!, context, today)).toEqual({ eligible: true });
      const dismissed = given.dismissals.filter((mark) => mark.titleId === titleId).map((mark) => mark.viewerId);
      for (const viewerId of viewerIds) expect(dismissed).not.toContain(viewerId);
    }
  }
}

describe.each([[['alex']], [['alex', 'sam']], [['alex', 'sam', 'kim']]])('the rows of %j', (slugs) => {
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
  const keys = slugs.length > 1 ? ['us', ...slugs] : slugs;

  it.each(seeds)('are disjoint, bounded, in score order and in board order (seed %i)', (seed) => {
    const given = generated(seed, slugs);
    const rows = assembleRows(given, today);
    expect(rows.map((row) => row.rowId)).toEqual([...rowIds(...keys), 'because']);
    expect(rows.find((row) => row.rowId !== 'picks')!.items).toHaveLength(params.row_size);
    expectWellFormed(rows);
    expectAccountedFor(rows);
    for (const { rowId, items } of rows) {
      const type = rowId.endsWith('-movie') ? 'movie' : 'series';
      const types = items.map((item) => given.candidates.find((c) => c.imdbId === item.titleId)!.type);
      expect(types.every((found) => found === type)).toBe(true);
    }
    expect(assembleRows({ ...given, candidates: given.candidates.toReversed() }, today)).toEqual(rows);
  });

  it.each(seeds)('place no ineligible title (seed %i)', (seed) => {
    const given = generated(seed, slugs);
    expectEligible(given, assembleRows(given, today));
  });
});

describe('assembleRows', () => {
  it('places the best title of both in the shared row alone', () => {
    const rows = assembleRows(
      input({
        candidates: [title(1), title(2), title(3), title(4, { type: 'series' })],
        viewers: [
          viewer(1, 'alex', { [id(1)]: 1, [id(2)]: 0.5, [id(4)]: 1 }),
          viewer(2, 'sam', { [id(1)]: 1, [id(3)]: 0.5, [id(4)]: 1 }),
        ],
      }),
      today,
    );
    expect(ids(rows, 'for-us-movie')[0]).toBe(id(1));
    expect(ids(rows, 'for-us-series')).toEqual([id(4)]);
    expect(rows.flatMap((row) => row.items).filter((item) => item.titleId === id(1))).toHaveLength(1);
  });

  it('gives a lone viewer two rows of their own and no shared one', () => {
    const rows = assembleRows(
      input({
        viewers: [viewer(1, 'alex', { [id(1)]: 0.2, [id(2)]: 0.9, [id(3)]: 0.4 })],
        candidates: [title(1), title(2), title(3, { type: 'series' })],
      }),
      today,
    );
    expect(rows.map((row) => row.rowId)).toEqual(['picks', 'for-alex-movie', 'for-alex-series', 'because']);
    expect(ids(rows, 'for-alex-movie')).toEqual([id(2), id(1)]);
    expect(ids(rows, 'for-alex-series')).toEqual([id(3)]);
  });

  it.each([
    ['one viewer dismisses leaves the shared row and theirs, not the others', 1, ['for-sam-movie']],
    ['the viewers dismiss together leaves the shared row alone', null, ['for-alex-movie']],
  ])('a title %s', (_, viewerId, expected) => {
    // Without the dismissal it tops the shared row
    const given = input({ candidates: [title(1)], dismissals: [{ titleId: id(1), viewerId }] });
    const placed = assembleRows(given, today).filter((row) => row.items.length);
    expect(placed.map((row) => row.rowId)).toEqual(expected);
  });

  it('breaks a tie by IMDb id', () => {
    const rows = assembleRows(input({ candidates: [title(3), title(1), title(2)] }), today);
    expect(ids(rows, 'for-us-movie')).toEqual([id(1), id(2), id(3)]);
  });

  it('keeps a watchlist title past the cap out of the rest of its row', () => {
    const watchlist = [1, 2, 3, 4, 5];
    const tastes = Object.fromEntries(watchlist.map((n) => [id(n), 1]));
    const rows = assembleRows(
      input({
        viewers: [viewer(1, 'alex', tastes), viewer(2, 'sam', tastes)],
        candidates: [...watchlist, 6, 7, 8].map((n) => title(n)),
        library: new Map(watchlist.map((n) => [id(n), 'watchlist' as const])),
      }),
      today,
    );
    expect(ids(rows, 'for-us-movie')).toEqual([1, 2, 6, 7, 8].map(id));
    // The rest stay free for the later rows, under the same cap
    expect(ids(rows, 'for-alex-movie')).toEqual([id(3), id(4)]);
    expect(ids(rows, 'for-sam-movie')).toEqual([id(5)]);
  });

  it('builds a shared item from the lowest viewer and the mean, and takes their exemplars in turn', () => {
    const taste = (value: number, ...exemplars: number[]) =>
      new Map([[id(1), { taste: value, exemplars: exemplars.map((n) => ({ titleId: id(n), share: 0.1 })) }]]);
    const rows = assembleRows(
      input({
        viewers: [
          { id: 1, slug: 'alex', taste: taste(0.9, 11, 12, 13), clusters: { movie: [], series: [], mixed: [] }, people: new Map() },
          { id: 2, slug: 'sam', taste: taste(0.1, 21, 11), clusters: { movie: [], series: [], mixed: [] }, people: new Map() },
        ],
        candidates: [title(1)],
      }),
      today,
    );
    const item = rows[0]!.items[0]!;
    expect(item.breakdown.taste).toBeCloseTo(params.w_taste * (0.1 + params.shared_bonus * 0.5), 10);
    expect(Object.values(item.breakdown).reduce((sum, value) => sum + value, 0)).toBeCloseTo(item.total, 10);
    expect(item.exemplars.map((exemplar) => exemplar.titleId)).toEqual([11, 21, 12, 13].map(id));
  });
});

/** A unit vector along one axis: titles on the same axis are copies, and on different ones unrelated. */
const axis = (n: number) => Array.from({ length: 64 }, (_, index) => (index === n ? 1 : 0));

const range = (from: number, length: number) => Array.from({ length }, (_, index) => from + index);

const withClusters = (given: RowViewer, ...axes: number[]): RowViewer => {
  const clusters = axes.map((n) => ({ centroid: axis(n) }));
  return { ...given, clusters: { movie: clusters, series: clusters, mixed: clusters } };
};

/** The vectors of `numbers`, which take the four axes in blocks of `block`, best block first. */
const blocks = (numbers: number[], block: number) =>
  numbers.map((n, index) => [id(n), axis(Math.floor(index / block))] as const);

const countsByAxis = (vectors: RowsInput['vectors'], titleIds: string[]) =>
  [0, 1, 2, 3].map((n) => titleIds.slice(0, params.cap_top_n).filter((key) => vectors.get(key)![n] === 1).length);

const tastesFor = (numbers: number[]) => Object.fromEntries(numbers.map((n, index) => [id(n), 1 - index / 200]));

describe('diversified rows', () => {
  it('leave a title the re-rank drops from the shared row free for a viewer row', () => {
    const numbers = range(1, params.row_size + 1);
    const tastes = tastesFor(numbers);
    // The second best title is a copy of the best
    const vectors = new Map(numbers.map((n, index) => [id(n), axis(index === 1 ? 0 : index)]));
    const given = input({
      viewers: [viewer(1, 'alex', tastes), viewer(2, 'sam', tastes)],
      candidates: numbers.map((n) => title(n)),
      vectors,
    });
    expect(ids(assembleRows({ ...given, vectors: new Map() }, today), 'for-us-movie')).toContain(id(2));
    const rows = assembleRows(given, today);
    expect(ids(rows, 'for-us-movie')).not.toContain(id(2));
    expect(ids(rows, 'for-alex-movie')).toEqual([id(2)]);
    expectWellFormed(rows);
  });

  it('cap the shared row by the clusters of both viewers', () => {
    const numbers = range(1, 60);
    const tastes = tastesFor(numbers);
    const vectors = new Map(blocks(numbers, 15));
    const rows = assembleRows(
      input({
        viewers: [withClusters(viewer(1, 'alex', tastes), 0, 2), withClusters(viewer(2, 'sam', tastes), 1, 3)],
        candidates: numbers.map((n) => title(n)),
        vectors,
      }),
      today,
    );
    const counts = countsByAxis(vectors, ids(rows, 'for-us-movie'));
    expect(Math.max(...counts)).toBeLessThanOrEqual(params.cluster_cap);
    const placed = rows.flatMap((row) => row.items.map((item) => item.titleId));
    expect(new Set(placed).size).toBe(placed.length);
  });

  it('give a lone viewer full rows, each held to their clusters', () => {
    const films = range(1, 60);
    const series = range(101, 60);
    const vectors = new Map([...blocks(films, 15), ...blocks(series, 15)]);
    const rows = assembleRows(
      input({
        viewers: [withClusters(viewer(1, 'alex', { ...tastesFor(films), ...tastesFor(series) }), 0, 1, 2, 3)],
        candidates: [...films.map((n) => title(n)), ...series.map((n) => title(n, { type: 'series' }))],
        vectors,
      }),
      today,
    );
    for (const rowId of ['for-alex-movie', 'for-alex-series']) {
      expect(ids(rows, rowId)).toHaveLength(params.row_size);
      expect(Math.max(...countsByAxis(vectors, ids(rows, rowId)))).toBeLessThanOrEqual(params.cluster_cap);
    }
  });
});

describe('the pick to show another (SPEC §7.3)', () => {
  // Alex loves it and has seen it. By the engine's score it is far below the median
  const films = Array.from({ length: 100 }, (_, index) => title(index + 1));
  const seen = title(500, { rating: { averageRating: 5, voteCount: 10 } });
  const dated = { titleId: seen.imdbId, viewerId: null, reason: 'Alex would love to show this to Sam.', pickedAt: today };
  const given = (over: Partial<RowsInput>) =>
    input({
      candidates: [...films, seen],
      library: new Map([[seen.imdbId, 'watched']]),
      opinions: [{ titleId: seen.imdbId, viewerId: 1, opinion: 'loved' }],
      picks: [{ ...dated, forOther: true }],
      recentPicks: [{ ...dated, forOther: true }],
      showing: new Map([[seen.imdbId, { by: [1], wanted: [2] }]]),
      ...over,
    });
  const holding = (rows: Row[]) => rows.filter((row) => row.items.some((item) => item.titleId === seen.imdbId)).map((row) => row.rowId);

  it("stands in This Week's Picks with the curator's sentence, and in no other row", () => {
    const rows = assembleRows(given({}), today);

    expect(holding(rows)).toEqual(['picks']);
    const [item] = rows.find((row) => row.rowId === 'picks')!.items;
    expect(item!.loved).toBeUndefined();
    expect(reason('picks', item!, new Map(), new Map(), curatorSets(given({}), today).sentences)).toBe(dated.reason);
  });

  it.each([
    ['no longer may be shown', { showing: new Map() }],
    ['is not the one chosen for that', { picks: [dated] }],
    ['was put away', { dismissals: [{ titleId: seen.imdbId, viewerId: null }] }],
  ])('is left out where it %s', (_, over: Partial<RowsInput>) => {
    expect(holding(assembleRows(given(over), today))).toEqual([]);
  });
});

describe('curator picks', () => {
  const pick = (n: number, viewerId: number | null = null): CuratorPick => ({
    titleId: id(n),
    viewerId,
    reason: `Sentence ${n}`,
  });
  const weeksAgo = (weeks: number) => new Date(today.getTime() - weeks * 7 * 86_400_000);
  /** The current run's picks, made `weeks` ago. */
  const run = (picks: CuratorPick[], weeks = 0) => {
    const dated = picks.map((one) => ({ ...one, pickedAt: weeksAgo(weeks) }));
    return { picks: dated, recentPicks: dated };
  };
  const obscure = { rating: { averageRating: 4, voteCount: 10 } };
  const item = (rows: Row[], n: number) => rows.flatMap((row) => row.items).find((one) => one.titleId === id(n));

  // A full row of each type, all better than any pick, so that the shared rows are full without the picks
  const better = Array.from({ length: 2 * params.row_size }, (_, index) =>
    title(1001 + index, { type: index % 2 ? 'series' : 'movie' }),
  );
  // More than half of every pool scores below a pick, so that the median rule keeps the picks
  const weaker = Array.from({ length: 200 }, (_, index) =>
    title(2001 + index, {
      type: index % 2 ? 'series' : 'movie',
      rating: { averageRating: 6.1, voteCount: 50_000 },
    }),
  );
  const pool = [...better, ...weaker];
  const loved = Object.fromEntries(better.map(({ imdbId }) => [imdbId, 1]));
  const household = (alex: Record<number, number> = {}, sam: Record<number, number> = {}) => {
    const tastes = (given: Record<number, number>) => ({
      ...loved,
      ...Object.fromEntries(Object.entries(given).map(([n, taste]) => [id(Number(n)), taste])),
    });
    return [viewer(1, 'alex', tastes(alex)), viewer(2, 'sam', tastes(sam))];
  };

  it('orders the row by the score of the audience each pick was made for', () => {
    // For Sam's eyes 2 beats 1; for Alex's the reverse. 3 is for both, so the lower taste counts
    const rows = assembleRows(
      input({
        viewers: household({ 1: 0.9, 2: 0.1, 3: 0.9 }, { 1: 0.1, 2: 0.6, 3: 0.3 }),
        candidates: [...pool, title(1), title(2, { type: 'series' }), title(3)],
        ...run([pick(3), pick(2, 2), pick(1, 1)]),
      }),
      today,
    );
    expect(ids(rows, 'picks')).toEqual([id(1), id(2), id(3)]);
  });

  it.each([
    ['Alex and Sam', 2, rowIds('us', 'alex', 'sam')],
    ['Alex alone', 1, rowIds('alex')],
  ])('puts a pick that tops the score in the picks row and in no other, for %s', (_, count, order) => {
    const rows = assembleRows(
      input({
        viewers: household({ 1: 1 }, { 1: 1 }).slice(0, count),
        candidates: [title(1, { rating: { averageRating: 9.5, voteCount: 900_000 } }), ...pool],
        ...run([pick(1)]),
      }),
      today,
    );
    expect(rows.map((row) => row.rowId)).toEqual([...order, 'because']);
    expect(rows.filter((row) => row.items.some((one) => one.titleId === id(1))).map((row) => row.rowId)).toEqual(['picks']);
    // The first row takes the next titles instead
    expect(rows.find((row) => row.rowId.endsWith('-movie'))!.items).toHaveLength(params.row_size);
  });

  it('leaves a pick the median rule removes to the other rows', () => {
    const low = title(1, { rating: { averageRating: 6.05, voteCount: 50_000 } });
    const rows = assembleRows(input({ candidates: [low, title(2)], ...run([pick(1)]) }), today);
    expect(ids(rows, 'picks')).toEqual([]);
    expect(ids(rows, 'for-us-movie')).toContain(id(1));
  });

  it('leaves the other rows as they are with no pick to show', () => {
    // A pick that no candidate matches puts nothing in the picks row, so nothing is taken from the rest
    const given = input({ viewers: household(), candidates: pool });
    expect(assembleRows({ ...given, ...run([pick(1)]) }, today)).toEqual(assembleRows(given, today));
  });

  it('gives a pick the curator sentence in whichever row holds it', () => {
    const given = input({ candidates: [title(1)], ...run([pick(1)]) });
    const rows = assembleRows(given, today);
    const names = new Map();
    const { sentences } = curatorSets(given, today);
    expect(reason('for-us-movie', item(rows, 1)!, names, new Map(), sentences)).toBe('Sentence 1');
    expect(reason('because', item(rows, 1)!, names, new Map(), sentences)).toBe('Sentence 1');
  });

  it('exempts a pick from the rating and vote floors, and no other title', () => {
    const rows = assembleRows(
      input({ viewers: household(), candidates: [...pool, title(1, obscure), title(2, obscure)], ...run([pick(1)]) }),
      today,
    );
    expect(ids(rows, 'picks')).toEqual([id(1)]);
    expect(item(rows, 2)).toBeUndefined();
  });

  it.each([
    [0, params.w_curator],
    [3, params.w_curator],
    [4, 0],
    [5, 0],
  ])('scores a pick %i weeks old a curator component of %f', (weeks, expected) => {
    // One viewer, so that the figure is the component itself
    const given = input({ viewers: [viewer(1, 'alex')], candidates: [title(1)], ...run([pick(1)], weeks) });
    const rows = assembleRows(given, today);
    expect(item(rows, 1)!.breakdown.curator).toBeCloseTo(expected, 10);
  });

  it('keeps the current run in the row and exempt after the window, when later runs failed', () => {
    const rows = assembleRows(
      input({ viewers: household(), candidates: [...pool, title(1, obscure)], ...run([pick(1)], 5) }),
      today,
    );
    expect(ids(rows, 'picks')).toEqual([id(1)]);
  });

  it('keeps an earlier week’s pick a candidate, exempt and scored, outside the picks row', () => {
    const rows = assembleRows(
      input({
        candidates: [title(1, obscure)],
        recentPicks: [{ ...pick(1), pickedAt: weeksAgo(1) }],
      }),
      today,
    );
    expect(ids(rows, 'picks')).toEqual([]);
    expect(ids(rows, 'for-us-movie')).toEqual([id(1)]);
    expect(item(rows, 1)!.breakdown.curator).toBeCloseTo(params.w_curator * (1 + params.shared_bonus), 10);
  });

  it.each([
    ['already watched', { library: new Map([[id(1), 'watched' as const]]) }],
    ['seen elsewhere or answered as seen', { seenElsewhere: [{ titleId: id(1) }] }],
    ['dismissed by the viewer it is for', { dismissals: [{ titleId: id(1), viewerId: 2 }] }],
  ])('leaves out a pick %s', (_, state) => {
    const base = input({ viewers: household(), candidates: [...pool, title(1)], ...run([pick(1, 2)]) });
    expect(ids(assembleRows(base, today), 'picks')).toEqual([id(1)]);
    const given = { ...base, ...state };
    expect(ids(assembleRows(given, today), 'picks')).toEqual([]);
  });

  it('keeps a pick for one viewer that another dismissed', () => {
    const given = input({
      viewers: household(),
      candidates: [...pool, title(1)],
      dismissals: [{ titleId: id(1), viewerId: 1 }],
      ...run([pick(1, 2)]),
    });
    expect(ids(assembleRows(given, today), 'picks')).toEqual([id(1)]);
  });

  it('takes a title one viewer said `never` to from their rows, the shared rows and every pick', () => {
    const refused = [1, 2, 3];
    const tastes = Object.fromEntries(refused.map((n) => [n, 0.99]));
    const given = input({
      viewers: household(tastes, tastes),
      candidates: [...pool, ...refused.map((n) => title(n))],
      ...run([pick(1), pick(2, 1), pick(3, 2)]),
    });
    const before = assembleRows(given, today);
    expect(ids(before, 'picks').toSorted()).toEqual(refused.map(id));
    const never = new Map([[1, new Set(refused.map(id))]]);
    const rows = assembleRows({ ...given, never }, today);
    expect(ids(rows, 'picks')).toEqual([]);
    for (const rowId of ['for-us-movie', 'for-alex-movie']) {
      for (const n of refused) expect(ids(rows, rowId)).not.toContain(id(n));
    }
    // Sam's own rows keep theirs, the pick made for Sam included
    expect(ids(rows, 'for-sam-movie')).toEqual(expect.arrayContaining(refused.map(id)));
  });

  describe('made for one viewer, that another never wants', () => {
    // More films that Alex loves than a row holds, and a pool whose median every pick is above
    const deep = Array.from({ length: 120 }, (_, index) => title(3001 + index));
    const low = Array.from({ length: 200 }, (_, index) => title(4001 + index, { rating: { averageRating: 6.1, voteCount: 50_000 } }));
    const dear = Object.fromEntries(deep.map((_, index) => [3001 + index, 1]));
    const given = (picks: CuratorPick[], over: Partial<RowsInput> = {}) =>
      input({
        viewers: [...household(dear, dear), viewer(3, 'kim')],
        candidates: [...pool, ...deep, ...low, ...picks.map(({ titleId }) => title(Number(titleId.slice(2))))],
        ...run(picks),
        ...over,
      });
    const never = (...ns: number[]) => ({ never: new Map([[2, new Set(ns.map(id))]]) });
    const holding = (rows: Row[], n: number) => rows.filter(({ items }) => items.some(({ titleId }) => titleId === id(n))).map(({ rowId }) => rowId);
    const top = (rows: Row[], rowId = 'for-alex-movie') => ids(rows, rowId).slice(0, params.explore_top_n);

    it('has a place in the first 20 of its viewer’s row, with the curator’s sentence, and is in no other', () => {
      const plain = { ...given([pick(1, 1)], never(1)), picks: [] };
      expect(holding(assembleRows(plain, today), 1)).not.toContain('for-alex-movie');

      const one = given([pick(1, 1)], never(1));
      // On every day, so that no draw moves it out
      for (let day = 0; day < 7; day++) {
        const rows = assembleRows(one, new Date(today.getTime() + day * 86_400_000));
        expect(holding(rows, 1)).toEqual(['for-alex-movie']);
        expect(top(rows)).toContain(id(1));
        expect(new Set(rows.flatMap(({ items }) => items.map(({ titleId }) => titleId))).size).toBe(rows.flatMap(({ items }) => items).length);
        expect(ids(rows, 'for-alex-movie')).toHaveLength(params.row_size);
      }
      const item = assembleRows(one, today).find(({ rowId }) => rowId === 'for-alex-movie')!.items.find(({ titleId }) => titleId === id(1))!;
      expect(reason('for-alex-movie', item, new Map(), new Map(), curatorSets(one, today).sentences)).toBe('Sentence 1');
    });

    it('has none where it fails as a pick would: its viewer never wants it, or it is below the median', () => {
      const own = given([pick(1, 1)], { never: new Map([[1, new Set([id(1)])], [2, new Set([id(1)])]]) });
      expect(holding(assembleRows(own, today), 1)).not.toContain('for-alex-movie');
      const poor = given([pick(1, 1)], never(1));
      const candidates = poor.candidates.map((one) => (one.imdbId === id(1) ? title(1, { rating: { averageRating: 2, voteCount: 50_000 } }) : one));
      expect(holding(assembleRows({ ...poor, candidates }, today), 1)).toEqual([]);
    });

    it('takes two places a row at most, the best first, within the caps, and the others stand by their score', () => {
      const four = [1, 2, 3, 4];
      const axis = (n: number) => [0, 1, 2, 3].map((one) => (one === n ? 1 : 0));
      const base = given(four.map((n) => pick(n, 1)), never(...four));
      const [first, ...others] = base.viewers;
      const clusters = { movie: [0, 1, 2, 3].map((n) => ({ centroid: axis(n) })), series: [], mixed: [] };
      const taste = new Map([...first!.taste, ...four.map((n) => [id(n), { taste: n / 100, exemplars: [] }] as const)]);
      const vectors = new Map([...deep.map(({ imdbId }, index) => [imdbId, axis(index % 4)] as const), ...four.map((n) => [id(n), axis(0)] as const)]);
      const rows = assembleRows({ ...base, viewers: [{ ...first!, taste, clusters }, ...others], vectors }, today);

      expect(four.filter((n) => top(rows).includes(id(n)))).toEqual([3, 4]);
      for (const n of [1, 2]) expect(holding(rows, n)).toEqual([]);
      const head = ids(rows, 'for-alex-movie').slice(0, params.cap_top_n).map((titleId) => vectors.get(titleId)?.indexOf(1));
      for (const cluster of [0, 1, 2, 3]) expect(head.filter((one) => one === cluster).length).toBeLessThanOrEqual(params.cluster_cap);
    });

    it('leaves its place in the shared row to the picks of the weeks before, the latest first, and to no other title', () => {
      const current = Array.from({ length: 12 }, (_, index) => pick(index + 1, index < 3 ? 1 : null));
      const before = (weeks: number, ...ns: number[]) => ns.map((n) => ({ ...pick(n), pickedAt: weeksAgo(weeks) }));
      const base = given(current);
      const withEarlier = (...earlier: RowsInput['recentPicks'][number][]) => ({
        ...base,
        candidates: [...base.candidates, ...earlier.map(({ titleId }) => title(Number(titleId.slice(2))))],
        recentPicks: [...earlier, ...base.recentPicks],
      });
      const full = withEarlier(...before(2, 21, 22), ...before(1, 31, 32));
      const plain = ids(assembleRows(full, today), 'picks');
      expect(plain.toSorted()).toEqual(current.map(({ titleId }) => titleId));

      const shown = ids(assembleRows({ ...full, ...never(1, 2, 3) }, today), 'picks');
      expect(shown).toHaveLength(plain.length);
      expect(shown.slice(0, 9).toSorted()).toEqual(current.slice(3).map(({ titleId }) => titleId));
      expect(shown.slice(9)).toEqual(expect.arrayContaining([id(31), id(32)]));
      // As far as there are any that nobody refuses
      const few = ids(assembleRows({ ...withEarlier(...before(1, 31, 32)), ...never(1, 2, 3, 31) }, today), 'picks');
      expect(few).toHaveLength(10);
      // One as old as the window has lost its exemption and its sentence
      const old = ids(assembleRows({ ...withEarlier(...before(params.curator_window_weeks, 41), ...before(1, 31)), ...never(1, 2) }, today), 'picks');
      expect(old.slice(10)).toEqual([id(31)]);
      // One that the household put in its own row has left no place here
      const held = assembleRows({ ...full, ...never(1), picked: new Set([id(1)]) }, today);
      expect(ids(held, 'picks')).toHaveLength(11);
    });

    it('is in no favourite’s row of a third viewer, and in that of its own', () => {
      const shelf = (viewerId: number) => ({ rowId: `because-${viewerId}`, viewerIds: [viewerId], titleIds: new Set([id(1), id(2)]) });
      const rows = assembleRows(given([pick(1, 1), pick(2)], { ...never(1), shelves: [1, 2, 3].map(shelf) }), today);
      expect([1, 2, 3].map((n) => ids(rows, `because-${n}`).includes(id(1)))).toEqual([true, false, false]);
      expect(ids(rows, 'because-3')).toContain(id(2));
    });

    it('changes nothing where no pick of the run is refused, with one viewer and with two', () => {
      const base = given([pick(1, 1), pick(2)]);
      const earlier = { ...pick(21), pickedAt: weeksAgo(1) };
      const more = { ...base, candidates: [...base.candidates, title(21)], recentPicks: [earlier, ...base.recentPicks] };
      for (const count of [1, 2]) {
        const one = { ...more, viewers: more.viewers.slice(0, count) };
        const shown = ids(assembleRows(one, today), 'picks');
        expect(shown.toSorted()).toEqual([id(1), id(2)]);
        // A lone viewer's `never` is their own
        const alone = assembleRows({ ...one, ...(count === 1 ? { never: new Map([[1, new Set([id(1)])]]) } : {}) }, today);
        expect(ids(alone, 'picks')).toEqual(count === 1 ? [id(2)] : shown);
      }
    });
  });

  it('takes a `never` title from every row of a lone viewer, a curator pick and a watchlist title included', () => {
    const given = input({
      viewers: [household({ 1: 0.99, 2: 0.99 })[0]!],
      candidates: [...pool, title(1), title(2)],
      library: new Map([[id(2), 'watchlist' as const]]),
      ...run([pick(1, 1)]),
    });
    const placed = (rows: Row[]) => rows.flatMap((row) => row.items.map((one) => one.titleId));
    expect(placed(assembleRows(given, today))).toEqual(expect.arrayContaining([id(1), id(2)]));
    const rows = assembleRows({ ...given, never: new Map([[1, new Set([id(1), id(2)])]]) }, today);
    expect(placed(rows)).not.toContain(id(1));
    expect(placed(rows)).not.toContain(id(2));
  });

  it('takes "Not for us" from a pick for both, and leaves a pick made for one viewer', () => {
    const given = input({
      viewers: household({ 1: 0.9, 2: 0.9 }, { 1: 0.9, 2: 0.9 }),
      candidates: [...pool, title(1), title(2)],
      ...run([pick(1), pick(2, 2)]),
    });
    expect(ids(assembleRows(given, today), 'picks').toSorted()).toEqual([id(1), id(2)]);
    const dismissals = [1, 2].map((n) => ({ titleId: id(n), viewerId: null }));
    expect(ids(assembleRows({ ...given, dismissals }, today), 'picks')).toEqual([id(2)]);
  });

  it('leaves out a pick that cannot be watched yet', () => {
    const given = input({
      viewers: household(),
      candidates: [...pool, title(1, { releaseDate: '2027-01-01' })],
      ...run([pick(1)]),
    });
    expect(item(assembleRows(given, today), 1)).toBeUndefined();
    expect(ids(assembleRows(given, today), 'picks')).toEqual([]);
  });

  it('holds picks and nothing else, with no exploration from the rest of the pool', () => {
    const picks = Array.from({ length: 18 }, (_, index) => pick(index + 1));
    const given = input({
      viewers: household(),
      candidates: [...pool, ...picks.map((_, index) => title(index + 1, { type: index % 2 ? 'series' : 'movie' }))],
      ...run(picks),
    });
    const found = ids(assembleRows(given, today), 'picks');
    expect(found.toSorted()).toEqual(picks.map((one) => one.titleId));
  });

  it('keeps its picks when the shared rows have room for every one', () => {
    const picks = Array.from({ length: 18 }, (_, index) => pick(index + 1));
    const candidates = [...picks.map((_, index) => title(index + 1)), ...weaker];
    const rows = assembleRows(input({ candidates, ...run(picks) }), today);
    expect(ids(rows, 'picks').toSorted()).toEqual(picks.map((one) => one.titleId));
  });

  it('counts the new and the older picks together towards the watchlist cap', () => {
    const fresh = { releaseDate: null, homeReleaseDate: '2026-06-01' };
    const rows = assembleRows(
      input({
        viewers: household({ 1: 0.9, 2: 0.8, 3: 0.4, 4: 0.3 }, { 1: 0.9, 2: 0.8, 3: 0.4, 4: 0.3 }),
        candidates: [...pool, title(1), title(2), title(3, fresh), title(4, fresh)],
        library: new Map([1, 3, 4].map((n) => [id(n), 'watchlist' as const])),
        ...run([1, 2, 3, 4].map((n) => pick(n))),
      }),
      today,
    );
    expect(ids(rows, 'picks')).toEqual([3, 4, 2].map(id));
  });

  it('is first and ordered by the lone viewer’s score, whoever a pick names', () => {
    const rows = assembleRows(
      input({
        viewers: [viewer(1, 'alex', { [id(1)]: 0.2, [id(2)]: 0.9 })],
        candidates: [title(1, obscure), title(2, obscure), ...weaker],
        ...run([pick(1), pick(2, 1)]),
      }),
      today,
    );
    expect(rows[0]!.rowId).toBe('picks');
    expect(ids(rows, 'picks')).toEqual([id(2), id(1)]);
  });

  it.each([
    ['Alex and Sam', 2],
    ['Alex alone', 1],
  ])('shows the new picks before the older ones, each by score, and drops a new one below the median, for %s', (_, count) => {
    // Good titles are most of the pool, so that being new and picked does not lift a bad one over the median
    const good = Array.from({ length: 400 }, (_, index) => title(3001 + index));
    const tastes = {
      ...Object.fromEntries(good.map((_, index) => [3001 + index, 0.2])),
      ...{ 1: 0.9, 2: 0.8, 3: 0.3, 4: 0.5, 5: 0.4, 6: 0.6, 7: 0 },
    };
    const rows = assembleRows(
      input({
        viewers: household(tastes, tastes).slice(0, count),
        candidates: [
          ...pool,
          ...good,
          title(1),
          title(2, { type: 'series' }),
          // 90 days before the run: still new, though it is 93 days before today
          title(3, { releaseDate: null, homeReleaseDate: '2026-03-14' }),
          title(4, { type: 'series', releaseDate: '2026-04-01' }),
          // Watchable since the run was made
          title(5, { releaseDate: null, homeReleaseDate: '2026-06-14' }),
          // A day too old
          title(6, { releaseDate: null, homeReleaseDate: '2026-03-13' }),
          title(7, { releaseDate: null, homeReleaseDate: '2026-06-01', rating: { averageRating: 3, voteCount: 50_000 } }),
        ],
        ...run([1, 2, 3, 4, 5, 6, 7].map((n) => pick(n)), 3 / 7),
      }),
      today,
    );
    const total = (titleId: string) => item(rows, Number(titleId.slice(2)))!.total;
    const shown = ids(rows, 'picks');
    expect(shown.slice(0, 3).toSorted()).toEqual([3, 4, 5].map(id));
    expect(shown.slice(3)).toEqual([1, 2, 6].map(id));
    for (const group of [shown.slice(0, 3), shown.slice(3)]) expect(group).toEqual(group.toSorted((a, b) => total(b) - total(a)));
    // By score alone the best of the older ones would lead
    expect(total(id(1))).toBeGreaterThan(total(shown[0]!));
    expect(rows.find((row) => row.rowId === 'picks')!.offTaste).toEqual([id(7)]);
  });

  it.each([
    ['Alex and Sam', 2],
    ['Alex alone', 1],
  ])('drops a pick below the median of its audience from the row and keeps it a candidate, for %s', (_, count) => {
    const viewers = household({ 1: 0.9 }, { 1: 0.9 }).slice(0, count);
    // 2 is worse than most of the pool
    const low = title(2, { rating: { averageRating: 6.05, voteCount: 50_000 } });
    const given = input({
      viewers,
      candidates: [...pool, title(1), low],
      ...run([pick(1), pick(2)], 5),
      // So that 2 can be placed by itself, and shows that it is still a candidate
      recentPicks: [],
    });
    const rows = assembleRows(given, today);
    expect(ids(rows, 'picks')).toEqual([id(1)]);
    expect(rows.find((row) => row.rowId === 'picks')!.offTaste).toEqual([id(2)]);
    const lone = assembleRows({ ...given, candidates: [low, ...weaker.slice(0, 1)] }, today);
    expect(lone.filter((row) => row.rowId !== 'picks').flatMap((row) => row.items.map((one) => one.titleId))).toContain(
      id(2),
    );
  });

  it('does not call a pick off taste for having been shown', () => {
    // Just above the weaker titles, which are more than half of the pool
    const pickOf = title(1, { rating: { averageRating: 6.2, voteCount: 50_000 } });
    const impressions = [1, 2, 3, 4, 5].map((ago) => ({
      titleId: id(1),
      shownOn: new Date(today.getTime() - ago * 86_400_000).toISOString().slice(0, 10),
    }));
    // Picked too long ago to score the curator component, which would hide the margin
    const given = input({ viewers: household(), candidates: [...pool, pickOf], ...run([pick(1)], 5) });
    const fresh = item(assembleRows(given, today), 1)!;
    const shown = assembleRows({ ...given, impressions }, today);
    expect(ids(shown, 'picks')).toEqual([id(1)]);
    expect(shown.find((row) => row.rowId === 'picks')!.offTaste).toEqual([]);
    // The order of the row still counts the decay
    expect(item(shown, 1)!.total).toBeCloseTo(fresh.total + item(shown, 1)!.breakdown.decay, 10);
    expect(item(shown, 1)!.breakdown.decay).toBeLessThan(0);
  });

  /** The first title shown on so many days, the last of them yesterday. */
  const shownFor = (days: number) =>
    Array.from({ length: days }, (_, index) => ({
      titleId: id(1),
      shownOn: new Date(today.getTime() - (index + 1) * 86_400_000).toISOString().slice(0, 10),
    }));

  it('keeps a title shown once ahead of one that scores 0.01 less', () => {
    const given = input({
      viewers: [viewer(1, 'alex', { [id(1)]: 0.5, [id(2)]: 0.5 - 0.01 / params.w_taste })],
      candidates: [title(1), title(2)],
    });
    const [first, second] = assembleRows(given, today).find((row) => row.rowId === 'for-alex-movie')!.items;
    expect(first!.total - second!.total).toBeCloseTo(0.01, 10);
    expect(ids(assembleRows({ ...given, impressions: shownFor(1) }, today), 'for-alex-movie')).toEqual([id(1), id(2)]);
  });

  it('rests a title shown on ten days for 45', () => {
    const given = input({ viewers: [viewer(1, 'alex')], candidates: [title(1)], impressions: shownFor(10) });
    // The last of the ten days was yesterday, so today is the first of the 45
    const after = (days: number) => ids(assembleRows(given, new Date(today.getTime() + days * 86_400_000)), 'for-alex-movie');
    expect(after(0)).toEqual([]);
    expect(after(44)).toEqual([]);
    expect(after(45)).toEqual([id(1)]);
  });

  /** Twelve films that outscore six series, all picked, in a pool they are all above the median of. */
  const mixed = (vectors: RowsInput['vectors'], clusters: RowViewer['clusters']['mixed'] = []) => {
    const films = Array.from({ length: 12 }, (_, index) => title(index + 1));
    const series = Array.from({ length: 6 }, (_, index) => title(index + 101, { type: 'series' }));
    const tastes = Object.fromEntries([
      ...films.map((one, index) => [one.imdbId, 0.9 - index / 100]),
      ...series.map((one, index) => [one.imdbId, 0.5 - index / 100]),
    ]);
    const viewers = [1, 2].map((n) => ({
      ...viewer(n, `v${n}`, { ...loved, ...tastes }),
      clusters: { movie: [], series: [], mixed: clusters },
    }));
    const picked = [...films, ...series].map((one) => pick(Number(one.imdbId.slice(2))));
    return input({ viewers, candidates: [...pool, ...films, ...series], vectors, ...run(picked) });
  };

  it('gives at least three of each type a place in the top of the row', () => {
    const top = ids(assembleRows(mixed(new Map()), today), 'picks').slice(0, params.cap_top_n);
    expect(top.filter((titleId) => Number(titleId.slice(2)) > 100)).toHaveLength(params.type_floor);
  });

  it('caps the row by the viewers’ clusters over both types', () => {
    // Every film is in one cluster, and so are the series in another
    const vectors = new Map<string, number[]>([
      ...Array.from({ length: 12 }, (_, index): [string, number[]] => [id(index + 1), [1, 0, 0]]),
      ...Array.from({ length: 6 }, (_, index): [string, number[]] => [id(index + 101), [0, 1, 0]]),
    ]);
    const clusters = [{ centroid: [1, 0, 0] }, { centroid: [0, 1, 0] }, { centroid: [0, 0, 1] }];
    const free = [7, 8, 9, 10, 11, 12].map(id);
    free.forEach((titleId) => vectors.set(titleId, [0, 0, 1]));
    const top = ids(assembleRows(mixed(vectors, clusters), today), 'picks').slice(0, params.cap_top_n);
    const axes = [0, 1, 2].map((axis) => top.filter((titleId) => vectors.get(titleId)![axis] === 1).length);
    // Three clusters cannot fill ten places at three each, so one place goes over, and the films alone would take six
    expect(axes.toSorted()).toEqual([params.cluster_cap, params.cluster_cap, params.cluster_cap + 1]);
  });

  const later = (days: number) => new Date(today.getTime() + days * 86_400_000);
  const resting = (slugs: number) => ({
    viewers: slugs === 1 ? [household()[0]!] : household(),
    candidates: [...pool, title(1)],
    impressions: shownFor(params.cooldown_after_days),
  });

  it.each([1, 2])('makes a resting title the current run picks eligible, with no decay, for %i viewers', (slugs) => {
    const given = input({ ...resting(slugs), ...run([pick(1)]) });
    const rows = assembleRows(given, today);
    expect(ids(rows, 'picks')).toEqual([id(1)]);
    expect(item(rows, 1)!.breakdown.decay).toBeCloseTo(0, 10);
    const without = assembleRows(input(resting(slugs)), today);
    expect(without.flatMap((row) => row.items.map((one) => one.titleId))).not.toContain(id(1));
  });

  it('rests a pick on its own showings from the day of the run', () => {
    const own = Array.from({ length: params.cooldown_after_days }, (_, index) => ({
      titleId: id(1),
      shownOn: later(index).toISOString().slice(0, 10),
    }));
    const given = input({ ...resting(2), ...run([pick(1)]) });
    const shown = { ...given, impressions: [...given.impressions, ...own] };
    const last = params.cooldown_after_days - 1;
    expect(ids(assembleRows(shown, later(last)), 'picks')).toEqual([id(1)]);
    expect(ids(assembleRows(shown, later(last + 1)), 'picks')).toEqual([]);
  });

  it('counts the whole history again once a newer run without the title is current', () => {
    const before = run([pick(1)]).recentPicks;
    const newer = run([pick(2001)]).picks;
    const given = input({ ...resting(2), picks: newer, recentPicks: [...before, ...newer] });
    const rows = assembleRows(given, today);
    expect(rows.flatMap((row) => row.items.map((one) => one.titleId))).not.toContain(id(1));
  });

  it.each([
    ['liked', []],
    ['favourite', []],
    ['disliked', []],
    ['not_interested', []],
    ['interested', [id(1)]],
    ['skip', [id(1)]],
  ] as const)('takes an answer of %s by the viewer a pick is for into account', (opinion, expected) => {
    const run1 = { viewers: household(), candidates: [...pool, title(1)], ...run([pick(1, 2)]) };
    const answered = (viewerId: number) =>
      ids(assembleRows(input({ ...run1, opinions: [{ titleId: id(1), viewerId, opinion }] }), today), 'picks');
    expect(answered(2)).toEqual(expected);
    // Another viewer's answer says nothing about a pick made for this one
    expect(answered(1)).toEqual([id(1)]);
  });
});

describe('reason', () => {
  const names = new Map([1, 2, 3, 4].map((n) => [id(n), `Title ${n}`]));
  const item = (liked: number[], intent = 0): RowItem => ({
    titleId: id(9),
    total: 1,
    breakdown: { taste: 0.5, quality: 0.1, freshness: 0, intent, curator: 0, people: 0, concept: 0, learned: 0, decay: 0 },
    exemplars: liked.map((n) => ({ titleId: id(n), share: 0.1 })),
  });

  it.each([
    [[1], 'Because you liked Title 1'],
    [[2, 1], 'Because you liked Title 2 and Title 1'],
    [[1, 2, 3], 'Because you liked Title 1, Title 2 and Title 3'],
    [[1, 2, 3, 4], 'Because you liked Title 1, Title 2 and Title 3'],
    [[], 'Highly rated on IMDb'],
  ])('names the liked titles %j', (liked, expected) => {
    expect(reason('for-alex-movie', item(liked), names)).toBe(expected);
  });

  it('leaves out a title it has no name for', () => {
    expect(reason('for-alex-movie', item([8, 2]), names)).toBe('Because you liked Title 2');
    expect(reason('for-alex-movie', item([8]), names)).toBe('Highly rated on IMDb');
    expect(reason('because', item([8]), names)).toBe('Highly rated on IMDb');
  });

  it('names a title of each viewer in a shared row', () => {
    const rows = assembleRows(
      input({
        candidates: [title(1)],
        viewers: [1, 2].map((n) => ({
          ...viewer(n, `v${n}`),
          taste: new Map([[id(1), { taste: 0.5, exemplars: [{ titleId: id(n), share: 0.5 }] }]]),
        })),
      }),
      today,
    );
    const shared = rows.find((row) => row.rowId === 'for-us-movie')!.items[0]!;
    expect(reason('for-us-movie', shared, names)).toBe('Because you liked Title 1 and Title 2');
  });

  it('says a watchlist title is on the watchlist', () => {
    expect(reason('for-alex-movie', item([1], 0.1), names)).toBe('On your watchlist');
  });

  it.each([
    ['cast', 'With Robin'],
    ['director', 'Directed by Robin'],
    ['creator', 'Created by Robin'],
  ] as const)('names the person the row owes the title to, as %s', (role, expected) => {
    const led = { ...item([1]), person: { personId: 7, role } };
    expect(reason('for-alex-movie', led, names, new Map([[7, 'Robin']]))).toBe(expected);
    expect(reason('for-alex-movie', led, names)).toBe('Because you liked Title 1');
    expect(reason('for-alex-movie', { ...led, breakdown: item([], 0.1).breakdown }, names, new Map([[7, 'Robin']]))).toBe(
      'On your watchlist',
    );
  });

  it('names the one title of Because You Watched', () => {
    expect(reason('because', item([2], 0.1), names)).toBe('Because you watched Title 2');
  });
});

describe('a watched title somebody would watch', () => {
  const given = input({
    viewers: [viewer(1, 'alex', { [id(1)]: 1 }), viewer(2, 'sam', { [id(1)]: 1 })],
    candidates: [title(1), title(2), title(3)],
    library: new Map([[id(1), 'watched']]),
    opinions: [{ titleId: id(1), viewerId: 1, opinion: 'interested' }],
    picks: [{ titleId: id(1), viewerId: 1, reason: 'A pick', pickedAt: today }],
    recentPicks: [{ titleId: id(1), viewerId: 1, reason: 'A pick', pickedAt: today }],
  });
  const holding = (rows: Row[]) => rows.filter((row) => row.items.some((item) => item.titleId === id(1))).map((row) => row.rowId);

  it('enters their own row alone, never a shared one nor the other viewer’s', () => {
    expect(holding(assembleRows(given, today))).toEqual([]);
    const wanted = new Map([[id(1), new Set([1])]]);
    expect(holding(assembleRows({ ...given, wanted }, today))).toEqual(['for-alex-movie']);
  });
});

describe('a title one viewer loves and the other would see (SPEC §6.8)', () => {
  const count = 50;
  const lovedIds = Array.from({ length: count }, (_, index) => id(901 + index));
  const films = Array.from({ length: 200 }, (_, index) => title(index + 1));
  const theirs = lovedIds.map((_, index) => title(901 + index));
  const tastes = (ids: string[]) => Object.fromEntries(ids.map((titleId, index) => [titleId, 1 - index / 1000]));
  const household = () => [
    viewer(1, 'alex', tastes(films.map((film) => film.imdbId))),
    viewer(2, 'sam', tastes([...lovedIds, ...films.map((film) => film.imdbId)])),
  ];
  const opinions = lovedIds.flatMap((titleId) => [
    { titleId, viewerId: 1, opinion: 'loved' as const },
    { titleId, viewerId: 2, opinion: 'interested' as const },
  ]);
  const lovedByOne = new Map(lovedIds.map((titleId) => [titleId, { by: [1], wanted: [2] }]));
  // Half were played here, half seen elsewhere
  const given = input({
    viewers: household(),
    candidates: [...films, ...theirs],
    opinions,
    library: new Map(lovedIds.slice(0, count / 2).map((titleId) => [titleId, 'watched'])),
    seenElsewhere: lovedIds.slice(count / 2).map((titleId) => ({ titleId })),
    wanted: new Map(lovedIds.map((titleId) => [titleId, new Set([2])])),
    lovedByOne,
  });
  const ranks = (rows: Row[], rowId = 'for-us-movie') =>
    ids(rows, rowId).flatMap((titleId, index) => (lovedByOne.has(titleId) ? [index + 1] : []));

  it('takes its ranks in For Us and no more of them', () => {
    const rows = assembleRows(given, today);
    expect(ranks(rows)).toEqual([...params.loved_by_one_ranks]);
    expect(ranks(rows).filter((rank) => rank <= 3)).toEqual([]);
    expect(ranks(rows).filter((rank) => rank <= 20)).toHaveLength(1);
    expect(ranks(rows).filter((rank) => rank <= 40)).toHaveLength(2);
    expect(ids(rows, 'for-us-movie')).toHaveLength(params.row_size);
    expect(rows.find((row) => row.rowId === 'for-us-movie')!.items[7]!.loved).toEqual({ by: [1], wanted: [2] });
  });

  it.each([
    ['the last viewer', 1, 2],
    ['the first viewer', 2, 1],
  ])('leaves every other place of every row as it was, where %s would see it', (_, by, wanting) => {
    // Series too, and tastes that leave the rows different titles to draw and explore
    const next = random(3);
    const series = Array.from({ length: 200 }, (_, index) => title(index + 301, { type: 'series' }));
    const candidates = [...films, ...series, ...theirs];
    const mixed = {
      ...given,
      candidates,
      viewers: household().map((one) => ({ ...one, ...viewer(one.id, one.slug, Object.fromEntries(candidates.map(({ imdbId }) => [imdbId, next()]))) })),
      opinions: opinions.map((one) => ({ ...one, viewerId: one.opinion === 'loved' ? by : wanting })),
      seenElsewhere: [],
      library: new Map(lovedIds.map((titleId) => [titleId, 'watched' as const])),
      wanted: new Map(lovedIds.map((titleId) => [titleId, new Set([wanting])])),
      lovedByOne: new Map(lovedIds.map((titleId) => [titleId, { by: [by], wanted: [wanting] }])),
    };
    const before = assembleRows({ ...mixed, lovedByOne: undefined }, today);
    const after = assembleRows(mixed, today);
    const taken = new Set(ids(after, 'for-us-movie').filter((titleId) => lovedByOne.has(titleId)));
    expect(taken.size).toBe(params.loved_by_one_ranks.length);
    // They stood in the row of who would see them, so there is something to close up
    expect(before.some(({ items }) => items.some(({ titleId }) => taken.has(titleId)))).toBe(true);
    for (const { rowId } of after) {
      const was = ids(before, rowId).filter((titleId) => !taken.has(titleId));
      const is = ids(after, rowId).filter((titleId) => !taken.has(titleId));
      const length = Math.min(was.length, is.length);
      // For Us loses its last titles to them; a viewer's own row loses those For Us took, and the next close it up
      expect([rowId, is.slice(0, length)]).toEqual([rowId, was.slice(0, length)]);
      expect(ids(after, rowId)).toHaveLength(ids(before, rowId).length);
    }
    const placed = after.flatMap(({ items }) => items.map(({ titleId }) => titleId));
    expect(new Set(placed).size).toBe(placed.length);
  });

  it('takes turns over thirty days, those not shown lately first', () => {
    const impressions: RowsInput['impressions'][number][] = [];
    const first: string[] = [];
    for (let day = 0; day < 30; day++) {
      const date = new Date(Date.UTC(2026, 5, 15 + day));
      const row = assembleRows({ ...given, impressions }, date).find(({ rowId }) => rowId === 'for-us-movie')!;
      first.push(row.items[params.loved_by_one_ranks[0]! - 1]!.titleId);
      impressions.push(
        ...row.items.slice(0, params.impression_depth).map(({ titleId }) => ({ titleId, rowId: row.rowId, shownOn: date.toISOString().slice(0, 10) })),
      );
    }
    expect(first.every((titleId) => lovedByOne.has(titleId))).toBe(true);
    expect(new Set(first).size).toBe(30);
    // The closest to the one who would see it opens
    expect(first[0]).toBe(lovedIds[0]);
  });

  it('takes turns with two, until each has been shown as often as any title may be', () => {
    const two = new Map(lovedIds.slice(0, 2).map((titleId) => [titleId, { by: [1], wanted: [2] }]));
    const impressions: RowsInput['impressions'][number][] = [];
    const found: string[][] = [];
    for (let day = 0; day < 30; day++) {
      const date = new Date(Date.UTC(2026, 5, 15 + day));
      const row = ids(assembleRows({ ...given, lovedByOne: two, impressions }, date), 'for-us-movie');
      found.push(row.filter((titleId) => two.has(titleId)));
      expect(row.slice(0, 7).some((titleId) => two.has(titleId))).toBe(false);
      impressions.push(
        ...row.slice(0, params.impression_depth).map((titleId) => ({ titleId, rowId: 'for-us-movie', shownOn: date.toISOString().slice(0, 10) })),
      );
    }
    const [one, other] = [...two.keys()];
    const turns = 2 * params.cooldown_after_days;
    expect(found.slice(0, turns - 1).map(([first]) => first)).toEqual(
      Array.from({ length: turns - 1 }, (_, day) => (day % 2 ? other : one)),
    );
    // Both cool then, and the row goes without
    expect(found.slice(turns).flat()).toEqual([]);
  });

  it('is placed in the series row alike, with three viewers by the lowest score of those who would see it', () => {
    const shows = Array.from({ length: 60 }, (_, index) => title(index + 301, { type: 'series' }));
    const [even, split] = [title(901, { type: 'series' }), title(902, { type: 'series' })];
    const loved = new Map([even, split].map(({ imdbId }) => [imdbId, { by: [1], wanted: [2, 3] }]));
    const rows = assembleRows(
      input({
        viewers: [
          viewer(1, 'alex'),
          viewer(2, 'sam', { [even.imdbId]: 0.5, [split.imdbId]: 0.9 }),
          viewer(3, 'kim', { [even.imdbId]: 0.5, [split.imdbId]: 0.1 }),
        ],
        candidates: [...shows, even, split],
        opinions: [...loved.keys()].flatMap((titleId) => [
          { titleId, viewerId: 1, opinion: 'favourite' as const },
          ...[2, 3].map((viewerId) => ({ titleId, viewerId, opinion: 'interested' as const })),
        ]),
        lovedByOne: loved,
      }),
      today,
    );
    const row = ids(rows, 'for-us-series');
    expect(params.loved_by_one_ranks.map((rank) => row[rank - 1])).toEqual([even.imdbId, split.imdbId]);
    expect(ids(rows, 'for-us-movie')).toEqual([]);
  });

  it('cools as any title does, and one that cools leaves the row without it', () => {
    const one = lovedIds[0]!;
    const alone = { ...given, lovedByOne: new Map([[one, { by: [1], wanted: [2] }]]) };
    const impressions = Array.from({ length: params.cooldown_after_days }, (_, day) => ({
      titleId: one,
      rowId: 'for-us-movie',
      shownOn: `2026-06-${String(day + 1).padStart(2, '0')}`,
    }));
    expect(ids(assembleRows(alone, today), 'for-us-movie')).toContain(one);
    expect(ids(assembleRows({ ...alone, impressions }, today), 'for-us-movie')).not.toContain(one);
  });

  it('is kept out by `never`, "not for us", no release at home and the floors', () => {
    const [never, forUs, unreleased, poor] = lovedIds;
    const rows = assembleRows(
      {
        ...given,
        lovedByOne: new Map(lovedIds.slice(0, 4).map((titleId) => [titleId, { by: [1], wanted: [2] }])),
        candidates: [
          ...films,
          ...theirs.map((candidate) =>
            candidate.imdbId === unreleased
              ? { ...candidate, releaseDate: '2027-01-01' }
              : candidate.imdbId === poor
                ? { ...candidate, rating: { averageRating: 3, voteCount: 50_000 } }
                : candidate,
          ),
        ],
        never: new Map([[2, new Set([never!])]]),
        dismissals: [{ titleId: forUs!, viewerId: null }],
      },
      today,
    );
    expect(ids(rows, 'for-us-movie').filter((titleId) => lovedIds.includes(titleId))).toEqual([]);
  });

  it('says who loves it and who would see it', () => {
    const item = assembleRows(given, today)[0]!.items[7]!;
    const names = new Map([[1, 'Alex'], [2, 'Sam'], [3, 'Kim']]);
    const said = (loved: NonNullable<RowItem['loved']>) => reason('for-us-movie', { ...item, loved }, new Map(), new Map(), new Map([[item.titleId, 'A pick']]), new Map(), names);
    expect(said({ by: [1], wanted: [2] })).toBe('Alex loves this, and Sam wants to see it.');
    expect(said({ by: [1, 3], wanted: [2] })).toBe('Alex and Kim love this, and Sam wants to see it.');
    expect(said({ by: [1], wanted: [2, 3] })).toBe('Alex loves this, and Sam and Kim want to see it.');
  });
});
