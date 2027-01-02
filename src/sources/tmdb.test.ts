import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import {
  discoverMovies,
  discoverSeries,
  fetchMovie,
  fetchSeasonList,
  fetchSeasons,
  findByImdbId,
  externalIdsSchema,
  findSchema,
  movieProductionSchema,
  movieSchema,
  moviePageSchema,
  homeReleaseDate,
  homeReleases,
  personCreditsSchema,
  personPageSchema,
  releaseDatesSchema,
  resolveTitle,
  seasonSchema,
  seriesSchema,
  seriesPageSchema,
} from './tmdb.js';

const dir = 'fixtures/tmdb';
const files = readdirSync(dir);
const read = (file: string): unknown => JSON.parse(readFileSync(`${dir}/${file}`, 'utf8'));
const matching = (pattern: RegExp) => files.filter((file) => pattern.test(file));

const MALFORMED = 'malformed-discover-movie.json';

const kinds = [
  ['find', /^find-tt\d+\.json$/, findSchema],
  ['film release dates', /^movie-\d+-release_dates\.json$/, releaseDatesSchema],
  ['film details', /^movie-\d+\.json$/, movieSchema],
  ['series details', /^tv-\d+\.json$/, seriesSchema],
  ['film production', /^movie-\d+-production\.json$/, movieProductionSchema],
  ['film lists', /^movie-\d+-(recommendations|similar)\.json$/, moviePageSchema],
  ['external ids', /^(movie|tv)-\d+-external_ids\.json$/, externalIdsSchema],
  ['series lists', /^tv-\d+-(recommendations|similar)\.json$/, seriesPageSchema],
  ['discover and trending films', /^(discover|trending)-movie\.json$/, moviePageSchema],
  ['discover and trending series', /^(discover|trending)-tv\.json$/, seriesPageSchema],
  ['person credits', /^person-\d+-combined_credits\.json$/, personCreditsSchema],
  ['film search', /^search-movie\.json$/, moviePageSchema],
  ['person search', /^search-person\.json$/, personPageSchema],
  ['seasons', /^tv-\d+-season-\d+(-extra)?\.json$/, seasonSchema],
  ['synthetic library seasons', /^library-seasons\.json$/, z.record(z.string(), z.array(seasonSchema))],
] as const;

describe('recorded responses', () => {
  test('every fixture belongs to a schema', () => {
    expect([...kinds.flatMap(([, pattern]) => matching(pattern)), MALFORMED].sort()).toEqual([...files].sort());
  });

  test('rejects the malformed response', () => {
    expect(() => moviePageSchema.parse(read(MALFORMED))).toThrow(z.ZodError);
  });

  test.each(kinds)('%s parse', (_, pattern, schema) => {
    expect(matching(pattern).length).toBeGreaterThan(0);
    for (const file of matching(pattern)) {
      expect(schema.safeParse(read(file)).error, file).toBeUndefined();
    }
  });

  test('keeps a runtime for a series with no episode run time', () => {
    const series = matching(/^tv-\d+\.json$/).map((file) => seriesSchema.parse(read(file)));
    const bare = series.filter((entry) => !entry.episode_run_time.length);
    expect(bare.length).toBeGreaterThan(0);
    expect(bare.every((entry) => entry.last_episode_to_air?.runtime)).toBe(true);
  });

  test('reads an empty date as unknown', () => {
    const [file = ''] = matching(/^movie-\d+\.json$/);
    const recorded = movieSchema.loose().parse(read(file));
    expect(movieSchema.parse({ ...recorded, release_date: '' }).release_date).toBeNull();
  });
});

describe('home release date', () => {
  // GB: theatrical, then digital and physical. US: theatrical only, before GB's digital date
  const recorded = homeReleases(releaseDatesSchema.parse(read('movie-489999-release_dates.json')));

  test('is the earliest home release across the regions, not an earlier cinema release', () => {
    expect(homeReleaseDate(recorded, ['GB', 'US'])).toBe('2018-12-24');
  });

  test('follows the regions passed in', () => {
    expect(homeReleaseDate(recorded, ['FR'])).toBe('2019-01-23');
    expect(homeReleaseDate(recorded, ['US'])).toBeNull();
    expect(homeReleaseDate(recorded, ['ZZ'])).toBeNull();
  });

  test('has the earliest of each country that has one, and no cinema release', () => {
    const at = (type: number, day: string) => ({ type, release_date: `${day}T00:00:00.000Z` });
    const reply = releaseDatesSchema.parse({
      results: [
        { iso_3166_1: 'FR', release_dates: [at(3, '2026-01-01'), at(5, '2026-06-01'), at(4, '2026-05-01')] },
        { iso_3166_1: 'GB', release_dates: [at(4, '2026-02-03')] },
        { iso_3166_1: 'US', release_dates: [at(3, '2026-01-01')] },
      ],
    });
    expect(homeReleases(reply)).toEqual([
      { countryCode: 'FR', releasedOn: '2026-05-01' },
      { countryCode: 'GB', releasedOn: '2026-02-03' },
    ]);
  });

  test('takes types 4, 5 and 6, and none of 1 to 3', () => {
    const of = (...types: number[]) =>
      homeReleases(
        releaseDatesSchema.parse({
          results: [
            {
              iso_3166_1: 'FR',
              release_dates: types.map((type) => ({ type, release_date: `2020-0${type}-01T00:00:00.000Z` })),
            },
          ],
        }),
      );
    expect(homeReleaseDate(of(1, 2, 3), ['FR'])).toBeNull();
    for (const type of [4, 5, 6]) expect(homeReleaseDate(of(1, type), ['FR'])).toBe(`2020-0${type}-01`);
  });

  test('rejects a date that is not one', () => {
    const payload = {
      results: [{ iso_3166_1: 'FR', release_dates: [{ type: 4, release_date: 'soon' }] }],
    };
    expect(() => releaseDatesSchema.parse(payload)).toThrow(z.ZodError);
  });
});

