import { readFileSync } from 'node:fs';
import { asc, desc, eq, getTableName, sql } from 'drizzle-orm';
import type { PgInsertValue } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { loadConfig } from '../config.js';
import { homeRelease } from '../db/home-releases.js';
import { withJobRun } from '../db/job-run.js';
import {
  collections,
  companies,
  genres,
  jobRuns,
  keywords,
  jobRunCounts,
  librarySnapshots,
  networks,
  people,
  seriesEpisodes,
  titleCompanies,
  titleCountries,
  titleGenres,
  titleHomeReleases,
  titleKeywords,
  titleNetworks,
  titlePeople,
  titles,
} from '../db/schema/index.js';
import { saveSettings } from '../db/settings.js';
import { useTestDb } from '../db/test-db.js';
import { params } from '../engine/params.js';
import { fetchSeriesMeta, libraryItemSchema } from '../sources/stremio.js';
import { externalIdsSchema, findSchema, movieSchema, releaseDatesSchema, seasonSchema, searchSeries, seriesPageSchema, seriesSchema } from '../sources/tmdb.js';
import { enrich, OUTAGE_FAILURES } from './enrich.js';
import { toEpisodeRows } from './episode-rows.js';
import { isImdbId, toLibraryRow } from './library-row.js';
import { entry, results } from './test-split.js';

const db = useTestDb();

const load = (name: string): unknown => JSON.parse(readFileSync(`fixtures/tmdb/${name}.json`, 'utf8'));
const movie = (id: number) => movieSchema.parse(load(`movie-${id}`));
const series = (id: number) => seriesSchema.parse(load(`tv-${id}`));

const FILM = 'tt0034583';
const OTHER_FILM = 'tt0052357';
const SERIES = 'tt0185906';
const UNKNOWN = 'tt9900001';
const known = [FILM, OTHER_FILM, 'tt0118799', SERIES, 'tt5491994'];
const films = [FILM, OTHER_FILM, 'tt0118799'];

const librarySeasons = z
  .record(z.string(), z.array(seasonSchema))
  .parse(load('library-seasons'));
// The synthetic series have no TMDB record, so each takes a made-up id from its IMDb id
const fakeTmdbId = (imdbId: string) => Number(imdbId.slice(2));
const seasonsOf = (tmdbId: number) => librarySeasons[`tt${tmdbId}`] ?? [];

const fakeClient = () => ({
  fetchSeasonList: vi.fn(async (id: number) => ({
    seasons: seasonsOf(id).map((season) => ({ season_number: season.episodes[0]!.season_number })),
  })),
  fetchSeasons: vi.fn(async (id: number) => seasonsOf(id)),
  findByImdbId: vi.fn(async (imdbId: string) =>
    findSchema.parse(
      imdbId === UNKNOWN ? { movie_results: [], tv_results: [], tv_episode_results: [] } : load(`find-${imdbId}`),
    ),
  ),
  fetchMovie: vi.fn(async (id: number) => movie(id)),
  fetchSeries: vi.fn(async (id: number) => series(id)),
  fetchReleaseDates: vi.fn(async (id: number) => releaseDatesSchema.parse(load(`movie-${id}-release_dates`))),
  // No series here has another of its name (SPEC §4.1)
  searchSeries: vi.fn<typeof searchSeries>(async () => seriesPageSchema.parse({ page: 1, total_pages: 1, total_results: 0, results: [] })),
  fetchExternalIds: vi.fn(async (_type: string, id: number) => externalIdsSchema.parse({ id })),
  fetchSeriesMeta: vi.fn<typeof fetchSeriesMeta>(async () => ({ videos: [] })),
});

const run = (client = fakeClient(), cap?: number) => withJobRun(db, 'enrich', () => enrich(db, client, cap));

const add = (...ids: string[]) =>
  db.insert(titles).values(
    ids.map((imdbId) => ({ imdbId, name: 'Unnamed', type: films.includes(imdbId) ? ('movie' as const) : ('series' as const) })),
  );
const title = async (imdbId: string) => (await db.select().from(titles).where(eq(titles.imdbId, imdbId)))[0]!;
const lastRun = async () => (await db.select().from(jobRuns).orderBy(desc(jobRuns.id)).limit(1))[0];
const lastCounters = async () => {
  const { id } = (await lastRun())!;
  const counts = await db.select().from(jobRunCounts).where(eq(jobRunCounts.jobRunId, id));
  return Object.fromEntries(counts.map(({ counter, value }) => [counter, value]));
};
const enrichedCount = () => db.$count(titles, sql`${titles.enrichedAt} is not null`);

