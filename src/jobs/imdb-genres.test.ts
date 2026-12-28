import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { asc } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { titleImdbGenres, titles, titleYears } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { imdbGenres } from './imdb-genres.js';

const db = useTestDb();

const HEADER = 'tconst\ttitleType\tprimaryTitle\toriginalTitle\tisAdult\tstartYear\tendYear\truntimeMinutes\tgenres';
const row = (id: string, genres: string) => `${id}\ttvSeries\tA title\tA title\t0\t2020\t\\N\t45\t${genres}`;
const file =
  (...rows: string[]) =>
  () =>
    Promise.resolve(Readable.from([gzipSync([HEADER, ...rows, ''].join('\n'))]));
const held = () => db.select().from(titleImdbGenres).orderBy(asc(titleImdbGenres.titleId), asc(titleImdbGenres.genre));

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await db.insert(titles).values(['tt1', 'tt2'].map((imdbId) => ({ imdbId, type: 'series' as const, name: imdbId })));
});

describe('imdb-genres', () => {
  it('stores the genres of the catalogue’s titles alone, writes nothing again, and follows a change', async () => {
    const first = file(row('tt1', 'Drama,Horror'), row('tt2', '\\N'), row('tt9', 'Comedy'));
    // Two genres, and the years of both series
    expect(await imdbGenres(first)).toEqual({ rowsRead: 2, rowsWritten: 4, rowsSkipped: 0 });
    expect(await held()).toEqual([
      { titleId: 'tt1', genre: 'Drama' },
      { titleId: 'tt1', genre: 'Horror' },
    ]);
    expect(await imdbGenres(first)).toMatchObject({ rowsWritten: 0 });
    expect(await imdbGenres(file(row('tt1', 'Horror'), row('tt2', 'Romance')))).toMatchObject({ rowsWritten: 2 });
    expect(await held()).toEqual([
      { titleId: 'tt1', genre: 'Horror' },
      { titleId: 'tt2', genre: 'Romance' },
    ]);
  });

  it('stores the years of a series, and follows a change', async () => {
    const dated = (id: string, type: string, start: string, end: string) =>
      `${id}\t${type}\tA title\tA title\t0\t${start}\t${end}\t45\tDrama`;
    const years = () => db.select().from(titleYears).orderBy(asc(titleYears.titleId));
    await imdbGenres(file(dated('tt1', 'tvSeries', '2011', '\\N'), dated('tt2', 'tvMiniSeries', '2020', '\\N')));
    expect(await years()).toEqual([
      { titleId: 'tt1', startYear: 2011, endYear: null },
      { titleId: 'tt2', startYear: 2020, endYear: 2020 },
    ]);
    // A film's row and a series with no start give no years
    await imdbGenres(file(dated('tt1', 'tvSeries', '2011', '2023'), dated('tt2', 'movie', '2020', '\\N')));
    expect(await years()).toEqual([{ titleId: 'tt1', startYear: 2011, endYear: 2023 }]);
  });

  it('leaves the table as it was after a bad file', async () => {
    await imdbGenres(file(row('tt1', 'Horror')));
    for (const bad of [
      file(row('tt1', 'Drama'), row('tt2', 'no, genre!')),
      file(row('tt9', 'Drama')),
      () => Promise.resolve(Readable.from([gzipSync('tconst\tgenres\n')])),
      () => Promise.resolve(Readable.from([gzipSync([HEADER, row('tt1', 'Drama')].join('\n')).subarray(0, 40)])),
    ]) {
      await expect(imdbGenres(bad)).rejects.toThrow();
    }
    expect(await held()).toEqual([{ titleId: 'tt1', genre: 'Horror' }]);
  });

  it('holds a genre of a stored title once', async () => {
    const one = { titleId: 'tt1', genre: 'Horror' };
    await db.insert(titleImdbGenres).values(one);
    await expect(db.insert(titleImdbGenres).values(one)).rejects.toThrow();
    await expect(db.insert(titleImdbGenres).values({ ...one, titleId: 'tt9' })).rejects.toThrow();
  });
});
