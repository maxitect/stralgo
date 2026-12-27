import { describe, expect, it } from 'vitest';
import { isNew } from '../engine/curator.js';
import { score, type Scored, scoreLines } from './curator-score.js';

const day = '2027-01-03';
const film = (homeReleaseDate: string | null, change: Partial<Scored['picks'][number]> = {}) => ({
  outcome: 'valid' as const,
  type: 'movie' as const,
  releaseDate: '2026-12-01',
  homeReleaseDate,
  known: false,
  ...change,
});

describe('the score of a run', () => {
  it('counts what was worked out by hand', () => {
    const run: Scored = {
      day,
      searches: 14,
      failed: false,
      picks: [
        film('2027-01-03'),
        film('2026-10-05'),
        film('2026-10-04', { known: true }),
        // Not at home yet, so not new
        film('2027-01-04'),
        film('2026-12-20', { outcome: 'engaged', known: true }),
        film(null, { outcome: 'unresolved' }),
        film(null, { outcome: 'engaged' }),
        film(null, { type: 'series', releaseDate: '2026-12-28' }),
      ],
    };
    expect(score([run])).toEqual({
      runs: 1,
      failed: 0,
      picks: 8,
      valid: 5,
      fresh: 3,
      known: 1,
      rejected: { engaged: 2, unresolved: 1 },
      searches: 14,
    });
    expect(scoreLines(score([run]))).toEqual([
      'runs: 1, 0 failed',
      'valid picks: 5 of 8 (63%)',
      'rejected: 2 engaged, 1 unresolved',
      'new at home within 90 days, of the valid: 3 of 5 (60%)',
      'already in the catalogue, of the valid: 1 of 5 (20%)',
      'searches: 14',
    ]);
    // A run that failed before its picks were checked still counts
    expect(score([run, { day, searches: 2, failed: true, picks: [] }])).toMatchObject({ runs: 2, failed: 1, picks: 8, searches: 16 });
  });

  it('has no share without a pick', () => {
    expect(scoreLines(score([{ day, searches: 0, failed: true, picks: [] }]))[1]).toBe('valid picks: no data');
  });

  it('dates a film with no home release by the end of its window, and takes one with no date as not new', () => {
    expect(isNew({ type: 'movie', releaseDate: null, homeReleaseDate: null }, day)).toBe(false);
    expect(isNew({ type: 'movie', releaseDate: '2027-01-01', homeReleaseDate: null }, day)).toBe(false);
  });
});