const tables = [collections, companies, genres, keywords, people, networks, titleCompanies, titleGenres, titleKeywords, titlePeople, titleNetworks, titleCountries, titleHomeReleases];
const rowCounts = async () =>
  Object.fromEntries(await Promise.all(tables.map(async (table) => [getTableName(table), await db.$count(table)])));
const contents = async () => ({
  titles: await db.select().from(titles).orderBy(asc(titles.imdbId)),
  counts: await rowCounts(),
});

const links = async (imdbId: string) => ({
  genres: (
    await db.select().from(titleGenres).where(eq(titleGenres.titleId, imdbId)).orderBy(titleGenres.genreId)
  ).map((row) => row.genreId),
  keywords: (
    await db.select().from(titleKeywords).where(eq(titleKeywords.titleId, imdbId)).orderBy(titleKeywords.keywordId)
  ).map((row) => row.keywordId),
  cast: await db
    .select({ name: people.name, billingOrder: titlePeople.billingOrder })
    .from(titlePeople)
    .innerJoin(people, eq(people.id, titlePeople.personId))
    .where(sql`${titlePeople.titleId} = ${imdbId} and ${titlePeople.role} = 'cast'`)
    .orderBy(asc(titlePeople.billingOrder)),
  crew: await db
    .select({ name: people.name, role: titlePeople.role })
    .from(titlePeople)
    .innerJoin(people, eq(people.id, titlePeople.personId))
    .where(sql`${titlePeople.titleId} = ${imdbId} and ${titlePeople.role} <> 'cast'`)
    .orderBy(people.id, titlePeople.role),
  networks: (
    await db.select().from(titleNetworks).where(eq(titleNetworks.titleId, imdbId)).orderBy(titleNetworks.networkId)
  ).map((row) => row.networkId),
  countries: (
    await db.select().from(titleCountries).where(eq(titleCountries.titleId, imdbId)).orderBy(titleCountries.countryCode)
  ).map((row) => row.countryCode),
});

const sorted = (values: number[]) => [...values].sort((a, b) => a - b);

