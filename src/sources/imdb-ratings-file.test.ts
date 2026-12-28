import { describe, expect, it } from 'vitest';
import { FileRefused, readCsv } from './csv.js';
import { parseImdbRatings } from './imdb-ratings-file.js';

const HEADER = 'Const,Your Rating,Date Rated,Title,Original Title,URL,Title Type,IMDb Rating,Year';
const line = (id: string, rating: number | string, day: string, type = 'Movie', name = '"Harbour, of ""Glass"""') =>
  `${id},${rating},${day},${name},x,https://example.test/,${type},7.1,2001`;
const now = new Date('2026-12-29T12:00:00Z');
const parse = (...lines: string[]) => parseImdbRatings(lines.join('\r\n'), now);

describe('readCsv', () => {
  it('reads quoted fields, doubled quotes, commas and breaks inside them, a byte order mark and both line endings', () => {
    expect(readCsv('\uFEFFa,"b,c","d ""e""","f\ng"\r\n\r\n1,,3,"4"\n')).toEqual([
      ['a', 'b,c', 'd "e"', 'f\ng'],
      ['1', '', '3', '4'],
    ]);
  });

  it('refuses a file that ends inside a quoted field', () => {
    expect(() => readCsv('a,"b')).toThrow(FileRefused);
  });
});

describe('parseImdbRatings', () => {
  it('gives one item for each film and series, dated at the start of its day', () => {
    expect(parse(HEADER, line('tt9900001', 9, '2024-03-01'), line('tt9900002', 4, '2025-01-31', 'TV Mini Series'))).toEqual({
      leftOut: 0,
      items: [
        { imdbId: 'tt9900001', name: 'Harbour, of "Glass"', year: 2001, type: 'movie', rating: { rating: 9, ratedAt: new Date('2024-03-01T00:00:00Z') } },
        { imdbId: 'tt9900002', name: 'Harbour, of "Glass"', year: 2001, type: 'series', rating: { rating: 4, ratedAt: new Date('2025-01-31T00:00:00Z') } },
      ],
    });
  });

  it('leaves out what is neither a film nor a series, and counts it', () => {
    const found = parse(HEADER, ...['TV Episode', 'Video Game', 'Short', 'tvSeries'].map((type, n) => line(`tt990000${n}`, 5, '2024-01-01', type)));
    expect(found.leftOut).toBe(3);
    expect(found.items.map((item) => item.type)).toEqual(['series']);
  });

  it('needs only the three columns, and takes the later of two ratings of a title', () => {
    const found = parse('Const,Your Rating,Date Rated', 'tt9900001,8,2025-02-02', 'tt9900001,3,2024-02-02');
    expect(found.items).toEqual([
      { imdbId: 'tt9900001', name: 'tt9900001', year: null, type: null, rating: { rating: 8, ratedAt: new Date('2025-02-02T00:00:00Z') } },
    ]);
  });

  it.each(['Const', 'Your Rating', 'Date Rated'])('refuses a file without %s, naming the column and no line', (column) => {
    const header = HEADER.replace(column, 'Other');
    expect(() => parse(header, line('tt9900001', 9, '2024-03-01'))).toThrow(
      `The file has no column “${column}”, so it is not an export of IMDb ratings.`,
    );
  });

  it.each([
    ['Const', line('nm0000001', 9, '2024-03-01')],
    ['Your Rating', line('tt9900001', 11, '2024-03-01')],
    ['Your Rating', line('tt9900001', '', '2024-03-01')],
    ['Date Rated', line('tt9900001', 9, '01/03/2024')],
  ])('refuses a row with no valid %s, by its number', (column, bad) => {
    expect(() => parse(HEADER, bad)).toThrow(`Row 2 of the file has no valid “${column}”.`);
  });

  it('reads no more of a row than it needs, however many columns the header has', () => {
    const wide = parse(`Const,Your Rating,Date Rated,Title Type${',x'.repeat(200_000)}`, ...Array.from({ length: 5_000 }, () => ',,,Short'));
    expect(wide).toEqual({ items: [], leftOut: 5_000 });
  }, 5_000);

  it('refuses a day that is still to come', () => {
    expect(() => parse(HEADER, line('tt9900001', 9, '2027-03-01'))).toThrow('still to come');
  });
});
