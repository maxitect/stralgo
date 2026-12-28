import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { LearnedOf } from '../engine/learned.js';
import { params } from '../engine/params.js';
import { learnedPeople } from '../engine/people.js';
import { household } from '../jobs/rebuild.js';
import type { RankerInput } from './baselines.js';
import { backtest, rankerInput, rankers, totalsOf } from './run.js';
import { day, filmId, inputs } from './test-history.js';

function data(viewerCount = 2, filmCount = 20) {
  const history = inputs(filmCount, viewerCount);
  const all = [...history.titles.map((title) => title.titleId), 'c1', 'c2', 'c3'];
  return {
    inputs: history,
    // f20 has no vector, c3 no rating
    vectors: new Map(all.filter((titleId) => titleId !== 'f20').map((titleId) => [titleId, Float32Array.of(1)])),
    ratings: new Map(
      all.filter((titleId) => titleId !== 'c3').map((id) => [id, { averageRating: 7, voteCount: 5000 }]),
    ),
    means: { movie: 7, series: 7 },
    // A visible title leads to two hidden ones, and a hidden one to a candidate
    links: [
      { seedTitleId: 'f01', titleId: 'f10' },
      { seedTitleId: 'f02', titleId: 'f10' },
      { seedTitleId: 'f01', titleId: 'f06' },
      { seedTitleId: 'f07', titleId: 'c1' },
    ],
    credits: [] as RankerInput['credits'],
    titles: all.map((imdbId) => ({
      imdbId,
      type: 'movie' as const,
      name: `Name of ${imdbId}`,
      releaseDate: '2015-01-01' as string,
      homeReleaseDate: null as string | null,
    })),
  };
}

const tables = (report: string) => report.split('\n\n');
const date = day(25);
let folder: string | undefined;
afterEach(() => folder && rmSync(folder, { recursive: true, force: true }));

