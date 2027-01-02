import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withJobRun } from '../db/job-run.js';
import {
  personTastes,
  jobRuns,
  librarySnapshots,
  people,
  titlePeople,
  titleRelated,
  titles,
  titleSources,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import {
  type discoverMovies,
  type discoverSeries,
  externalIdsSchema,
  type fetchMovieRecommendations,
  movieSchema,
  moviePageSchema,
  personCreditsSchema,
  seriesPageSchema,
  seriesSchema,
} from '../sources/tmdb.js';
import { expand, parseSources } from './expand.js';

const db = useTestDb();

const FILM = 'tt9900001';
const SERIES = 'tt9900014';
const UNWATCHED = 'tt9900011';
const NEW_FILM = 'tt9910501';
const NEW_SERIES = 'tt9910502';
const DIRECTOR = 4109;
const ALL = parseSources(['tmdb_related', 'tmdb_discover', 'tmdb_trending', 'people']);

const fixture = (name: string): unknown => JSON.parse(readFileSync(`fixtures/tmdb/${name}.json`, 'utf8'));
const recordedFilm = movieSchema.parse(fixture('movie-289'));
const recordedSeries = seriesSchema.parse(fixture('tv-68595'));
const discoverFilms = moviePageSchema.parse(fixture('discover-movie'));
const discoverShows = seriesPageSchema.parse(fixture('discover-tv'));
const trendingFilms = moviePageSchema.parse(fixture('trending-movie'));
const trendingShows = seriesPageSchema.parse(fixture('trending-tv'));
const credits = personCreditsSchema.parse(fixture(`person-${DIRECTOR}-combined_credits`));

const page = (results: object[]) => ({ page: 1, total_pages: 1, total_results: results.length, results });
const film = (id: number) => ({ id, title: `Film ${id}`, release_date: '2020-01-01', popularity: id / 100 });
const series = (id: number) => ({ id, name: `Series ${id}`, first_air_date: '2020-01-01', popularity: id / 100 });
const films = (...ids: number[]) => moviePageSchema.parse(page(ids.map(film)));
const shows = (...ids: number[]) => seriesPageSchema.parse(page(ids.map(series)));

// Film 501 and series 501 share a number; 600 has no IMDb id; 102 is the unwatched library film
const imdbIds: Record<string, string | null> = { 'movie 501': NEW_FILM, 'series 501': NEW_SERIES, 'movie 600': null };
const imdbId = (type: string, id: number) => {
  const known = imdbIds[`${type} ${id}`];
  return known === undefined ? `tt8${type === 'movie' ? 1 : 2}${String(id).padStart(8, '0')}` : known;
};

/** Every list but the recommendations is empty, so that a test fills in the ones it is about. */
const fakeClient = () => ({
  discoverMovies: vi.fn<typeof discoverMovies>(async () => films()),
  discoverSeries: vi.fn<typeof discoverSeries>(async () => shows()),
  fetchTrendingMovies: vi.fn(async () => films()),
  fetchTrendingSeries: vi.fn(async () => shows()),
  fetchMovieRecommendations: vi.fn<typeof fetchMovieRecommendations>(async () => films(501, 600, 102)),
  fetchSeriesRecommendations: vi.fn(async () => shows(501)),
  fetchSimilarMovies: vi.fn(async () => films()),
  fetchSimilarSeries: vi.fn(async () => shows()),
  fetchPersonCredits: vi.fn(async () => personCreditsSchema.parse({ cast: [], crew: [] })),
  fetchExternalIds: vi.fn(async (type: string, id: number) =>
    externalIdsSchema.parse({ id, imdb_id: imdbId(type, id) }),
  ),
  fetchMovie: vi.fn(async (id: number) => ({ ...recordedFilm, id, title: `Film ${id}` })),
  fetchSeries: vi.fn(async (id: number) => ({ ...recordedSeries, id, name: `Series ${id}` })),
});

/** A client whose new sources answer with the recorded responses. */
const recordedClient = () => ({
  ...fakeClient(),
  discoverMovies: vi.fn<typeof discoverMovies>(async () => discoverFilms),
  discoverSeries: vi.fn<typeof discoverSeries>(async () => discoverShows),
  fetchTrendingMovies: vi.fn(async () => trendingFilms),
  fetchTrendingSeries: vi.fn(async () => trendingShows),
  fetchPersonCredits: vi.fn(async () => credits),
});

const related = (client = fakeClient()) => expand(db, ['tmdb_related'], client);

const item = (titleId: string, stremioType: string, flaggedWatched: number) => ({
  titleId,
  name: 'Unnamed',
  stremioType,
  removed: false,
  temp: false,
  mtime: new Date(Date.UTC(2026, 0, 1)),
  timeWatched: 0,
  timeOffset: 0,
  duration: 0,
  overallTimeWatched: 0,
  timesWatched: 0,
  flaggedWatched,
});

const contents = async () => ({
  titles: await db.select().from(titles).orderBy(asc(titles.imdbId)),
  sources: await db.select().from(titleSources).orderBy(asc(titleSources.titleId), asc(titleSources.source)),
  related: await db.select().from(titleRelated).orderBy(asc(titleRelated.titleId), asc(titleRelated.seedTitleId)),
});

beforeEach(async () => {
  vi.stubEnv('TMDB_API_KEY', 'dummy-key');
  vi.stubEnv('CONFIG_PATH', 'config.example.json');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await db.insert(titles).values([
    { imdbId: FILM, name: 'Seed Film', type: 'movie', tmdbId: 101 },
    { imdbId: SERIES, name: 'Seed Series', type: 'series', tmdbId: 101 },
    { imdbId: UNWATCHED, name: 'Unwatched Film', type: 'movie', tmdbId: 102 },
  ]);
  await db.insert(librarySnapshots).values([item(FILM, 'movie', 1), item(SERIES, 'series', 1), item(UNWATCHED, 'movie', 0)]);
  await db.insert(people).values({ id: DIRECTOR, name: 'A Director' });
  await db.insert(titlePeople).values({ titleId: FILM, personId: DIRECTOR, role: 'director' });
});

describe('expand tmdb_related', () => {
  it('stores related titles with full details and their seed, matching by type and TMDB id', async () => {
    const client = fakeClient();
    client.fetchSimilarMovies.mockResolvedValue(films(502));
    // Film 501, series 501, the unwatched film and similar film 502; 600 has no IMDb id
    await expect(related(client)).resolves.toEqual({ rowsRead: 5, rowsWritten: 3, rowsSkipped: 1 });

    const { titles: stored, sources, related: links } = await contents();
    expect(stored.find((title) => title.imdbId === NEW_FILM)).toMatchObject({
      tmdbId: 501,
      type: 'movie',
      name: 'Film 501',
      // That of the details, read after the list's
      popularity: recordedFilm.popularity,
      releaseDate: recordedFilm.release_date,
      enrichedAt: expect.any(Date),
    });
    expect(stored.find((title) => title.imdbId === NEW_SERIES)).toMatchObject({ tmdbId: 501, type: 'series' });
    expect(stored.some((title) => title.tmdbId === 600)).toBe(false);
    expect(links.filter((row) => row.seedTitleId === SERIES)).toMatchObject([{ titleId: NEW_SERIES }]);
    expect(sources).toHaveLength(4);
    // Similar titles get a source row and no link: the naive ranking counts links
    expect(links.map((row) => row.titleId)).toEqual([UNWATCHED, NEW_FILM, NEW_SERIES]);
    expect(stored.filter((title) => title.expandedAt).map((title) => title.imdbId)).toEqual([FILM, SERIES]);
    // The known pair needed no lookup
    expect(client.fetchExternalIds).not.toHaveBeenCalledWith('movie', 102, expect.anything());
  });

  it('fetches nothing and writes nothing the second time', async () => {
    await related();
    const before = await contents();
    const client = fakeClient();
    await expect(related(client)).resolves.toEqual({ rowsRead: 0, rowsWritten: 0, rowsSkipped: 0 });
    for (const request of Object.values(client)) expect(request).not.toHaveBeenCalled();
    expect(await contents()).toEqual(before);
  });

  it('reaches a seed expanded before this job first ran, once', async () => {
    await db.update(titles).set({ expandedAt: new Date('2026-01-01') }).where(eq(titles.imdbId, FILM));
    const run = async () => {
      const client = fakeClient();
      await withJobRun(db, 'expand tmdb_related', () => related(client));
      return client;
    };
    expect((await run()).fetchSimilarMovies).toHaveBeenCalledOnce();
    expect((await run()).fetchSimilarMovies).not.toHaveBeenCalled();
    expect(await db.select().from(jobRuns)).toHaveLength(2);
  });

  it('counts the new titles fetched at the same time', async () => {
    const client = fakeClient();
    client.fetchMovieRecommendations.mockResolvedValue(films(1, 2, 3, 4, 5, 6));
    // Held back and released together, so that the writes overlap as they do against TMDB
    const gate = sleep(600);
    client.fetchExternalIds.mockImplementation(async (type, id) => {
      await gate;
      return externalIdsSchema.parse({ id, imdb_id: imdbId(type, id) });
    });
    // The six films and the series
    await expect(related(client)).resolves.toMatchObject({ rowsWritten: 7 });
  });

  it('asks again once after a failed request', async () => {
    const client = fakeClient();
    client.fetchSeriesRecommendations.mockRejectedValueOnce(new Error('TMDB /tv/101/recommendations returned HTTP 500'));
    await expect(related(client)).resolves.toMatchObject({ rowsWritten: 2 });
    expect(client.fetchSeriesRecommendations).toHaveBeenCalledTimes(2);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('succeeds with a warning when one seed keeps failing, and reads it on the next run', async () => {
    const client = fakeClient();
    client.fetchSeriesRecommendations.mockRejectedValue(new Error('TMDB /tv/101/recommendations returned HTTP 500'));
    await expect(related(client)).resolves.toMatchObject({ rowsWritten: 1 });
    expect(client.fetchSeriesRecommendations).toHaveBeenCalledTimes(2);
    expect(console.warn).toHaveBeenLastCalledWith(expect.stringMatching(/^expand: 1 of \d+ titles and lists failed/));
    expect((await contents()).related).toHaveLength(2);
    await expect(related()).resolves.toMatchObject({ rowsRead: 1, rowsWritten: 1 });
  });

  it('writes no link for a seed that fails part way, and stores all its links on the next run', async () => {
    const client = fakeClient();
    client.fetchMovieRecommendations.mockResolvedValue(films(501, 502));
    client.fetchExternalIds.mockImplementation(async (type, id) => {
      if (type === 'movie' && id === 502) throw new Error('TMDB /movie/502/external_ids returned HTTP 500');
      return externalIdsSchema.parse({ id, imdb_id: imdbId(type, id) });
    });
    const seedLinks = async () => (await contents()).related.filter((row) => row.seedTitleId === FILM);

    await related(client);
    expect(await seedLinks()).toEqual([]);
    expect((await contents()).titles.find((title) => title.imdbId === FILM)?.expandedAt).toBeNull();

    const healthy = fakeClient();
    healthy.fetchMovieRecommendations.mockResolvedValue(films(501, 502));
    await related(healthy);
    expect(await seedLinks()).toHaveLength(2);
  });

  it('fails when TMDB rejects the key', async () => {
    const client = fakeClient();
    client.fetchMovieRecommendations.mockRejectedValue(new Error('TMDB /movie/101 returned HTTP 401'));
    await expect(related(client)).rejects.toThrow('HTTP 401');
    expect(client.fetchSeriesRecommendations).not.toHaveBeenCalled();
  });
});

describe('expand with all sources', () => {
  const idsOf = (source: string, rows: (typeof titleSources.$inferSelect)[]) =>
    rows.filter((row) => row.source === source).map((row) => row.titleId).sort();
  const expected = (filmResults: { id: number }[], showResults: { id: number }[]) =>
    [...filmResults.map(({ id }) => imdbId('movie', id)), ...showResults.map(({ id }) => imdbId('series', id))].sort();
  const directed = credits.crew.filter((credit) => credit.job === 'Director');

  it('adds the titles of each source, and one title with two rows when two sources return it', async () => {
    const client = recordedClient();
    client.fetchTrendingMovies.mockResolvedValue(
      moviePageSchema.parse(page([...trendingFilms.results, film(501)])),
    );
    await expand(db, ALL, client);

    const { titles: stored, sources } = await contents();
    expect(idsOf('tmdb_related', sources)).toEqual([NEW_FILM, NEW_SERIES, UNWATCHED].sort());
    expect(idsOf('tmdb_discover', sources)).toEqual(expected(discoverFilms.results, discoverShows.results));
    expect(idsOf('tmdb_trending', sources)).toEqual(
      expected([...trendingFilms.results, film(501)], trendingShows.results),
    );
    expect(idsOf('people', sources)).toEqual(expected(directed, []));
    expect(stored.filter((title) => title.imdbId === NEW_FILM)).toHaveLength(1);
    expect(sources.filter((row) => row.titleId === NEW_FILM).map((row) => row.source).sort()).toEqual([
      'tmdb_related',
      'tmdb_trending',
    ]);
    // Only the titles the library already held are without details
    expect(stored.filter((title) => !title.enrichedAt).map((title) => title.imdbId)).toEqual([FILM, UNWATCHED, SERIES]);
  });

  it('counts each source', async () => {
    await expand(db, ALL, recordedClient());
    const lines = vi.mocked(console.log).mock.calls.map(([line]) => String(line));
    expect(lines).toContain('expand tmdb_related: 4 found, 2 added, 1 already known, 1 skipped, 0 failed');
    expect(lines).toContain('expand tmdb_discover: 6 found, 6 added, 0 already known, 0 skipped, 0 failed');
    expect(lines.filter((line) => line.startsWith('expand '))).toHaveLength(4);
  });

  it('leaves the same rows and asks for no details the second time', async () => {
    await expand(db, ALL, recordedClient());
    const before = await contents();
    const client = recordedClient();
    await expect(expand(db, ALL, client)).resolves.toMatchObject({ rowsWritten: 0 });
    expect(client.fetchMovie).not.toHaveBeenCalled();
    expect(client.fetchSeries).not.toHaveBeenCalled();
    expect(await contents()).toEqual(before);
  });

  it('keeps the complete titles of a run that fails, and stores the rest on the next one', async () => {
    const client = fakeClient();
    client.discoverMovies.mockResolvedValue(films(1, 2, 3, 4));
    let calls = 0;
    client.fetchMovie.mockImplementation(async (id) => {
      if (++calls > 2) throw new Error(`TMDB /movie/${id} returned HTTP 500`);
      return { ...recordedFilm, id, title: `Film ${id}` };
    });
    await expect(withJobRun(db, 'expand tmdb_discover', () => expand(db, ['tmdb_discover'], client))).rejects.toThrow(
      'titles and lists failed',
    );
    expect(await db.select().from(jobRuns)).toMatchObject([{ outcome: 'failed' }]);
    const stored = (await contents()).titles.filter((title) => title.imdbId.startsWith('tt81'));
    expect(stored).toHaveLength(2);
    expect(stored.every((title) => title.enrichedAt && title.originalLanguage)).toBe(true);

    const healthy = fakeClient();
    healthy.discoverMovies.mockResolvedValue(films(1, 2, 3, 4));
    await expect(expand(db, ['tmdb_discover'], healthy)).resolves.toMatchObject({ rowsWritten: 2 });
    expect(healthy.fetchMovie).toHaveBeenCalledTimes(2);
  });

  it('stops at once during an outage', async () => {
    const client = fakeClient();
    client.discoverMovies.mockImplementation(async (_region, _filters, page) => {
      if (page > 1) throw new Error('TMDB /discover/movie returned HTTP 429');
      return { ...films(1), total_pages: 500 };
    });
    await expect(expand(db, ['tmdb_discover'], client)).rejects.toThrow('HTTP 429');
    expect(client.discoverMovies).toHaveBeenCalledTimes(51);
    expect(client.discoverSeries).not.toHaveBeenCalled();
    expect((await contents()).titles.some((title) => title.tmdbId === 1 && title.enrichedAt)).toBe(true);
  });

  it('counts a title that fails in one list and is stored from the next', async () => {
    const client = fakeClient();
    client.discoverMovies.mockResolvedValue(films(1));
    client.fetchExternalIds.mockRejectedValueOnce(new Error('TMDB /movie/1/external_ids returned HTTP 429'));
    await expect(expand(db, ['tmdb_discover'], client)).resolves.toEqual({ rowsRead: 1, rowsWritten: 1, rowsSkipped: 0 });
  });

  it.each(['FR', 'GB'])('asks for every list of films in the configured region, %s, and for the series once', async (region) => {
    const path = join(tmpdir(), `stralgo-expand-${process.pid}-${region}.json`);
    writeFileSync(path, JSON.stringify({ viewers: [{ slug: 'alex', name: 'Alex' }], region }));
    vi.stubEnv('CONFIG_PATH', path);
    const client = fakeClient();
    await expand(db, ['tmdb_discover'], client);
    expect(client.discoverMovies.mock.calls.map(([first]) => first)).toEqual(Array(3).fill(region));
    expect(client.discoverSeries).toHaveBeenCalledTimes(3);
  });
});

describe('expand people, a named or learned actor', () => {
  const ACTOR = 7001;
  // 901 has the actor in its cast, 902 only as a guest far down the billing, 903 not among the stored people
  const actorCredits = personCreditsSchema.parse({
    cast: [901, 902, 903].map((id) => ({ ...film(id), media_type: 'movie', vote_count: id })),
    crew: [],
  });
  const actorClient = () => {
    const client = fakeClient();
    client.fetchPersonCredits.mockImplementation(async () => actorCredits);
    client.fetchMovie.mockImplementation(async (id) => ({
      ...recordedFilm,
      id,
      title: `Film ${id}`,
      credits: {
        cast: [{ id: id === 903 ? 1 : ACTOR, name: 'An Actor', order: id === 902 ? 600 : 0 }],
        crew: [],
      },
    }));
    return client;
  };
  const added = async () =>
    (await db.select().from(titleSources).where(eq(titleSources.source, 'people')).orderBy(asc(titleSources.titleId)))
      .map((row) => row.titleId);
  const favour = async () => {
    const [viewer] = await db.select().from(viewers);
    await db.insert(personTastes).values({ viewerId: viewer!.id, personId: ACTOR });
  };

  beforeEach(async () => {
    await db.delete(titlePeople);
    await db.insert(people).values({ id: ACTOR, name: 'An Actor' });
    await db.insert(viewers).values({ slug: 'alex', name: 'Alex', position: 0 });
  });

  const expectTheirWork = async () => {
    await expand(db, ['people'], actorClient());
    expect(await added()).toEqual([imdbId('movie', 901)]);
    const stored = (await db.select().from(titles)).map((title) => title.tmdbId);
    expect(stored).not.toContain(902);
    expect(stored).not.toContain(903);

    const before = await contents();
    await expect(expand(db, ['people'], actorClient())).resolves.toMatchObject({ rowsWritten: 0 });
    expect(await contents()).toEqual(before);
  };

  it('adds a named favourite’s titles where they are in the stored cast, once', async () => {
    await favour();
    await expectTheirWork();
  });

  it('adds a learned actor’s titles', async () => {
    await db.insert(librarySnapshots).values(item(UNWATCHED, 'movie', 1));
    await db.insert(titlePeople).values(
      [FILM, UNWATCHED].map((titleId) => ({ titleId, personId: ACTOR, role: 'cast' as const, billingOrder: 0 })),
    );
    await expectTheirWork();
  });

  it('walks past guest spots to the roles with fewer votes, over 60 titles at most', async () => {
    await favour();
    // 70 titles by falling votes: the first 40 are guest spots, and one is billed too low to be looked up
    const ids = Array.from({ length: 70 }, (_, index) => 1000 + index);
    const client = actorClient();
    client.fetchPersonCredits.mockImplementation(async () =>
      personCreditsSchema.parse({
        cast: [
          { ...film(999), media_type: 'movie', vote_count: 500, order: 30 },
          ...ids.map((id, index) => ({ ...film(id), media_type: 'movie', vote_count: 100 - index })),
        ],
        crew: [],
      }),
    );
    client.fetchMovie.mockImplementation(async (id) => ({
      ...recordedFilm,
      id,
      credits: { cast: [{ id: ACTOR, name: 'An Actor', order: id < 1040 ? 600 : 0 }], crew: [] },
    }));
    await expand(db, ['people'], client);

    expect(await added()).toEqual(ids.slice(40, 60).map((id) => imdbId('movie', id)).sort());
    expect(client.fetchExternalIds).toHaveBeenCalledTimes(60);
    expect(client.fetchExternalIds).not.toHaveBeenCalledWith('movie', 999, expect.anything());
    expect(console.log).toHaveBeenCalledWith(
      'expand people: 60 found, 20 added, 0 already known, 0 skipped, 0 failed, 40 without the person in the stored cast or crew',
    );
  });

  it('stops at 30 titles taken', async () => {
    await favour();
    const client = actorClient();
    client.fetchPersonCredits.mockImplementation(async () =>
      personCreditsSchema.parse({
        cast: Array.from({ length: 45 }, (_, index) => ({ ...film(2000 + index), media_type: 'movie', vote_count: 1 })),
        crew: [],
      }),
    );
    await expand(db, ['people'], client);
    expect(await added()).toHaveLength(30);
    expect(client.fetchExternalIds).toHaveBeenCalledTimes(30);
  });

  it('takes a held title only where the person is among its stored people', async () => {
    await favour();
    const held = [imdbId('movie', 901)!, imdbId('movie', 902)!] as const;
    await db.insert(titles).values([
      { imdbId: held[0], name: 'Held', type: 'movie', tmdbId: 901 },
      { imdbId: held[1], name: 'Held Guest', type: 'movie', tmdbId: 902 },
    ]);
    await db.insert(titlePeople).values([
      { titleId: held[0], personId: ACTOR, role: 'cast', billingOrder: 2 },
      { titleId: held[1], personId: ACTOR, role: 'cast', billingOrder: 600 },
    ]);
    await expand(db, ['people'], actorClient());
    expect(await added()).toEqual([held[0]]);
  });
});

describe('parseSources', () => {
  it('runs tmdb_related when none is named', () => {
    expect(parseSources([])).toEqual(['tmdb_related']);
  });

  it('keeps one running order, and rejects an unknown source', () => {
    expect(parseSources(['people', 'tmdb_discover'])).toEqual(['tmdb_discover', 'people']);
    expect(() => parseSources(['library'])).toThrow();
  });
});