describe('requests', () => {
  const request = { apiKey: 'dummy-key', language: 'fr-FR', region: 'FR' };
  afterEach(() => vi.unstubAllGlobals());
  const respond = (...responses: Response[]) => {
    const stub = vi.fn<typeof fetch>();
    for (const response of responses) stub.mockResolvedValueOnce(response);
    vi.stubGlobal('fetch', stub);
    return stub;
  };
  const [findFile = ''] = matching(/^find-/);
  const found = () => new Response(JSON.stringify(read(findFile)));
  const asked = (stub: ReturnType<typeof respond>) => new URL(String(stub.mock.calls[0]?.[0]));

  test('takes the language and region from the caller', async () => {
    const stub = respond(found());
    await findByImdbId('tt0000001', request);
    expect(asked(stub).pathname).toBe('/3/find/tt0000001');
    expect(Object.fromEntries(asked(stub).searchParams)).toEqual({
      external_source: 'imdb_id',
      language: 'fr-FR',
      region: 'FR',
      api_key: 'dummy-key',
    });
  });

  test('appends everything a film needs to one request', async () => {
    const [file = ''] = matching(/^movie-\d+\.json$/);
    const stub = respond(new Response(JSON.stringify(read(file))));
    await fetchMovie(1, request);
    expect(asked(stub).searchParams.get('append_to_response')).toBe('keywords,credits,release_dates,external_ids');
    expect(stub).toHaveBeenCalledOnce();
  });

  test('tries again after a 429', async () => {
    const stub = respond(new Response('', { status: 429, headers: { 'retry-after': '0.01' } }), found());
    await expect(findByImdbId('tt0000001', request)).resolves.toBeDefined();
    expect(stub).toHaveBeenCalledTimes(2);
  });

  test('keeps the key out of an HTTP error', async () => {
    respond(new Response('', { status: 401 }));
    const error = await findByImdbId('tt0000001', request).catch((reason: unknown) => String(reason));
    expect(error).toContain('HTTP 401');
    expect(error).not.toContain('dummy-key');
  });
});

describe('discover', () => {
  const request = { apiKey: 'dummy-key', language: 'en-US' };
  afterEach(() => vi.unstubAllGlobals());

  test.each([
    ['movie', (request_: typeof request) => discoverMovies('FR', { sort_by: 'popularity.desc' }, 2, request_), 'FR'],
    // TMDB has one list of series for every region
    ['tv', (request_: typeof request) => discoverSeries({ sort_by: 'popularity.desc' }, 2, request_), undefined],
  ] as const)('sends the page and the filters for %s, and the region where the list goes by it', async (path, discover, region) => {
    const stub = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(read(`discover-${path}.json`))));
    vi.stubGlobal('fetch', stub);
    await discover(request);
    const url = new URL(String(stub.mock.calls[0]?.[0]));
    expect(url.pathname).toBe(`/3/discover/${path}`);
    const sent = Object.fromEntries(url.searchParams);
    expect(sent).toMatchObject({ page: '2', sort_by: 'popularity.desc' });
    expect(sent.region).toBe(region);
  });
});

