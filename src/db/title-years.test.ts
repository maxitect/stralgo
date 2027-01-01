import { beforeEach, describe, expect, it } from 'vitest';
import { readTitleCards } from './opinions.js';
import { titles, titleYears } from './schema/index.js';
import { useTestDb } from './test-db.js';
import { spanOf } from './title-years.js';

const db = useTestDb();

beforeEach(async () => {
  await db.insert(titles).values([
    { imdbId: 'tt9900001', type: 'series', name: 'Running', releaseDate: '2024-03-01' },
    { imdbId: 'tt9900002', type: 'series', name: 'Ended', releaseDate: '2001-03-01' },
    // TMDB's entry has the first half alone, and IMDb's years cover the gap and the second
    { imdbId: 'tt9900003', type: 'series', name: 'Revived', releaseDate: '2011-10-31' },
    { imdbId: 'tt9900004', type: 'movie', name: 'Film', releaseDate: '2017-05-05' },
    { imdbId: 'tt9900005', type: 'series', name: 'Unknown', releaseDate: '1999-01-01' },
  ]);
  await db.insert(titleYears).values([
    { titleId: 'tt9900001', startYear: 2024, endYear: null },
    { titleId: 'tt9900002', startYear: 2001, endYear: 2006 },
    { titleId: 'tt9900003', startYear: 2011, endYear: 2023 },
    { titleId: 'tt9900004', startYear: 2016, endYear: 2018 },
  ]);
});

describe('the span a title says', () => {
  it('is its whole run for a series, and its release year for a film', async () => {
    const cards = await readTitleCards(db, ['tt9900001', 'tt9900002', 'tt9900003', 'tt9900004', 'tt9900005']);
    expect(Object.fromEntries([...cards.values()].map(({ name, year }) => [name, year]))).toEqual({
      Running: '2024–',
      Ended: '2001–2006',
      Revived: '2011–2023',
      Film: '2017',
      Unknown: '1999',
    });
  });

  it('is one year where the series began and ended in it', () => {
    expect(spanOf({ startYear: 2019, endYear: 2019 })).toBe('2019');
  });

  it('says no year still to come', () => {
    expect(spanOf({ startYear: 2005, endYear: 2027 }, 2026)).toBe('2005–');
    expect(spanOf({ startYear: 2005, endYear: 2027 }, 2027)).toBe('2005–2027');
  });

  it('takes no end before its start', async () => {
    await expect(db.insert(titleYears).values({ titleId: 'tt9900005', startYear: 2000, endYear: 1999 })).rejects.toThrow();
  });
});
