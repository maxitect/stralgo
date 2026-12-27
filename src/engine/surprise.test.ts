import { describe, expect, it } from 'vitest';
import type { Candidate } from './eligibility.js';
import { params } from './params.js';
import { peopleAffinity, viewerPeople } from './people.js';
import { assembleRows, reason, type Row, type RowsInput, type RowViewer } from './rows.js';
import { surpriseSpell } from './surprise.js';
import { neverTitles, viewerConcepts } from './tastes.js';

const id = (n: number) => `tt${String(n).padStart(7, '0')}`;
const DAY_MS = 86_400_000;
const start = Date.parse('2026-06-01T00:00:00Z');
const days = Array.from({ length: 63 }, (_, index) => new Date(start + index * DAY_MS));

const [LIKED, HELD, SECOND] = [900, 1, 2];
const names = new Map([[id(LIKED), 'Liked Film']]);

const film = (n: number, over: Partial<Candidate> = {}): Candidate => ({
  imdbId: id(n),
  type: 'movie',
  releaseDate: '2015-01-01',
  homeReleaseDate: null,
  rating: { averageRating: 8, voteCount: 50_000 },
  ...over,
});

// Sixty ordinary films for the line, and two of a `less` concept that fit better than any of them, by less than
// the answer takes
const plain = Array.from({ length: 60 }, (_, index) => film(100 + index));
const candidates = [film(HELD), film(SECOND), ...plain];
const horror = new Map([['horror', new Set([id(HELD), id(SECOND), id(LIKED)])]]);

type Over = { taste?: Record<number, number>; answer?: 'love' | 'less' | 'never' };

function viewer(n: number, slug: string, { taste = {}, answer }: Over = {}): RowViewer {
  return {
    id: n,
    slug,
    taste: new Map(
      candidates.map(({ imdbId }, index) => {
        const given = taste[Number(imdbId.slice(2))];
        const value = given ?? 0.97 - index / 10_000;
        return [imdbId, { taste: value, exemplars: [{ titleId: id(LIKED), share: 0.5 }] }];
      }),
    ),
    clusters: { movie: [], series: [], mixed: [] },
    people: new Map(),
    concepts: viewerConcepts(answer ? [{ concept: 'horror', answer }] : [], horror),
  };
}

const fits = { [HELD]: 0.975, [SECOND]: 0.974 };
// Every ordinary film at one taste
const all = (taste: number) => Object.fromEntries(plain.map(({ imdbId }) => [Number(imdbId.slice(2)), taste]));
const alex = (over: Over = {}) => viewer(1, 'alex', { taste: fits, answer: 'less', ...over });
const sam = (over: Over = {}) => viewer(2, 'sam', { taste: fits, ...over });

const input = (over: Partial<RowsInput> = {}): RowsInput => ({
  viewers: [alex()],
  candidates,
  titles: [],
  vectors: new Map(),
  library: new Map(),
  dismissals: [],
  seenElsewhere: [],
  never: new Map(),
  opinions: [],
  picks: [],
  recentPicks: [],
  poolMeans: { movie: 6.3 },
  impressions: [],
  ...over,
});

const surprises = (rows: Row[]) =>
  rows.flatMap(({ rowId, items }) => items.flatMap((item) => (item.surprise ? [{ rowId, ...item }] : [])));
const inSpell = (audience: string) => days.find((day) => surpriseSpell(audience, day) !== undefined)!;
const titlesOf = (rows: Row[], rowId: string) => rows.find((row) => row.rowId === rowId)!.items.map((item) => item.titleId);