beforeEach(() => {
  vi.stubEnv('TMDB_API_KEY', 'dummy-key');
  vi.stubEnv('CONFIG_PATH', 'config.example.json');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('enrich', () => {
  it('writes a new film: scalars, genres, keywords, countries, five cast and directors', async () => {
    await add(FILM);
    const client = fakeClient();
    await run(client);
    const source = movie(289);

    expect(await title(FILM)).toMatchObject({
      tmdbId: 289,
      type: 'movie',
      name: source.title,
      originalLanguage: 'en',
      releaseDate: '1943-01-15',
      runtime: 102,
      overview: source.overview,
      tagline: source.tagline,
      tmdbVoteAverage: source.vote_average,
      enrichFailedAt: null,
    });
    expect((await title(FILM)).enrichedAt).toBeInstanceOf(Date);
    const stored = await links(FILM);
    expect(sorted(stored.genres)).toEqual(sorted(source.genres.map((genre) => genre.id)));
    expect(sorted(stored.keywords)).toEqual(sorted(source.keywords.keywords.map((keyword) => keyword.id)));
    expect(stored.cast).toEqual(source.credits.cast.slice(0, 5).map(({ name, order }) => ({ name, billingOrder: order })));
    expect(stored.crew).toEqual([{ name: 'Michael Curtiz', role: 'director' }]);
    expect(stored.countries).toEqual(['US']);
    expect(stored.networks).toEqual([]);
    const { language, region } = loadConfig('config.example.json');
    expect(client.fetchMovie).toHaveBeenCalledWith(289, { apiKey: 'dummy-key', language, region });
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: 1, rowsWritten: 1, rowsSkipped: 0 });
  });

  it('keeps the photo the credits name for each person, and a reply that names none leaves it', async () => {
    await add(FILM);
    await run();
    const [first] = movie(289).credits.cast;
    const person = async () => (await db.select().from(people).where(eq(people.id, first!.id)))[0]!;
    const stored = await person();
    expect(stored).toMatchObject({ profilePath: first!.profile_path, profileFetchedAt: expect.any(Date) });

    const client = fakeClient();
    client.fetchMovie.mockImplementation(async (id) => {
      const found = movie(id);
      const cast = found.credits.cast.map((member) => ({ ...member, profile_path: undefined }));
      return { ...found, credits: { ...found.credits, cast } };
    });
    await db.update(titles).set({ enrichedAt: null }).where(eq(titles.imdbId, FILM));
    await run(client);
    expect(await person()).toEqual(stored);
  });

  it('asks in the language and region that were saved in the app', async () => {
    const file = loadConfig('config.example.json');
    await saveSettings(db, { region: 'FR', language: 'fr-FR' }, file, {});
    await add(FILM);
    const client = fakeClient();
    await run(client);

    expect(client.fetchMovie).toHaveBeenCalledWith(289, { apiKey: 'dummy-key', language: 'fr-FR', region: 'FR' });
  });

  it('writes a series: last episode runtime, creators and networks', async () => {
    await add(SERIES, 'tt5491994');
    await run();

    expect(await title(SERIES)).toMatchObject({
      tmdbId: 4613,
      type: 'series',
      releaseDate: '2001-09-09',
      runtime: 63,
    });
    const stored = await links(SERIES);
    expect(stored.networks).toEqual([49]);
    expect(stored.cast).toHaveLength(5);
    const creators = series(68595)
      .created_by.toSorted((a, b) => a.id - b.id)
      .map(({ name }) => ({ name, role: 'creator' }));
    expect((await links('tt5491994')).crew).toEqual(creators);
  });

  it('takes the type TMDB lists', async () => {
    await db.insert(titles).values({ imdbId: FILM, name: 'Unnamed', type: 'series' });
    await run();

    expect(await title(FILM)).toMatchObject({ type: 'movie', tmdbId: 289 });
  });

  it('selects nothing and writes nothing the second time', async () => {
    await add(...known);
    await run();
    const before = await contents();
    const client = fakeClient();
    await run(client);

    expect(await contents()).toEqual(before);
    expect(client.findByImdbId).not.toHaveBeenCalled();
    expect(client.fetchMovie).not.toHaveBeenCalled();
    expect(client.fetchSeries).not.toHaveBeenCalled();
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: 0, rowsWritten: 0 });
  });

  it('keeps the same row counts on a forced re-enrich, without resolving again', async () => {
    await add(...known);
    await run();
    const before = await rowCounts();
    await db.update(titles).set({ enrichedAt: null }).where(eq(titles.imdbId, SERIES));
    const client = fakeClient();
    await run(client);

    expect(await rowCounts()).toEqual(before);
    expect(client.findByImdbId).not.toHaveBeenCalled();
    expect(client.fetchSeries).toHaveBeenCalledOnce();
    expect(await lastRun()).toMatchObject({ rowsRead: 1, rowsWritten: 1 });
  });

  it('replaces links that TMDB no longer lists', async () => {
    await add(FILM);
    await run();
    await db.update(titles).set({ enrichedAt: null });
    const client = fakeClient();
    client.fetchMovie.mockResolvedValue({ ...movie(289), genres: [], keywords: { keywords: [] } });
    await run(client);

    expect(await links(FILM)).toMatchObject({ genres: [], keywords: [] });
    expect(await db.$count(titlePeople)).toBe(6);
  });

  it('refreshes recent titles enriched over 30 days ago, and the others over `tmdb_refresh_days` ago', async () => {
    const daysAgo = (days: number) => sql`now() - make_interval(days => ${days})`;
    const dateAgo = (days: number) => sql`current_date - ${days}::int`;
    await add(...known);
    const set = (imdbId: string, released: number, enriched: number) =>
      db
        .update(titles)
        .set({ releaseDate: dateAgo(released), enrichedAt: daysAgo(enriched) })
        .where(eq(titles.imdbId, imdbId));
    await set(FILM, 100, 31);
    await set(OTHER_FILM, -60, 31);
    await set('tt0118799', 400, 31);
    await set(SERIES, 100, 29);
    await set('tt5491994', 400, params.tmdb_refresh_days + 1);
    const client = fakeClient();
    await run(client);

    expect(await lastRun()).toMatchObject({ rowsRead: 3, rowsWritten: 3 });
    expect(client.fetchMovie.mock.calls.map(([id]) => id).sort()).toEqual([289, 426].sort());
    expect(client.fetchSeries).toHaveBeenCalledOnce();
  });

  it('skips an unresolvable title, enriches the rest and retries it a week later', async () => {
    await add(FILM, OTHER_FILM, 'tt0118799', SERIES, UNKNOWN);
    await run();

    expect(await enrichedCount()).toBe(4);
    expect(await title(UNKNOWN)).toMatchObject({ enrichedAt: null, tmdbId: null });
    expect((await title(UNKNOWN)).enrichFailedAt).toBeInstanceOf(Date);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: 5, rowsWritten: 4, rowsSkipped: 1 });

    await run();
    expect(await lastRun()).toMatchObject({ rowsRead: 0 });

    await db.update(titles).set({ enrichFailedAt: sql`now() - interval '8 days'` }).where(eq(titles.imdbId, UNKNOWN));
    await run();
    expect(await lastRun()).toMatchObject({ rowsRead: 1, rowsSkipped: 1 });
  });

  it('counts a title whose TMDB id another title holds as failed, and continues', async () => {
    await db.insert(titles).values({ imdbId: UNKNOWN, tmdbId: 289, name: 'Holder', type: 'movie', enrichedAt: new Date() });
    await db.insert(titles).values({ imdbId: FILM, name: 'Unnamed', type: 'movie' });
    await add(SERIES);
    await run();

    expect(await title(FILM)).toMatchObject({ tmdbId: null, enrichedAt: null });
    expect((await title(FILM)).enrichFailedAt).toBeInstanceOf(Date);
    expect((await title(SERIES)).enrichedAt).toBeInstanceOf(Date);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: 2, rowsWritten: 1, rowsSkipped: 0 });
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('already held'));
  });

  it('keeps the type of a title when another title holds the pair TMDB lists', async () => {
    await db.insert(titles).values([
      { imdbId: UNKNOWN, tmdbId: 289, name: 'Holder', type: 'movie', enrichedAt: new Date() },
      { imdbId: FILM, name: 'Unnamed', type: 'series' },
    ]);
    await run();

    expect(await title(FILM)).toMatchObject({ type: 'series', tmdbId: null, enrichedAt: null });
    expect((await title(FILM)).enrichFailedAt).toBeInstanceOf(Date);
    expect(await title(UNKNOWN)).toMatchObject({ type: 'movie', tmdbId: 289 });
  });

  it('gives the pair to one title when two in the same run resolve to it', async () => {
    await db.insert(titles).values([FILM, UNKNOWN].map((imdbId) => ({ imdbId, name: 'Unnamed', type: 'movie' as const })));
    const client = fakeClient();
    client.findByImdbId.mockResolvedValue(findSchema.parse(load(`find-${FILM}`)));
    await run(client);

    const rows = [await title(FILM), await title(UNKNOWN)];
    expect(rows.filter((row) => row.enrichedAt && row.tmdbId === 289)).toHaveLength(1);
    expect(rows.filter((row) => row.enrichFailedAt && row.tmdbId === null)).toHaveLength(1);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: 2, rowsWritten: 1, rowsSkipped: 0 });
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('already held'));
  });

  it('leaves a title pending when its request fails, with nothing half written', async () => {
    await add(FILM, SERIES);
    const client = fakeClient();
    client.fetchMovie.mockRejectedValue(new Error('TMDB /movie/289 returned HTTP 500'));
    await run(client);

    expect(await title(FILM)).toMatchObject({ enrichedAt: null, enrichFailedAt: null, tmdbId: null });
    expect(await db.$count(titleGenres, eq(titleGenres.titleId, FILM))).toBe(0);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: 2, rowsWritten: 1, rowsSkipped: 0 });
    await run();
    expect(await lastRun()).toMatchObject({ rowsRead: 1, rowsWritten: 1 });
  });

  it('rolls back a title whose write fails half way, and continues', async () => {
    await add(FILM, SERIES);
    await run();
    await db.update(titles).set({ enrichedAt: null });
    const before = { title: await title(FILM), links: await links(FILM) };
    const client = fakeClient();
    // Too large for the id column, so the write fails after the title and its old links have changed
    client.fetchMovie.mockResolvedValue({
      ...movie(289),
      title: 'Renamed',
      genres: [],
      keywords: { keywords: [{ id: 3_000_000_000, name: 'Out of range' }] },
    });
    await run(client);

    expect({ title: await title(FILM), links: await links(FILM) }).toEqual(before);
    expect((await title(SERIES)).enrichedAt).toBeInstanceOf(Date);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: 2, rowsWritten: 1, rowsSkipped: 0 });
  });

  it.each([
    ['a stored TMDB id', 289],
    ['a TMDB id it has just resolved', null],
  ])('skips a title when TMDB answers 404 for %s, and retries it a week later', async (_, tmdbId) => {
    await db.insert(titles).values({ imdbId: FILM, tmdbId, name: 'Unnamed', type: 'movie' });
    await add(SERIES);
    const client = fakeClient();
    client.fetchMovie.mockRejectedValue(new Error('TMDB /movie/289 returned HTTP 404'));
    await run(client);

    expect(await title(FILM)).toMatchObject({ tmdbId, enrichedAt: null });
    expect((await title(FILM)).enrichFailedAt).toBeInstanceOf(Date);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: 2, rowsWritten: 1, rowsSkipped: 1 });

    await run(client);
    expect(await lastRun()).toMatchObject({ rowsRead: 0 });
    await db.update(titles).set({ enrichFailedAt: sql`now() - interval '8 days'` }).where(eq(titles.imdbId, FILM));
    await run();
    expect(await title(FILM)).toMatchObject({ tmdbId: 289, enrichFailedAt: null });
  });

  it('fails the job when TMDB rejects the key', async () => {
    await add(...known);
    const client = fakeClient();
    client.findByImdbId.mockRejectedValue(new Error('TMDB /find returned HTTP 401'));

    await expect(run(client)).rejects.toThrow('HTTP 401');
    expect(await lastRun()).toMatchObject({ outcome: 'failed' });
  });

  it('enriches no more than the cap in one run', async () => {
    const client = fakeClient();
    const ids = Array.from({ length: 10 }, (_, index) => `tt99000${10 + index}`);
    await db.insert(titles).values(ids.map((imdbId, index) => ({ imdbId, tmdbId: index + 1, name: 'Unnamed', type: 'movie' as const })));
    client.fetchMovie.mockImplementation(async (id) => ({ ...movie(289), id }));

    await run(client, 3);
    expect(await enrichedCount()).toBe(3);
    await run(client, 3);
    expect(await enrichedCount()).toBe(6);
    expect(await lastRun()).toMatchObject({ rowsRead: 3, rowsWritten: 3 });
  });

  it('fails with a clear message without the API key', async () => {
    vi.stubEnv('TMDB_API_KEY', undefined);

    await expect(run()).rejects.toThrow('TMDB_API_KEY is not set');
  });
});

