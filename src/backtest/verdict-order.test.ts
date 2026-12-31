import { describe, expect, it } from 'vitest';
import type { Ranker } from './baselines.js';
import type { Data } from './run.js';
import { day, inputs, viewers } from './test-history.js';
import { latestVerdicts, verdictOrderOf, verdictReport } from './verdict-order.js';

const date = day(31);
const candidates = Array.from({ length: 30 }, (_, index) => `c${String(index).padStart(2, '0')}`);

function data(viewerCount: number): Data {
  const history = inputs(6, viewerCount);
  const all = [...history.titles.map((title) => title.titleId), ...candidates];
  return {
    inputs: history,
    vectors: new Map(all.map((titleId, index) => [titleId, Float32Array.of(1, index % 7)])),
    ratings: new Map(all.map((titleId, index) => [titleId, { averageRating: 7, voteCount: 5000 + index }])),
    means: { movie: 7, series: 7 },
    links: [],
    credits: [],
    titles: all.map((imdbId) => ({ imdbId, type: 'movie' as const, name: imdbId, releaseDate: '2015-01-01', homeReleaseDate: null })),
  };
}

const given = (titleId: string, verdict: 'yes' | 'maybe' | 'no' | 'unknown' | 'seen', viewerId = 1, on = 1) => ({
  viewerId,
  titleId,
  verdict,
  answeredAt: day(on),
});
// Ranks the pool by id, so c00 comes first
const byId: Ranker = { name: 'spy', rank: (input) => [...input.pool].sort() };

describe('the verdicts’ order in the backtest', () => {
  it('takes each title’s latest verdict of the viewer, and leaves out “don’t know it”', () => {
    const found = latestVerdicts(
      [given('c01', 'no', 1, 2), given('c01', 'yes', 1, 1), given('c02', 'unknown'), given('c03', 'yes', 2)],
      1,
    );
    expect([...found]).toEqual([['c01', 'no']]);
  });

  it('leaves out one answered as seen, whatever was said of it before', () => {
    expect([...latestVerdicts([given('c01', 'yes', 1, 1), given('c01', 'seen', 1, 2)], 1)]).toEqual([]);
  });

  it('counts the share of pairs in the right order', () => {
    // 4 yes, 1 maybe, 3 no; one no is ranked above two yes
    const list = [
      ...['c00', 'c02', 'c04', 'c05'].map((id) => given(id, 'yes')),
      given('c06', 'maybe'),
      ...['c03', 'c07', 'c08'].map((id) => given(id, 'no')),
    ];
    const found = verdictOrderOf(data(2), viewers[0]!, list, date, byId);
    expect(found.counts).toEqual({ yes: 4, maybe: 1, no: 3 });
    expect(found.yesNo).toEqual({ share: 10 / 12, pairs: 12 });
    // 12 yes/no, 4 yes/maybe and 3 maybe/no
    expect(found.all).toEqual({ share: (10 + 4 + 2) / 19, pairs: 19 });
  });

  it('ranks a judged title the viewer has since watched, without reading the watch', () => {
    const made = data(1);
    const list = [given('f01', 'yes'), given('c01', 'no')];
    const seen: Set<string>[] = [];
    const spy: Ranker = { name: 'spy', rank: (input) => (seen.push(new Set(input.pool)), [...input.pool]) };
    verdictOrderOf(made, viewers[0]!, list, date, spy);
    expect([...seen[0]!]).toEqual(expect.arrayContaining(['f01', 'c01']));
    expect(seen[0]!.has('f02')).toBe(false);
  });

  it('says so without data, with one viewer and with two', () => {
    expect(verdictReport(data(2), [], { date })).toBe('Verdicts on the rows: no data');
    for (const count of [1, 2]) {
      const report = verdictReport(data(count), [given('c01', 'yes'), given('c02', 'no')], { anonymise: true, date });
      expect(report).toContain('viewer-1: 1 yes, 0 maybe, 1 no; yes over no no data (1 pairs, 10 needed)');
      expect(report.split('\n')).toHaveLength(count + 1);
      expect(report).not.toContain('c01');
    }
  });
});
