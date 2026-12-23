import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { RankerInput } from './baselines.js';
import { backtest, rankers } from './run.js';
import { day, filmId, inputs } from './test-history.js';

function data(viewerCount = 2, filmCount = 20) {
  const history = inputs(filmCount, viewerCount);
  const all = [...history.titles.map((title) => title.titleId), 'c1', 'c2', 'c3'];
  return {
    inputs: history,
    // f20 has no vector, c3 no rating
    vectors: new Map(all.filter((titleId) => titleId !== 'f20').map((titleId) => [titleId, Float32Array.of(1)])),
    ratings: new Map(all.filter((titleId) => titleId !== 'c3').map((id) => [id, { averageRating: 7, voteCount: 10 }])),
    means: { movie: 7, series: 7 },
    // A visible title leads to two hidden ones, and a hidden one to a candidate
    links: [
      { seedTitleId: 'f01', titleId: 'f10' },
      { seedTitleId: 'f02', titleId: 'f10' },
      { seedTitleId: 'f01', titleId: 'f06' },
      { seedTitleId: 'f07', titleId: 'c1' },
    ],
    titles: all.map((imdbId) => ({ imdbId, type: 'movie' as const, name: `Name of ${imdbId}`, popularity: 1 })),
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
    expect(first).toMatch(/^alex: hidden 15, pool 16, hidden outside the pool 1\n/);
    expect(second).toMatch(/^sam: /);
    expect(first).toMatch(/^engine +n\/a +n\/a$/m);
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
  });

  it('runs several rankers side by side', () => {
    const report = backtest(data(1), {
      date,
      rankers: [...rankers, { name: 'all', rank: ({ pool }) => [...pool] }],
    });
    expect(report).toMatch(/^all +14\/15 0\.933 /m);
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
    expect(written).toContain('| Name of f10 | n/a | 7 | 7 | 1 |');
    expect(written).toContain('| Name of f20 | n/a | unranked | unranked | unranked |');
  });

  it('refuses a viewer with fewer than 15 finished titles, naming them and the count', () => {
    expect(() => backtest(data(2, 14), { date, anonymise: true })).toThrow('viewer-1 has 14 finished titles');
  });
});