describe('enrich: episodes', () => {
  const items = z
    .array(libraryItemSchema)
    .parse(JSON.parse(readFileSync('fixtures/stremio/library.json', 'utf8')))
    .filter((item) => isImdbId(item._id));
  const librarySeries = items.filter((item) => item.type === 'series').map((item) => item._id);
  const ABSENT = 'tt0185906';

  /** The synthetic library, already enriched, so that only the episode step has work. */
  const seed = async () => {
    await db.insert(titles).values(
      items.map((item) => ({
        imdbId: item._id,
        name: item.name,
        type: z.enum(['movie', 'series']).parse(item.type),
        tmdbId: fakeTmdbId(item._id),
        enrichedAt: new Date(),
      })),
    );
    await db.insert(librarySnapshots).values(items.map(toLibraryRow));
    await db.insert(titles).values({ imdbId: ABSENT, name: 'Unnamed', type: 'series', tmdbId: 4613, enrichedAt: new Date() });
  };
  const stored = async () =>
    db
      .select({
        titleId: seriesEpisodes.titleId,
        seasonNumber: seriesEpisodes.seasonNumber,
        episodeNumber: seriesEpisodes.episodeNumber,
        airDate: seriesEpisodes.airDate,
      })
      .from(seriesEpisodes)
      .orderBy(seriesEpisodes.titleId, seriesEpisodes.seasonNumber, seriesEpisodes.episodeNumber);
  const expected = librarySeries
    .sort()
    .flatMap((imdbId) => toEpisodeRows(imdbId, librarySeasons[imdbId] ?? []));

  it('stores every episode of every library series, removed ones included, and of no other series', async () => {
    await seed();
    const client = fakeClient();
    await run(client);

    expect(librarySeries.length).toBeGreaterThan(0);
    expect(items.some((item) => item.type === 'series' && item.removed)).toBe(true);
    expect(librarySeries.every((imdbId) => librarySeasons[imdbId]?.length)).toBe(true);
    expect(await stored()).toEqual(expected);
    expect(client.fetchSeasonList.mock.calls.map(([id]) => id)).toEqual(librarySeries.map(fakeTmdbId));
    expect(client.fetchSeasons.mock.calls.map(([id]) => id)).not.toContain(4613);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded' });
    expect(await lastCounters()).toEqual({ episodes_added: expected.length, episodes_updated: 0 });
  });

  it('writes nothing the second time', async () => {
    await seed();
    await run();
    const rowVersions = () => db.execute(sql`select ctid::text, xmin::text from series_episodes order by ctid`);
    const before = (await rowVersions()).rows;
    await run();

    expect(before).toHaveLength(expected.length);
    expect((await rowVersions()).rows).toEqual(before);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded' });
    expect(await lastCounters()).toEqual({ episodes_added: 0, episodes_updated: 0 });
  });

  it('fills in an air date that TMDB has added, and counts it as updated', async () => {
    await seed();
    await run();
    await db.update(seriesEpisodes).set({ airDate: null }).where(eq(seriesEpisodes.titleId, librarySeries[0]!));
    const changed = expected.filter((row) => row.titleId === librarySeries[0] && row.airDate).length;
    await run();

    expect(await stored()).toEqual(expected);
    expect(await lastCounters()).toEqual({ episodes_added: 0, episodes_updated: changed });
  });

  const recorded = (name: string) => [seasonSchema.parse(load(name))];
  const clientWithRecorded = (name: string) => {
    const client = fakeClient();
    client.fetchSeasonList.mockImplementation(async (id) => ({
      seasons: id === 4613 ? [{ season_number: 1 }] : seasonsOf(id).map((s) => ({ season_number: s.episodes[0]!.season_number })),
    }));
    client.fetchSeasons.mockImplementation(async (id) => (id === 4613 ? recorded(name) : seasonsOf(id)));
    return client;
  };

  it('adds exactly one row for a new episode', async () => {
    await seed();
    await db.insert(librarySnapshots).values({ ...toLibraryRow(items[0]!), titleId: ABSENT });
    await run(clientWithRecorded('tv-4613-season-1'));
    const before = await stored();
    await run(clientWithRecorded('tv-4613-season-1-extra'));
    const after = await stored();

    expect(after).toHaveLength(before.length + 1);
    expect(after).toEqual(expect.arrayContaining(before));
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded' });
    expect(await lastCounters()).toEqual({ episodes_added: 1, episodes_updated: 0 });
  });

  it('keeps the rows and succeeds on an unreadable season, refreshing the other series', async () => {
    await seed();
    await run();
    const before = await stored();
    const [first, second] = librarySeries;
    await db.delete(seriesEpisodes).where(eq(seriesEpisodes.titleId, second!));
    const client = fakeClient();
    client.fetchSeasons.mockImplementation(async (id) =>
      id === fakeTmdbId(first!)
        ? [seasonSchema.parse({ episodes: [{ season_number: 1, episode_number: '1', air_date: null }] })]
        : seasonsOf(id),
    );

    await run(client);
    expect(await stored()).toEqual(before);
    const emptied = before.filter((row) => row.titleId === second).length;
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded' });
    expect(await lastCounters()).toEqual({ episodes_added: emptied, episodes_updated: 0 });
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(`${first} episodes failed`));
  });

  it.each([404, 500])('keeps the rows and succeeds when TMDB answers %i for a series', async (status) => {
    await seed();
    await run();
    const before = await stored();
    const client = fakeClient();
    client.fetchSeasonList.mockRejectedValueOnce(new Error(`TMDB /tv/1 returned HTTP ${status}`));
    await run(client);

    expect(await stored()).toEqual(before);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded' });
  });

  it('succeeds and counts what it stored when Stremio refuses the list of a series with a namesake', async () => {
    await seed();
    vi.stubGlobal('fetch', async () => new Response('', { status: 401 }));
    const client = fakeClient();
    client.searchSeries.mockImplementation(async (name) => results(entry(99, name)));
    client.fetchSeriesMeta.mockImplementation(fetchSeriesMeta);
    await run(client);
    vi.unstubAllGlobals();

    expect(client.fetchSeriesMeta).toHaveBeenCalledTimes(librarySeries.length);
    expect(await stored()).toEqual(expected);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded' });
    expect(await lastCounters()).toEqual({ episodes_added: expected.length, episodes_updated: 0 });
  });

  it('fails the job when TMDB rejects the key', async () => {
    await seed();
    const client = fakeClient();
    client.fetchSeasonList.mockRejectedValue(new Error('TMDB /tv/1 returned HTTP 401'));

    await expect(run(client)).rejects.toThrow('HTTP 401');
    expect(client.fetchSeasonList).toHaveBeenCalledOnce();
  });
});

