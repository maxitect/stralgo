import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchFeed, parseFeed, parseLetterboxdFile } from './letterboxd.js';

const fixture = (name: string) => readFileSync(`fixtures/letterboxd/${name}`, 'utf8');
const noon = (day: string) => new Date(`${day}T12:00:00Z`);
const start = (day: string) => new Date(`${day}T00:00:00Z`);
const NOW = start('2025-06-01');

describe('the feed', () => {
  it('has one item for each film of a log, with its days and its latest rating, and nothing for a list', () => {
    expect(parseFeed(fixture('feed.xml'))).toEqual([
      {
        name: 'The Lantern Keeper\'s Daughter',
        year: 2011,
        type: 'movie',
        tmdbId: 9000001,
        plays: [{ watchedAt: noon('2025-02-01') }, { watchedAt: noon('2025-03-05') }],
        rating: { rating: 9, ratedAt: start('2025-03-05') },
      },
      { name: 'Harbour of Glass', year: 2004, type: 'movie', tmdbId: 9000003, plays: [{ watchedAt: noon('2025-03-02') }] },
      {
        name: 'Salt & Cinder',
        year: 1998,
        type: 'movie',
        tmdbId: 9000002,
        plays: [{ watchedAt: noon('2025-03-03') }],
        rating: { rating: 4, ratedAt: start('2025-03-03') },
      },
    ]);
  });

  it('is empty for a member who has logged nothing', () => {
    expect(parseFeed('<rss version="2.0"><channel></channel></rss>')).toEqual([]);
    expect(parseFeed('<rss version="2.0"><channel><title>x</title></channel></rss>')).toEqual([]);
  });

  it('is nothing for a page, broken text or a document type', () => {
    expect(parseFeed('<!DOCTYPE html><html><body>Not found</body></html>')).toBeNull();
    expect(parseFeed('<!DOCTYPE rss [<!ENTITY a "b">]><rss><channel></channel></rss>')).toBeNull();
    expect(parseFeed('not a feed')).toBeNull();
    expect(parseFeed('<rss><channel><item>')).toBeNull();
  });

  const log = (film: string, watched = '2025-03-05', more = '') =>
    `<rss><channel><item><letterboxd:filmTitle>${film}</letterboxd:filmTitle><letterboxd:watchedDate>${watched}</letterboxd:watchedDate>${more}</item></channel></rss>`;

  it.each([
    ['after a comment', `<!-- [ --><!DOCTYPE rss [<!ENTITY a "declared">]>${log('&a;')}`],
    ['after a comment that names the feed', `<!-- <rss> [ --><!DOCTYPE rss [<!ENTITY a "declared">]>${log('&a;')}`],
    ['hidden from the check', `<rss a="<!--"><!DOCTYPE rss [<!ENTITY a "declared">]><!-- -->${log('&a;').slice(5)}`],
  ])('is nothing with a document type %s', (_where, body) => {
    expect(parseFeed(body)).toBeNull();
  });

  it('may name a document type in a review', () => {
    expect(parseFeed(log('A', '2025-03-05', '<description><![CDATA[<!DOCTYPE html>]]></description>'))).toHaveLength(1);
  });

  it('gives up at once on a body made to be slow', () => {
    for (const part of ['<a>', '<a ', '<!--', '<![CDATA[', '<!DOCTYPE [']) {
      expect(parseFeed(`<rss><channel>${part.repeat(200_000)}`)).toBeNull();
    }
  });

  it('leaves out an entry of a day to come, and one whose name is no film’s', () => {
    expect(parseFeed(log('A', '2025-06-03'), NOW)).toEqual([]);
    expect(parseFeed(log('A', '2025-06-02'), NOW)).toHaveLength(1);
    expect(parseFeed(log('x'.repeat(501)), NOW)).toEqual([]);
  });

  it('keeps a film with no id of TMDB, or a series, by its name', () => {
    expect(parseFeed(log('A', '2025-03-05', '<tmdb:tvId>7</tmdb:tvId>'), NOW)).toEqual([
      { name: 'A', year: null, type: 'movie', tmdbId: undefined, plays: [{ watchedAt: noon('2025-03-05') }] },
    ]);
  });
});

