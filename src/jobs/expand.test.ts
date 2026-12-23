import { setTimeout as sleep } from 'node:timers/promises';
import { asc } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { libraryItems, titleRelated, titles, titleSources } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { externalIdsSchema, moviePageSchema, seriesPageSchema } from '../sources/tmdb.js';
import { expand } from './expand.js';

const db = useTestDb();

const FILM = 'tt9900001';
const SERIES = 'tt9900014';
const UNWATCHED = 'tt9900011';
const NEW_FILM = 'tt9910501';
const NEW_SERIES = 'tt9910502';

const page = (results: object[]) => ({ page: 1, total_pages: 1, total_results: results.length, results });
const film = (id: number) => ({ id, title: `Film ${id}`, release_date: '2020-01-01', popularity: id / 100 });
const series = (id: number) => ({ id, name: `Series ${id}`, first_air_date: '2020-01-01', popularity: id / 100 });

// Film 501 and series 501 share a number; 600 has no IMDb id; 102 is the unwatched library film
const imdbIds: Record<string, string | null> = { 'movie 501': NEW_FILM, 'series 501': NEW_SERIES, 'movie 600': null };

const fakeClient = () => ({
  fetchMovieRecommendations: vi.fn(async () => moviePageSchema.parse(page([film(501), film(600), film(102)]))),
  fetchSeriesRecommendations: vi.fn(async () => seriesPageSchema.parse(page([series(501)]))),
  fetchExternalIds: vi.fn(async (type: string, id: number) =>
    externalIdsSchema.parse({ id, imdb_id: imdbIds[`${type} ${id}`] }),
  ),
});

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
  sources: await db.select().from(titleSources).orderBy(asc(titleSources.titleId)),
  related: await db.select().from(titleRelated).orderBy(asc(titleRelated.titleId)),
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
  await db.insert(libraryItems).values([item(FILM, 'movie', 1), item(SERIES, 'series', 1), item(UNWATCHED, 'movie', 0)]);
});

describe('expand', () => {
  it('adds related titles with their seed, matching by type and TMDB id', async () => {
    const client = fakeClient();
    await expect(expand(client)).resolves.toEqual({ rowsRead: 2, rowsWritten: 2, rowsSkipped: 1 });

    const { titles: stored, sources, related } = await contents();
    expect(stored.find((title) => title.imdbId === NEW_FILM)).toMatchObject({
      tmdbId: 501,
      type: 'movie',
      name: 'Film 501',
      popularity: 5.01,
      enrichedAt: null,
    });
    expect(stored.find((title) => title.imdbId === NEW_SERIES)).toMatchObject({ tmdbId: 501, type: 'series' });
    expect(sources.filter((row) => row.source === 'tmdb_related')).toMatchObject([
      { titleId: UNWATCHED, seedTitleId: FILM },
      { titleId: NEW_FILM, seedTitleId: FILM },
      { titleId: NEW_SERIES, seedTitleId: SERIES },
    ]);
    expect(related).toHaveLength(3);
    expect(stored.filter((title) => title.expandedAt).map((title) => title.imdbId)).toEqual([FILM, SERIES]);
    // The known pair needed no lookup
    expect(client.fetchExternalIds).not.toHaveBeenCalledWith('movie', 102, expect.anything());
  });

  it('fetches nothing and writes nothing the second time', async () => {
    await expand(fakeClient());
    const before = await contents();
    const client = fakeClient();
    await expect(expand(client)).resolves.toEqual({ rowsRead: 0, rowsWritten: 0, rowsSkipped: 0 });
    for (const request of Object.values(client)) expect(request).not.toHaveBeenCalled();
    expect(await contents()).toEqual(before);
  });

  it('counts the new titles of seeds expanded at the same time', async () => {
    const ids = [1, 2, 3, 4, 5, 6];
    await db.insert(titles).values(
      ids.map((n) => ({ imdbId: `tt992000${n}`, name: 'Seed', type: 'movie' as const, tmdbId: 200 + n })),
    );
    await db.insert(libraryItems).values(ids.map((n) => item(`tt992000${n}`, 'movie', 1)));
    const client = {
      ...fakeClient(),
      fetchMovieRecommendations: vi.fn(async (id: number) => moviePageSchema.parse(page([film(id + 1000)]))),
    };
    // Held back and released together, so that the writes overlap as they do against TMDB
    const gate = sleep(600);
    client.fetchExternalIds.mockImplementation(async (_type, id) => {
      await gate;
      return externalIdsSchema.parse({ id, imdb_id: `tt993${String(id).padStart(4, '0')}` });
    });
    // The six films, the seed film and the series
    await expect(expand(client)).resolves.toMatchObject({ rowsWritten: 8 });
  });

  it('leaves a seed unexpanded when its request fails, and expands the rest', async () => {
    const client = fakeClient();
    client.fetchSeriesRecommendations.mockRejectedValue(new Error('TMDB /tv/101/recommendations returned HTTP 500'));
    await expect(expand(client)).resolves.toMatchObject({ rowsWritten: 1 });
    await expect(expand(fakeClient())).resolves.toMatchObject({ rowsRead: 1, rowsWritten: 1 });
  });

  it('writes nothing for a seed that fails part way, and stores all its links on the next run', async () => {
    const recommend = vi.fn(async () => moviePageSchema.parse(page([film(501), film(502)])));
    const lookUp = (failing: boolean) =>
      vi.fn(async (type: string, id: number) => {
        if (failing && type === 'movie' && id === 502) throw new Error('TMDB /movie/502/external_ids returned HTTP 500');
        return externalIdsSchema.parse({ id, imdb_id: id === 502 ? 'tt9910503' : imdbIds[`${type} ${id}`] });
      });
    const seedLinks = async () => (await contents()).related.filter((row) => row.seedTitleId === FILM);

    await expand({ ...fakeClient(), fetchMovieRecommendations: recommend, fetchExternalIds: lookUp(true) });
    expect(await seedLinks()).toEqual([]);
    expect((await contents()).titles.find((title) => title.imdbId === FILM)?.expandedAt).toBeNull();

    await expand({ ...fakeClient(), fetchMovieRecommendations: recommend, fetchExternalIds: lookUp(false) });
    expect((await seedLinks()).map((row) => row.titleId)).toEqual([NEW_FILM, 'tt9910503']);
  });

  it('fails when TMDB rejects the key', async () => {
    const client = fakeClient();
    client.fetchMovieRecommendations.mockRejectedValue(new Error('TMDB /movie/101 returned HTTP 401'));
    await expect(expand(client)).rejects.toThrow('HTTP 401');
  });
});