describe('enrich: home release dates', () => {
  const dateAgo = (days: number) => sql`current_date - ${days}::int`;
  const daysAgo = (days: number) => sql`now() - make_interval(days => ${days})`;
  const RECENT = 489999;

  /** Enriched films, so that only the release date check has work. */
  const film = (index: number, released: number, values: Partial<PgInsertValue<typeof titles>> = {}) =>
    db.insert(titles).values({
      imdbId: `tt99100${String(index).padStart(2, '0')}`,
      tmdbId: RECENT + index,
      name: 'Unnamed',
      type: 'movie',
      releaseDate: dateAgo(released),
      enrichedAt: new Date(),
      ...values,
    });
  const answering = () => {
    const client = fakeClient();
    client.fetchReleaseDates.mockImplementation(async () =>
      releaseDatesSchema.parse(load(`movie-${RECENT}-release_dates`)),
    );
    return client;
  };
  const asked = (client: ReturnType<typeof fakeClient>) =>
    client.fetchReleaseDates.mock.calls.map(([id]) => id - RECENT).sort((a, b) => a - b);
  const stored = async () =>
    db
      .select({ home: await homeRelease(db, ['GB', 'US']), checked: titles.homeReleasesReadAt })
      .from(titles)
      .orderBy(titles.imdbId);

  it('takes the date of a film it enriches from the details request, and none for a series', async () => {
    await add(FILM, SERIES);
    const client = fakeClient();
    await run(client);

    expect(await title(FILM)).toMatchObject({ homeReleaseDate: '1961-09-02' });
    expect(await title(FILM)).toMatchObject({ homeReleaseCheckedAt: expect.any(Date), homeReleasesReadAt: expect.any(Date) });
    expect(await title(SERIES)).toMatchObject({ homeReleaseDate: null, homeReleaseCheckedAt: null, homeReleasesReadAt: null });
    expect(new Set((await db.select().from(titleHomeReleases)).map(({ titleId }) => titleId))).toEqual(new Set([FILM]));
    expect(client.fetchReleaseDates).not.toHaveBeenCalled();
  });

  it('asks once about each film released in the last three years, and writes nothing the second time', async () => {
    await film(0, 30);
    await film(1, 1000);
    await film(2, -60);
    await film(3, 1200);
    await film(4, 30, { type: 'series' });
    await film(5, 30, { tmdbId: null });
    const client = answering();
    await run(client);

    expect(asked(client)).toEqual([0, 1, 2]);
    expect((await stored()).map((row) => row.home)).toEqual(['2018-12-24', '2018-12-24', '2018-12-24', null, null, null]);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('3 checked, 0 failed'));

    const before = await stored();
    const again = answering();
    await run(again);
    expect(again.fetchReleaseDates).not.toHaveBeenCalled();
    expect(await stored()).toEqual(before);
  });

  it('asks again weekly about a young film that still has no home date', async () => {
    await film(0, 30, { homeReleasesReadAt: daysAgo(8) });
    await film(1, 30, { homeReleasesReadAt: daysAgo(6) });
    await film(2, 130, { homeReleasesReadAt: daysAgo(8) });
    await film(3, 30, { homeReleasesReadAt: daysAgo(8) });
    await db.insert(titleHomeReleases).values({ titleId: 'tt9910003', countryCode: 'GB', releasedOn: '2020-01-01' });
    // Out elsewhere, which is no date at home
    await db.insert(titleHomeReleases).values({ titleId: 'tt9910000', countryCode: 'FR', releasedOn: '2020-01-01' });
    const client = answering();
    await run(client);

    expect(asked(client)).toEqual([0]);
  });

  it('counts a bad response, goes on and asks again on the next run', async () => {
    await film(0, 30);
    await film(1, 30);
    const client = answering();
    client.fetchReleaseDates.mockImplementation(async (id) => {
      if (id === RECENT) return releaseDatesSchema.parse({ results: 'none' });
      return releaseDatesSchema.parse(load(`movie-${RECENT}-release_dates`));
    });
    await run(client);

    expect(await lastRun()).toMatchObject({ outcome: 'succeeded' });
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('1 checked, 1 failed'));
    expect((await stored())[0]).toEqual({ home: null, checked: null });
    const again = answering();
    await run(again);
    expect(asked(again)).toEqual([0]);
  });

  it('does not take many responses that do not parse for an outage', async () => {
    for (let index = 0; index < OUTAGE_FAILURES + 1; index++) await film(index, 30);
    const client = answering();
    client.fetchReleaseDates.mockImplementation(async () => releaseDatesSchema.parse({ results: 'none' }));
    await run(client);

    expect(await lastRun()).toMatchObject({ outcome: 'succeeded' });
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining(`0 checked, ${OUTAGE_FAILURES + 1} failed`));
    // Each is tried again after a second, eight at a time
  }, 20_000);

  it('tries a failed request once more', async () => {
    await film(0, 30);
    const client = answering();
    client.fetchReleaseDates.mockRejectedValueOnce(new Error('TMDB /movie returned HTTP 500'));
    await run(client);

    expect(client.fetchReleaseDates).toHaveBeenCalledTimes(2);
    expect((await stored())[0]!.home).toBe('2018-12-24');
  });

  it('keeps the stored date of a film TMDB no longer has, and asks again a week later', async () => {
    await film(0, 1000, { homeReleaseDate: '2020-01-01' });
    const client = answering();
    client.fetchReleaseDates.mockRejectedValue(new Error('TMDB /movie returned HTTP 404'));
    await run(client);

    expect(await stored()).toEqual([{ home: '2020-01-01', checked: null }]);
    const later = answering();
    await run(later);
    expect(asked(later)).toEqual([]);
    await db.update(titles).set({ enrichFailedAt: daysAgo(8) });
    const afterAWeek = answering();
    await run(afterAWeek);
    expect(asked(afterAWeek)).toEqual([0]);
  });

  it.each([
    ['TMDB rejects the key', 'HTTP 401', 1],
    ['every request fails', 'HTTP 400', OUTAGE_FAILURES],
  ])('fails the job when %s', async (_, message, films) => {
    for (let index = 0; index < films + 20; index++) await film(index, 30);
    const client = answering();
    client.fetchReleaseDates.mockRejectedValue(new Error(`TMDB /movie returned ${message}`));

    await expect(run(client)).rejects.toThrow(message);
    expect(client.fetchReleaseDates.mock.calls.length).toBeLessThan(films + 20);
    expect((await stored()).every((row) => row.checked === null)).toBe(true);
  });
});

