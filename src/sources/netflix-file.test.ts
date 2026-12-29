import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FileRefused } from './csv.js';
import { nameLines, parseNetflixViewing } from './netflix-file.js';

const now = new Date('2026-06-01T00:00:00Z');
const file = readFileSync('fixtures/netflix/viewing-activity.csv', 'utf8');
const csv = (...dates: string[]) => ['Title,Date', ...dates.map((date, n) => `"Film ${n}","${date}"`)].join('\n');
const days = (text: string) =>
  parseNetflixViewing(text, now).items.flatMap(({ plays }) => plays!.map(({ watchedAt }) => watchedAt.toISOString()));

describe('the dates', () => {
  it.each([
    ['day, month, year', ['28/12/2025', '03/04/2025'], ['2025-04-03', '2025-12-28']],
    ['month, day, two-figure year', ['12/28/25', '3/4/25'], ['2025-03-04', '2025-12-28']],
    ['year, month, day', ['2025-12-28', '2025-04-03'], ['2025-04-03', '2025-12-28']],
    ['dots', ['28.12.25', '03.04.25'], ['2025-04-03', '2025-12-28']],
    ['either way, so day before month', ['03/04/2025'], ['2025-04-03']],
    // The other reading is a day still to come
    ['either way, but one of them still to come', ['05/12/2026'], ['2026-05-12']],
  ])('%s are read as noon UTC', (_, written, read) => {
    expect(days(csv(...written))).toEqual(read.map((day) => `${day}T12:00:00.000Z`));
  });

  it.each([
    ['mixed forms', csv('28/12/2025', '12/28/2025'), 'No one form of date fits every line of the file. The dates look like “99/99/9999”.'],
    ['mixed separators', csv('28/12/2025', '2025-12-27'), 'No one form of date fits every line of the file. The dates look like “99/99/9999”, “9999-99-99”.'],
    ['a month as a word', csv('28 Dec 2025'), 'The second column of row 2 is not a date: it looks like “99 aaa 9999”.'],
    ['no date at all', 'Title,Date\nA Film,soon', 'The second column of row 2 is not a date: it looks like “aaaa”.'],
    ['one column', 'Title\nA Film', 'Row 1 of the file has 1 column, not 2, so it is not a viewing activity file.'],
    ['three columns', 'Title,Date,Country\nA Film,28/12/2025,x', 'Row 1 of the file has 3 columns, not 2, so it is not a viewing activity file.'],
    ['a stray column in one row', `${csv('28/12/2025')}\nA,B,28/12/2025`, 'Row 3 of the file has 3 columns, not 2, so it is not a viewing activity file.'],
    ['no header', 'A Film,28/12/2025', 'The first row of the file holds a date where the header should be.'],
    ['nothing', '', 'The file is empty.'],
    ['a very long title', `Title,Date\n${'x'.repeat(501)},28/12/2025`, 'Row 2 of the file has a title of over 500 characters.'],
  ])('%s refuse the file, and the sentence quotes none of its lines', (_, text, sentence) => {
    expect(() => parseNetflixViewing(text, now)).toThrow(new FileRefused(sentence));
  });

  it('are refused where one is no day of the calendar', () => {
    expect(() => parseNetflixViewing(csv('31/02/2025'), now)).toThrow(FileRefused);
  });
});

