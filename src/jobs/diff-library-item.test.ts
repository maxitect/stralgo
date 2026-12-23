import { describe, expect, it } from 'vitest';
import { diffLibraryItem } from './diff-library-item.js';

const row = {
  titleId: 'tt9900001',
  name: 'The Amber Lighthouse',
  stremioType: 'movie',
  removed: false,
  temp: false,
  ctime: new Date('2026-11-03T20:00:00Z'),
  mtime: new Date('2026-11-13T20:00:00Z'),
  lastWatched: null,
  timeWatched: 0,
  timeOffset: 0,
  duration: 6600000,
  overallTimeWatched: 0,
  timesWatched: 0,
  flaggedWatched: 0,
  videoId: null,
  watched: null,
};

const later = new Date('2026-12-20T20:00:00Z');

describe('diffLibraryItem', () => {
  it('is due for a new item', () => {
    expect(diffLibraryItem(undefined, row)).toBe(true);
  });

  it('is not due for an equal item, dates compared by value', () => {
    expect(diffLibraryItem(row, { ...row, ctime: new Date(row.ctime) })).toBe(false);
  });

  it('ignores a change of mtime alone', () => {
    expect(diffLibraryItem(row, { ...row, mtime: later })).toBe(false);
  });

  it.each([
    { name: 'Another name' },
    { stremioType: 'series' },
    { removed: true },
    { temp: true },
    { ctime: null },
    { lastWatched: later },
    { timeWatched: 1 },
    { timeOffset: 1 },
    { duration: 1 },
    { overallTimeWatched: 1 },
    { timesWatched: 1 },
    { flaggedWatched: 1 },
    { videoId: 'tt9900001' },
    { watched: 'tt9900001:1:eJwDAAAAAAE=' },
  ])('is due when %o changes', (change) => {
    expect(diffLibraryItem(row, { ...row, ...change })).toBe(true);
  });
});