describe('backtest', () => {
  it('prints one table for one viewer and two for two, under their slugs', () => {
    expect(tables(backtest(data(1), { date }))).toHaveLength(1);
    const [first, second] = tables(backtest(data(), { date }));
    expect(first).toMatch(/^alex: hidden 15, pool 16, hidden outside the pool 1, hidden removed by /);
    expect(second).toMatch(/^sam: /);
    // Every vector is the same, so the engine's ties stay in id order: f06 to f10 are in its first 100
    expect(first).toMatch(/^engine +14\/15 0\.933 /m);
    // f06 and f10 are ranked; 13 unranked give a median rank of one past the pool
    expect(first).toMatch(/^tmdb_recommendations +2\/15 0\.133 +17$/m);
  });

  it('shows a ranker nothing from the cutoff on, and passes the cutoff as today', () => {
    const seen: RankerInput[] = [];
    backtest(data(1), { date, rankers: [{ name: 'spy', rank: (input) => (seen.push(input), []) }] });

    const [input] = seen;
    const before = [1, 2, 3, 4, 5].map(filmId);
    expect(input!.today).toEqual(day(6));
    expect(input!.visible.titles.map((title) => title.titleId)).toEqual(before);
    expect(input!.profile.exemplars.map((exemplar) => exemplar.titleId).sort()).toEqual(before);
    expect(input!.links.map((link) => link.seedTitleId)).toEqual(['f01', 'f02', 'f01']);
    expect([...input!.pool].filter((titleId) => before.includes(titleId))).toEqual([]);
    expect([...input!.library.keys()]).toEqual(before);
  });

  /** The order the engine ranker gives, every vector being the same, so that taste cannot tell candidates apart. */
  const engineOrder = (made: ReturnType<typeof data>) => {
    const [engine] = rankers;
    let order: string[] = [];
    const rank = (input: RankerInput) => (order = engine!.rank!(input));
    backtest(made, { date, rankers: [{ ...engine!, rank }] });
    return order;
  };

  it('ranks by the viewer score, where quality decides between equal tastes', () => {
    const made = data(1);
    made.ratings.set('c2', { averageRating: 9, voteCount: 5000 });
    expect(engineOrder(made)[0]).toBe('c2');
  });

  it('counts freshness at the cutoff, not at the date of the run', () => {
    const made = data(1);
    // c1 is rated higher. c2 is fully fresh at the cutoff, by more than that makes up, and much less so a year on
    made.ratings.set('c1', { averageRating: 10, voteCount: 5000 });
    const fresh = made.titles.find((title) => title.imdbId === 'c2')!;
    fresh.releaseDate = fresh.homeReleaseDate = '2025-12-01';
    const order = engineOrder(made);
    expect(order.indexOf('c2')).toBeLessThan(order.indexOf('c1'));
  });

  it('learns nothing about a person from a hidden title', () => {
    const credit = (titleId: string, personId: number) => ({
      titleId,
      personId,
      role: 'director' as const,
      billingOrder: null,
    });
    const made = data(1);
    // Person 1 is in one visible and one hidden title, person 2 in two visible ones
    made.credits.push(credit('f05', 1), credit('f06', 1), credit('f04', 2), credit('f05', 2));
    const found: number[] = [];
    const rank = ({ profile, credits }: RankerInput) => {
      found.push(...learnedPeople(profile, credits).map((person) => person.personId));
      return [];
    };
    backtest(made, { date, rankers: [{ name: 'spy', rank }] });

    expect(found).toEqual([2]);
  });

  /** f06 too few votes, f07 rated below the floor, f08 not out at the cutoff, f09 out only at home, c1 too few votes */
  const withIneligible = (viewerCount = 2) => {
    const made = data(viewerCount);
    made.ratings.set('f06', { averageRating: 7, voteCount: 999 });
    made.ratings.set('f07', { averageRating: 2, voteCount: 50_000 });
    made.ratings.set('c1', { averageRating: 7, voteCount: 999 });
    for (const title of made.titles) {
      if (title.imdbId === 'f08' || title.imdbId === 'f09') title.releaseDate = '2025-12-01';
    }
    made.titles.find((title) => title.imdbId === 'f09')!.homeReleaseDate = '2026-01-01';
    return made;
  };

  it.each([1, 2])('counts the hidden titles each rule removes, with %i viewers', (viewerCount) => {
    for (const report of tables(backtest(withIneligible(viewerCount), { date }))) {
      // f20 has a rating and a date, so no rule removes it, though it is outside the pool
      expect(report.split('\n')[0]).toContain(
        'hidden removed by library 0, dismissed 0, never 0, not_watchable 1, quality_floor 1, min_votes 1',
      );
    }
  });

  it('gives an engine ranker only the eligible candidates, and a baseline all of them', () => {
    const pools: string[][] = [];
    const rank = ({ pool }: RankerInput) => (pools.push([...pool]), [...pool]);
    backtest(withIneligible(1), { date, rankers: [{ name: 'engine', engine: true, rank }, { name: 'baseline', rank }] });

    const [engine, baseline] = pools;
    expect(baseline).toEqual(expect.arrayContaining(['c1', 'f06', 'f07', 'f08', 'f09']));
    expect(baseline!.filter((titleId) => !engine!.includes(titleId))).toEqual(['c1', 'f06', 'f07', 'f08']);
  });

  it('leaves the baseline rows as they are', () => {
    const made = withIneligible(1);
    const rows = (report: string) => report.split('\n').slice(2);
    const baselines = rankers.filter((ranker) => !ranker.engine);
    const alone = rows(backtest(made, { date, rankers: baselines }));
    expect(rows(backtest(made, { date })).filter((row) => !row.startsWith('engine'))).toEqual(alone);
  });

  it('runs several rankers side by side', () => {
    const report = backtest(data(1), {
      date,
      rankers: [...rankers, { name: 'all', rank: ({ pool }) => [...pool] }],
    });
    expect(report).toMatch(/^all +14\/15 0\.933 /m);
  });

  it('reports how alike the top ten are before and after the re-rank', () => {
    expect(backtest(data(1), { date })).toContain(
      'engine top 10, mean pairwise cosine: 1.000 before the re-rank, 1.000 after',
    );
  });

  it('replaces the slugs with viewer numbers', () => {
    const report = backtest(data(), { date, anonymise: true });
    expect(report).toMatch(/^viewer-1: /);
    expect(report).toContain('\n\nviewer-2: ');
    expect(report).not.toMatch(/alex|sam/i);
  });

  it('names no title, and writes a file only when asked for detail', () => {
    folder = mkdtempSync(join(tmpdir(), 'backtest-'));
    const detailDir = join(folder, 'backtest');
    const plain = backtest(data(), { date });
    expect(existsSync(detailDir)).toBe(false);

    const detailed = backtest(data(), { date, detailDir });

    expect(detailed).toBe(plain);
    expect(plain).not.toMatch(/Name of|\b[fc]\d/);
    const written = readFileSync(join(detailDir, '2026-01-25.md'), 'utf8');
    expect(written).toContain('## alex');
    expect(written).toContain('## sam');
    expect(written).toContain('| Name of f10 | 7 | 7 | 7 | 7 | 7 | 7 | 7 | 1 |');
    expect(written).toContain('| Name of f20 | unranked | unranked | unranked | unranked | unranked | unranked | unranked | unranked |');
  });

  it('refuses a viewer with fewer than 15 finished titles, naming them and the count', () => {
    expect(() => backtest(data(2, 14), { date, anonymise: true })).toThrow('viewer-1 has 14 finished titles');
  });
});

describe('the learned part', () => {
  const throws: LearnedOf = () => {
    throw new Error('the learner was called');
  };
  const made = data();
  const [viewer] = made.inputs.viewers;
  const totals = () => totalsOf(rankerInput(made, viewer!, made.inputs, date), undefined, undefined, throws);
  const viewers = () =>
    household(
      {
        inputs: made.inputs,
        types: new Map(made.titles.map((title) => [title.imdbId, title.type])),
        vectors: made.vectors,
        credits: made.credits,
        favourites: [],
        tastes: { less: [], concepts: [], byConcept: new Map() },
        eligibleIds: () => ['c1', 'c2'],
        learnedOf: throws,
      },
      date,
    );

  it('calls no learner while `w_learned` is 0', () => {
    expect(totals).not.toThrow();
    expect(viewers().map((one) => one.learned)).toEqual([undefined, undefined]);
  });

  it('calls it once the part weighs something', () => {
    Object.assign(params, { w_learned: 0.2 });
    try {
      expect(totals).toThrow('the learner was called');
      expect(viewers).toThrow('the learner was called');
    } finally {
      Object.assign(params, { w_learned: 0 });
    }
  });
});
