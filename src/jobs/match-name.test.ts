import { describe, expect, it, vi } from 'vitest';
import { moviePageSchema, seriesPageSchema } from '../sources/tmdb.js';
import { matchName, type Wanted } from './match-name.js';

type Result = { id: number; name: string; original?: string; date?: string; popularity?: number };

const paged = (results: object[]) => ({ page: 1, total_pages: 1, total_results: results.length, results });
const films = (results: Result[]) =>
  moviePageSchema.parse(
    paged(results.map(({ id, name, original, date = '2000-01-01', popularity = 10 }) => ({
      id, title: name, original_title: original, release_date: date, popularity,
    }))),
  );
const shows = (results: Result[]) =>
  seriesPageSchema.parse(
    paged(results.map(({ id, name, original, date = '2000-01-01', popularity = 10 }) => ({
      id, name, original_name: original, first_air_date: date, popularity,
    }))),
  );

type Catalogue = { films?: Record<string, Result[]>; shows?: Record<string, Result[]> };

const client = ({ films: f = {}, shows: s = {} }: Catalogue) => ({
  searchMovies: vi.fn(async (...[query]: [string, object]) => films(f[query] ?? [])),
  searchSeries: vi.fn(async (...[query]: [string, object]) => shows(s[query] ?? [])),
});

const request = { apiKey: 'k', language: 'en-GB', region: 'GB' };
const film = (name: string, latest = '2025-06-01'): Wanted => ({ name, type: 'movie', latest, numbered: false, episodes: 0 });
const show = (name: string, numbered = false, episodes = 1): Wanted => ({ ...film(name), type: 'series', numbered, episodes });
const matched = async (wanted: Wanted, catalogue: Catalogue) => {
  const match = await matchName(wanted, client(catalogue), request);
  return typeof match === 'string' ? match : [match.type, match.tmdbId];
};

describe('a match by name', () => {
  it('takes the one result of the same name, in its title or its original one', async () => {
    const results = [{ id: 1, name: 'Harbour of Glass' }, { id: 2, name: 'Harbour of Glass Returns', popularity: 900 }];
    expect(await matched(film('Harbour Of Glass'), { films: { 'Harbour Of Glass': results } })).toEqual(['movie', 1]);
    expect(await matched(film('Le Port'), { films: { 'Le Port': [{ id: 3, name: 'Harbour', original: 'Le Port' }] } })).toEqual([
      'movie',
      3,
    ]);
  });

  it('takes none of two of like popularity, and the one far ahead', async () => {
    const of = (popularity: number) => ({ films: { Glass: [{ id: 1, name: 'Glass', popularity: 2 }, { id: 2, name: 'Glass', popularity }] } });
    expect(await matched(film('Glass'), of(9.9))).toBe('doubtful');
    expect(await matched(film('Glass'), of(10))).toEqual(['movie', 2]);
    expect(await matched(film('Glass'), { films: { Glass: [{ id: 1, name: 'Glass', popularity: 0 }, { id: 2, name: 'Glass', popularity: 0 }] } })).toBe(
      'doubtful',
    );
  });

  it('leaves out what came out after the latest play, or at no known time', async () => {
    const results = [
      { id: 1, name: 'Glass', date: '2001-01-01', popularity: 1 },
      { id: 2, name: 'Glass', date: '2025-06-02', popularity: 900 },
      { id: 3, name: 'Glass', date: '', popularity: 900 },
    ];
    expect(await matched(film('Glass'), { films: { Glass: results } })).toEqual(['movie', 1]);
    expect(await matched(film('Glass', '2025-06-02'), { films: { Glass: results } })).toEqual(['movie', 2]);
    expect(await matched(film('Glass', '2000-01-01'), { films: { Glass: results } })).toBe('none');
  });

  it('asks without a region, which would give a region’s own release date', async () => {
    const tmdb = client({});
    await matchName(film('Glass'), tmdb, request);
    expect(tmdb.searchMovies.mock.calls[0]![1]).toEqual({ apiKey: 'k', language: 'en-GB' });
  });

  it('tries the other type where the first has nothing, and not where it has two', async () => {
    const series = { shows: { Glass: [{ id: 5, name: 'Glass' }] } };
    expect(await matched(film('Glass'), series)).toEqual(['series', 5]);
    expect(await matched(show('Glass'), { films: { Glass: [{ id: 6, name: 'Glass' }] } })).toEqual(['movie', 6]);
    const two = { films: { Glass: [{ id: 1, name: 'Glass' }, { id: 2, name: 'Glass' }] }, ...series };
    expect(await matched(film('Glass'), two)).toBe('doubtful');
  });

  it('takes no film for what was read as several episodes, or as one of a numbered part', async () => {
    const first = { films: { Lantern: [{ id: 6, name: 'Lantern' }] } };
    expect(await matched(show('Lantern', false, 4), first)).toBe('none');
    expect(await matched(show('Lantern', true, 1), first)).toBe('none');
  });

  it('drops the last part of a show’s name where no season showed where it ends', async () => {
    const catalogue = { shows: { Vale: [{ id: 7, name: 'Vale' }] } };
    expect(await matched(show('Vale: North'), catalogue)).toEqual(['series', 7]);
    expect(await matched(show('Vale: North', true), catalogue)).toBe('none');
    expect(await matched(film('Vale: North'), catalogue)).toBe('none');
    expect(await matched(show('Vale: North'), { shows: { ...catalogue.shows, 'Vale: North': [{ id: 8, name: 'Vale: North' }] } })).toEqual([
      'series',
      8,
    ]);
  });

  it('asks nothing for a name with no letter or figure', async () => {
    const tmdb = client({});
    expect(await matchName(film('…'), tmdb, request)).toBe('none');
    expect(tmdb.searchMovies).not.toHaveBeenCalled();
  });
});