describe('seasons', () => {
  const request = { apiKey: 'dummy-key', language: 'en-US' };
  afterEach(() => vi.unstubAllGlobals());
  const recorded = read('tv-4613-season-1.json');

  test('keeps the numbers and the air date of each episode', () => {
    const { episodes } = seasonSchema.parse(recorded);
    expect(episodes).toHaveLength(10);
    expect(episodes[0]).toEqual({ season_number: 1, episode_number: 1, air_date: '2001-09-09' });
  });

  test('reads an episode with no air date as unknown', () => {
    const { episodes } = seasonSchema.parse({ episodes: [{ season_number: 1, episode_number: 1, air_date: '' }] });
    expect(episodes[0]?.air_date).toBeNull();
  });

  test('rejects a string episode number', () => {
    const bad = { episodes: [{ season_number: 1, episode_number: '1', air_date: null }] };
    expect(seasonSchema.safeParse(bad).success).toBe(false);
  });

  test('appends twenty seasons to each request', async () => {
    const stub = vi.fn<typeof fetch>(async (url) => {
      const keys = new URL(String(url)).searchParams.get('append_to_response')!.split(',');
      return new Response(JSON.stringify(Object.fromEntries(keys.map((key) => [key, recorded]))));
    });
    vi.stubGlobal('fetch', stub);
    const numbers = Array.from({ length: 21 }, (_, index) => index);

    expect(await fetchSeasons(4613, numbers, request)).toHaveLength(21);
    expect(stub).toHaveBeenCalledTimes(2);
    expect(new URL(String(stub.mock.calls[1]?.[0])).searchParams.get('append_to_response')).toBe('season/20');
  });

  test('leaves out a season that TMDB lists but does not append', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ id: 1, 'season/1': recorded })));
    expect(await fetchSeasons(1, [1, 2], request)).toEqual([seasonSchema.parse(recorded)]);
  });

  test('lists the seasons of a series', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ id: 1, seasons: [{ season_number: 0 }] })));
    expect(await fetchSeasonList(1, request)).toEqual({ seasons: [{ season_number: 0 }] });
  });
});

describe('resolveTitle', () => {
  const recorded = moviePageSchema.parse(read('discover-movie.json')).results.find((film) => film.release_date)!;
  const year = Number(recorded.release_date!.slice(0, 4));
  const page = (results: object[]) => ({ page: 1, total_pages: 1, total_results: results.length, results });
  const film = (id: number, release_date: string, title = recorded.title) => ({ ...recorded, id, title, release_date });
  const client = (results: object[], imdb: string | null = 'tt9900001') => ({
    searchMovies: vi.fn(async () => moviePageSchema.parse(page(results))),
    searchSeries: vi.fn(async () => seriesPageSchema.parse(page([]))),
    fetchExternalIds: vi.fn(async (_: string, id: number) => externalIdsSchema.parse({ id, imdb_id: imdb })),
  });
  const request = { apiKey: 'synthetic-key', language: 'en-GB' };
  const resolve = (used: ReturnType<typeof client>, title = recorded.title) =>
    resolveTitle({ title, year, type: 'movie' }, request, used);

  test('takes the same title of the nearest year, however it is written', async () => {
    const results = [film(1, `${year + 1}-01-01`), film(2, `${year}-06-01`), film(3, `${year}-06-01`, 'Another')];
    await expect(resolve(client(results), `  ${recorded.title.toUpperCase()}! `)).resolves.toMatchObject({
      tmdbId: 2,
      imdbId: 'tt9900001',
    });
  });

  test('asks again with the year, then gives up', async () => {
    const used = client([film(1, `${year + 2}-01-01`)]);
    await expect(resolve(used)).resolves.toBeUndefined();
    expect(used.searchMovies.mock.calls).toEqual([
      [recorded.title, request, {}],
      [recorded.title, request, { primary_release_year: String(year) }],
    ]);
  });

  test('searches with the year too when no year is exact, and takes the most popular of the nearest', async () => {
    const near = film(1, `${year + 1}-01-01`);
    const used = client([near]);
    used.searchMovies.mockImplementation(async (_?: string, __?: unknown, filters?: Record<string, string>) =>
      moviePageSchema.parse(
        page(filters?.primary_release_year ? [{ ...film(2, `${year}-01-01`), popularity: 0 }] : [near]),
      ),
    );
    await expect(resolve(used)).resolves.toMatchObject({ tmdbId: 2 });

    const tied = [
      { ...film(3, `${year}-01-01`), popularity: 1 },
      { ...film(4, `${year}-01-01`), popularity: 9 },
    ];
    await expect(resolve(client(tied))).resolves.toMatchObject({ tmdbId: 4 });
  });

  test('tries the next match when one has no IMDb id, three at most', async () => {
    const results = [1, 2, 3, 4].map((id) => ({ ...film(id, `${year}-01-01`), popularity: 10 - id }));
    const used = client(results);
    used.fetchExternalIds.mockImplementation(async (_, id) =>
      externalIdsSchema.parse({ id, imdb_id: id === 3 ? 'tt9900003' : null }),
    );
    await expect(resolve(used)).resolves.toMatchObject({ tmdbId: 3, imdbId: 'tt9900003' });

    used.fetchExternalIds.mockImplementation(async (_, id) => externalIdsSchema.parse({ id, imdb_id: null }));
    used.fetchExternalIds.mockClear();
    await expect(resolve(used)).resolves.toBeUndefined();
    expect(used.fetchExternalIds).toHaveBeenCalledTimes(3);
  });

  test('resolves nothing without an IMDb id, or without a letter to compare', async () => {
    await expect(resolve(client([film(1, `${year}-01-01`)], null))).resolves.toBeUndefined();
    await expect(resolve(client([film(1, `${year}-01-01`, '?!')]), '...')).resolves.toBeUndefined();
  });
});