describe('a surprise', () => {
  const date = inSpell('for-alex');
  const rows = () => assembleRows(input(), date);

  it('lets one title a `less` holds back into the top of the row, and names what it is close to', () => {
    const [found, ...others] = surprises(rows());

    expect(others).toEqual([]);
    expect(found).toMatchObject({ rowId: 'for-alex-movie', titleId: id(HELD), surprise: id(LIKED) });
    expect(titlesOf(rows(), 'for-alex-movie').indexOf(id(HELD))).toBeLessThan(params.cap_top_n);
    expect(titlesOf(rows(), 'for-alex-movie')).not.toContain(id(SECOND));
    expect(reason(found!.rowId, found!, names)).toBe('Not your usual, but close to Liked Film');
  });

  it('shows in one spell of each period alone, and never the same title unnamed', () => {
    const shown = days.map((day) => assembleRows(input(), day));
    const on = shown.filter((day) => surprises(day).length);

    expect(on).toHaveLength((days.length / params.surprise_period_days) * params.surprise_days);
    for (const day of shown) {
      expect(surprises(day).length).toBeLessThanOrEqual(1);
      const held = titlesOf(day, 'for-alex-movie').filter((titleId) => [id(HELD), id(SECOND)].includes(titleId));
      expect(held).toEqual(surprises(day).map((item) => item.titleId));
    }
  });

  it('does not bring back a title an earlier spell showed', () => {
    const shownOn = new Date(Date.parse(surpriseSpell('for-alex', date)!) - DAY_MS).toISOString().slice(0, 10);
    const impressions = [{ titleId: id(HELD), rowId: 'for-alex-movie', shownOn }];

    expect(surprises(assembleRows(input({ impressions }), date))).toMatchObject([{ titleId: id(SECOND) }]);
  });

  it('holds to the title its spell has shown, and takes no other once that one is opened', () => {
    const since = surpriseSpell('for-alex', date)!;
    const next = new Date(Date.parse(since) + 2 * DAY_MS);
    const impressions = [{ titleId: id(SECOND), rowId: 'for-alex-movie', shownOn: since }];

    expect(surprises(assembleRows(input({ impressions }), next))).toMatchObject([{ titleId: id(SECOND) }]);
    const library = new Map([[id(SECOND), 'watched' as const]]);
    expect(surprises(assembleRows(input({ impressions, library }), next))).toEqual([]);
  });

  it('takes no other on the day its title is answered, when the rows are rebuilt', () => {
    const shownOn = date.toISOString().slice(0, 10);
    const impressions = [{ titleId: id(HELD), rowId: 'for-alex-movie', shownOn }];
    const opinions = [{ titleId: id(HELD), viewerId: 1, opinion: 'liked' as const }];

    expect(surprises(assembleRows(input({ impressions }), date))).toMatchObject([{ titleId: id(HELD) }]);
    expect(surprises(assembleRows(input({ impressions, opinions }), date))).toEqual([]);
  });

  it.each([
    [
      'is not close enough',
      // It would be in the row without the answer, as the others fit less well still
      input({ viewers: [alex({ taste: { ...all(0.935), [HELD]: 0.94, [SECOND]: 0.94 } })] }),
    ],
    [
      'is not rated well enough',
      // So is every other, so that the rating does not put it behind them
      input({
        candidates: candidates.map((one) => ({ ...one, rating: { averageRating: 6.8, voteCount: 50_000 } })),
      }),
    ],
    [
      'would not be in the row without the answer either',
      // Every other film fits better still, so that closeness alone is not enough
      input({
        viewers: [alex({ taste: { ...all(0.999), [HELD]: 0.96, [SECOND]: 0.96 } })],
      }),
    ],
  ])('passes over a title that %s', (_, given) => {
    expect(surprises(assembleRows(given, date))).toEqual([]);
  });

  it('lets nothing of a `never` through', () => {
    const never = neverTitles([], [{ viewerId: 1, concept: 'horror' }], [], horror);
    for (const day of days) {
      const found = assembleRows(input({ viewers: [alex({ answer: 'never' })], never }), day);
      const placed = found.flatMap((row) => row.items.map((item) => item.titleId));
      expect(placed.filter((titleId) => horror.get('horror')!.has(titleId))).toEqual([]);
    }
  });

  it('comes from a `less` person too', () => {
    const credits = [HELD, LIKED].map((n) => ({ titleId: id(n), personId: 7, role: 'director' as const, billingOrder: null }));
    const profile = { exemplars: [], antiExemplars: [] };
    const people = viewerPeople(peopleAffinity(profile, credits, [], [{ personId: 7 }]), credits);
    const held = { ...alex({ answer: 'love', taste: { [HELD]: 1 } }), concepts: undefined, people };

    expect(surprises(assembleRows(input({ viewers: [held] }), date))).toMatchObject([{ titleId: id(HELD) }]);
  });

  const shared = inSpell('for-us');

  it('reads the rank of a title where taste is on another scale', () => {
    const ranked = (rank: number) => {
      const own = alex();
      // The scaled values say nothing of how close to the top of the pool a title is
      return { ...own, taste: new Map([...own.taste].map(([titleId, match]) => [titleId, { ...match, taste: 0.5, rank }])) };
    };
    const shown = (rank: number) => days.some((date) => surprises(assembleRows(input({ viewers: [ranked(rank)] }), date)).length);
    expect(shown(params.surprise_min_taste)).toBe(true);
    expect(shown(params.surprise_min_taste - 0.01)).toBe(false);
  });

  it('needs the other viewer in a shared row as any title does', () => {
    const low = sam({ taste: { [HELD]: 0.1, [SECOND]: 0.1 } });
    const forUs = (viewers: RowViewer[]) =>
      surprises(assembleRows(input({ viewers }), shared)).filter((item) => item.rowId.startsWith('for-us-'));

    expect(forUs([alex(), sam()])).toMatchObject([{ rowId: 'for-us-movie', titleId: id(HELD), surprise: id(LIKED) }]);
    expect(forUs([alex(), low])).toEqual([]);
  });

  it('is close to a title that the viewer who holds it back liked', () => {
    const theirs = 901;
    const closeTo = (one: RowViewer, titleId: number) => ({
      ...one,
      taste: new Map([...one.taste].map(([key, match]) => [key, { ...match, exemplars: [{ titleId: id(titleId), share: 0.5 }] }])),
    });
    // Alex liked a film of the concept, but it is Sam who asked for less of it
    const viewers = [alex({ answer: undefined }), closeTo(sam({ answer: 'less' }), theirs)];
    const found = surprises(assembleRows(input({ viewers }), shared)).filter((item) => item.rowId.startsWith('for-us-'));

    expect(found).toMatchObject([{ titleId: id(HELD), surprise: id(theirs) }]);
  });

  it('is at most one in the shared rows and one in each viewer’s', () => {
    for (const day of days) {
      const found = surprises(assembleRows(input({ viewers: [alex(), sam({ answer: 'less' })] }), day));
      for (const audience of ['for-us-', 'for-alex-', 'for-sam-']) {
        expect(found.filter((item) => item.rowId.startsWith(audience)).length).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('a loved concept in a row', () => {
  const date = days[0]!;
  const loved = (taste: number) => viewer(1, 'alex', { taste: { [HELD]: taste, [SECOND]: 0.1 }, answer: 'love' });
  // Without the concept, 0.96 falls just short of the line
  const item = (taste: number) =>
    assembleRows(input({ viewers: [loved(taste)] }), date)
      .flatMap((row) => row.items)
      .find((found) => found.titleId === id(HELD))!;

  it('is named where it is what puts the title there', () => {
    expect(reason('for-alex-movie', item(0.96), names)).toBe('Because you love Horror');
  });

  it('is not named where taste already explains the title', () => {
    expect(item(1).concept).toBeUndefined();
    expect(reason('for-alex-movie', item(1), names)).toBe('Because you liked Liked Film');
  });
});