describe('what a line names', () => {
  const show = (name: string, season: number, episode: string) => ({ type: 'series', name, season, episode });

  it.each([
    ['a film', 'Harbour of Glass', { type: 'movie', name: 'Harbour of Glass' }],
    ['a film with colons', 'Mission: Lantern: Fallow Ground', { type: 'movie', name: 'Mission: Lantern: Fallow Ground' }],
    ['a film in two volumes', 'Red Debt: Volume 1', { type: 'movie', name: 'Red Debt: Volume 1' }],
    ['a season', 'The Salt Road: Season 2: Low Water', show('The Salt Road', 2, 'Season 2: Low Water')],
    ['a series', 'Paper Kites: Series 1: Arrival', show('Paper Kites', 1, 'Series 1: Arrival')],
    ['a limited series', 'Night Orchard: Limited Series: One', show('Night Orchard', 1, 'Limited Series: One')],
    ['a part', 'Cold Signal: Part 4: Episode 1', show('Cold Signal', 4, 'Part 4: Episode 1')],
    ['a part in Roman figures', 'Cold Signal: Part IV: Pilot', show('Cold Signal', 4, 'Part IV: Pilot')],
    ['a volume', 'Tin Harbour: Volume 2: Rust', show('Tin Harbour', 2, 'Volume 2: Rust')],
    ['a chapter', 'Ghost Ledger: Chapter 3: Audit', show('Ghost Ledger', 3, 'Chapter 3: Audit')],
    ['a collection', 'Quiet Acre: Collection: Winter', show('Quiet Acre', 0, 'Collection: Winter')],
    ['another language', 'Los Faroles: Temporada 3: Regreso', show('Los Faroles', 3, 'Temporada 3: Regreso')],
    ['a space before the colon', 'Les Phares : Saison 2 : Retour', show('Les Phares', 2, 'Saison 2 : Retour')],
    ['a colon in the show’s name', 'Vale: North: Season 1: Arrival', show('Vale: North', 1, 'Season 1: Arrival')],
  ])('%s', (_, title, named) => {
    expect(nameLines([title])).toEqual([named]);
  });

  const lines = (...endings: string[]) => nameLines(endings.map((ending) => `Small Hours: ${ending}`));

  it('takes a start that three other lines share, each ending its own way, for a show', () => {
    expect(lines('Gate', 'Attic', 'Stair', 'Kettle').map(({ type, name }) => [type, name])).toEqual(
      Array.from({ length: 4 }, () => ['series', 'Small Hours']),
    );
    expect(lines('Gate', 'Attic', 'Stair').map(({ type }) => type)).toEqual(['movie', 'movie', 'movie']);
    expect(lines('Gate', 'Gate', 'Gate', 'Gate', 'Attic').map(({ type }) => type)).not.toContain('series');
  });

  it('keeps a second part that every such line has as part of the name', () => {
    const named = nameLines(['A', 'B', 'C', 'D'].map((episode) => `Vale Station: North: ${episode}`));
    expect(named[0]).toEqual(show('Vale Station: North', 0, 'A'));
  });

  it('but not one that names the show again', () => {
    const named = nameLines(['A', 'B', 'C', 'D'].map((episode) => `Tide: Tide 3: ${episode}`));
    expect(named[0]).toEqual(show('Tide', 0, 'Tide 3: A'));
  });
});

describe('the whole file', () => {
  const { items, lines, leftOut, form } = parseNetflixViewing(file, now);
  const named = (name: string) => items.find((item) => item.name === name)!;

  it('gives one item for each show and film', () => {
    expect([lines, leftOut, form]).toEqual([25, 0, 'day-month-year with “/”']);
    expect(items.map(({ name, type }) => `${type} ${name}`).sort()).toEqual([
      'movie Harbour of Glass',
      'movie Mission: Lantern: Fallow Ground',
      'movie Orbit: One',
      'movie Orbit: Three',
      'movie Orbit: Two',
      'series Cold Signal',
      'series Ghost Ledger',
      'series Los Faroles',
      'series Night Orchard',
      'series Paper Kites',
      'series Quiet Acre',
      'series Small Hours',
      'series The Salt Road',
      'series Tin Harbour',
      'series Vale Station: North',
    ]);
  });

  it('numbers each different episode by its first day, and by its place in the file within a day', () => {
    expect(named('The Salt Road').plays!.map(({ season, episode, watchedAt }) => [season, episode, watchedAt.getUTCDate()])).toEqual([
      [1, 1, 18],
      [1, 2, 18],
      [2, 3, 19],
      [2, 3, 20],
    ]);
  });

  it('leaves out a row with no title', () => {
    expect(parseNetflixViewing(csv('28/12/2025').replace('Film 0', ' '), now)).toMatchObject({ items: [], leftOut: 1 });
  });

  it('reads a byte order mark and Windows line ends', () => {
    expect(parseNetflixViewing(`\uFEFF${file.replaceAll('\n', '\r\n')}`, now).items).toEqual(items);
  });
});