describe('asking for a feed', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (response: () => Response) => {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => response());
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };

  it('asks the member’s address with a plain name and no cookie', async () => {
    const fetch = answer(() => new Response(fixture('feed.xml')));
    expect(await fetchFeed('quillfeather')).toMatchObject({ items: { length: 3 } });
    const [url, init] = fetch.mock.calls[0]!;
    expect([url, init.headers]).toEqual(['https://letterboxd.com/quillfeather/rss/', { 'user-agent': 'stralgo' }]);
  });

  it.each([403, 404, 503])('takes a %i as a refusal with its status', async (status) => {
    answer(() => new Response('no', { status }));
    expect(await fetchFeed('quillfeather')).toEqual({ refused: status });
  });

  it('follows no redirect, and writes the name as the address does', async () => {
    const fetch = answer(() => new Response(null, { status: 302, headers: { location: 'https://example.com/' } }));
    expect(await fetchFeed('Quill_Feather')).toEqual({ refused: 302 });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      'https://letterboxd.com/quill_feather/rss/',
      expect.objectContaining({ redirect: 'manual' }),
    );
  });

  it('takes a page in place of the feed, or one too long, as a refusal', async () => {
    answer(() => new Response('<html><body>Just a moment</body></html>'));
    expect(await fetchFeed('quillfeather')).toEqual({ refused: 200 });
    answer(() => new Response(`<rss><channel>${' '.repeat(3 * 1024 * 1024)}</channel></rss>`));
    expect(await fetchFeed('quillfeather')).toEqual({ refused: 200 });
  });

  it('names neither the member nor the address where there is no answer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('getaddrinfo https://letterboxd.com/quillfeather/rss/')));
    await expect(fetchFeed('quillfeather')).rejects.toThrow(/^Letterboxd did not answer$/);
  });
});

describe('the files of the export', () => {
  const read = (name: string, as = name) => parseLetterboxdFile(fixture(name), as, NOW).items;

  it('reads diary.csv as plays and ratings, by name and year', () => {
    expect(read('diary.csv')).toEqual([
      {
        name: 'The Lantern Keeper\'s Daughter',
        year: 2011,
        type: 'movie',
        plays: [{ watchedAt: noon('2025-02-01') }, { watchedAt: noon('2025-03-05') }],
        rating: { rating: 9, ratedAt: start('2025-03-05') },
      },
      { name: 'Salt, and Cinder', year: 1998, type: 'movie', plays: [{ watchedAt: noon('2025-03-03') }] },
    ]);
  });

  it('reads ratings.csv as ratings of the day given, and watched.csv as plays', () => {
    expect(read('ratings.csv')).toEqual([
      { name: 'Harbour of Glass', year: 2004, type: 'movie', plays: [], rating: { rating: 7, ratedAt: start('2025-01-10') } },
      { name: 'Salt and Cinder', year: 1998, type: 'movie', plays: [], rating: { rating: 1, ratedAt: start('2025-01-11') } },
    ]);
    expect(read('watched.csv', 'watched (1).csv')).toEqual([
      { name: 'Harbour of Glass', year: 2004, type: 'movie', plays: [{ watchedAt: noon('2025-01-12') }] },
      { name: 'A Film With No Year', year: null, type: 'movie', plays: [{ watchedAt: noon('2025-01-13') }] },
    ]);
  });

  const NOT_ONE = 'This is none of diary.csv, ratings.csv and watched.csv of a Letterboxd export.';
  it.each([
    ['an IMDb export', 'Const,Your Rating,Date Rated,Title,Title Type,Year\ntt1,9,2025-01-02,A,Movie,2001', 'ratings.csv'],
    ['reviews.csv', 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Review,Tags,Watched Date', 'reviews.csv'],
    ['a list', 'Letterboxd list export v7\nDate,Name,Tags,URL,Description', 'list.csv'],
  ])('refuses %s', (_what, text, name) => {
    expect(() => parseLetterboxdFile(text, name, NOW)).toThrow(NOT_ONE);
  });

  it.each(['watchlist.csv', 'films.csv', 'mywatched.csv', 'watched to be.csv', 'watched-list.csv'])('refuses the header of watched.csv under the name %s', (name) => {
    expect(() => read('watched.csv', name)).toThrow('Keep the name watched.csv');
  });

  it.each(['watched.csv', 'watched (1).csv', 'watched(2).csv', 'watched-1.csv', 'watched 2.csv', 'Watched copy.csv'])('reads %s', (name) => {
    expect(read('watched.csv', name)).toHaveLength(2);
  });

  it.each([
    [`2025-01-02,${'x'.repeat(501)},2001,u,3`, 'Row 2 of the file has no valid “Name”.'],
    ['2025-01-02,A,2001,u,6', 'Row 2 of the file has no valid “Rating”.'],
    ['2025-01-02,A,2001,u,3.2', 'Row 2 of the file has no valid “Rating”.'],
    ['0000-01-02,A,2001,u,3', 'Row 2 of the file has no valid “Date”.'],
    ['2031-01-02,A,2001,u,3', 'Row 2 of the file has a day that is still to come.'],
  ])('refuses a bad row by its number: %s', (row, message) => {
    expect(() => parseLetterboxdFile(`Date,Name,Year,Letterboxd URI,Rating\n${row}`, 'ratings.csv', NOW)).toThrow(message);
  });
});