describe('enrich, the film series and production companies', () => {
  it('stores them with the other details, writes nothing again, and marks a title with neither as asked', async () => {
    await add(FILM, SERIES);
    const client = fakeClient();
    client.fetchMovie.mockResolvedValue({
      ...movie(289),
      belongs_to_collection: { id: 10, name: 'Invented Collection' },
      production_companies: [{ id: 1, name: 'Invented Studio' }],
    });
    client.fetchSeries.mockResolvedValue({ ...series(4613), production_companies: [] });
    await run(client);
    const before = await contents();

    expect(await title(FILM)).toMatchObject({ collectionId: 10, productionFetchedAt: expect.any(Date) });
    expect(await title(SERIES)).toMatchObject({ collectionId: null, productionFetchedAt: expect.any(Date) });
    expect(await db.select().from(titleCompanies)).toEqual([{ titleId: FILM, companyId: 1 }]);

    await run(client);
    expect(await contents()).toEqual(before);
  });

  it('replaces them when TMDB changes them, and keeps them when TMDB has the title no more', async () => {
    await add(FILM);
    const client = fakeClient();
    const answers = (collection: number | null, company: number) =>
      client.fetchMovie.mockResolvedValue({
        ...movie(289),
        belongs_to_collection: collection === null ? null : { id: collection, name: `Invented Collection ${collection}` },
        production_companies: [{ id: company, name: `Invented Studio ${company}` }],
      });
    // Old enough to be refreshed, and the film young enough
    const age = () => db.update(titles).set({ releaseDate: sql`current_date - 10`, enrichedAt: sql`now() - interval '31 days'` });
    answers(10, 1);
    await run(client);
    await age();
    answers(null, 2);
    await run(client);
    expect((await title(FILM)).collectionId).toBeNull();
    expect(await db.select().from(titleCompanies)).toEqual([{ titleId: FILM, companyId: 2 }]);

    await age();
    client.fetchMovie.mockRejectedValue(new Error('TMDB /movie/289 returned HTTP 404'));
    await run(client);
    expect(await db.select().from(titleCompanies)).toEqual([{ titleId: FILM, companyId: 2 }]);
  });

  it('keeps those of the recorded responses', async () => {
    await add(FILM, SERIES);
    await run();
    const links = await db.select().from(titleCompanies);
    for (const [imdbId, found] of [[FILM, movie(289)], [SERIES, series(4613)]] as const) {
      expect(links.filter((link) => link.titleId === imdbId).map((link) => link.companyId).sort()).toEqual(
        found.production_companies.map(({ id }) => id).sort(),
      );
    }
  });
});
