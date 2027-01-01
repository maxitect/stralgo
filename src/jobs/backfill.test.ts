import { readFileSync } from 'node:fs';
import { asc, desc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from '../config.js';
import {
  collections,
  companies,
  imdbRatings,
  jobRuns,
  librarySnapshots,
  people,
  personRoleTallies,
  personTastes,
  titleCompanies,
  titlePeople,
  titles,
  viewers,
} from '../db/schema/index.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import { useTestDb } from '../db/test-db.js';
import { movieProductionSchema, personSchema, seriesProductionSchema } from '../sources/tmdb.js';
import { backfill, parseBackfillArgs } from './backfill.js';
import { withJobRun } from '../db/job-run.js';
import { OUTAGE_FAILURES } from './enrich.js';

const db = useTestDb();

const load = (name: string): unknown => JSON.parse(readFileSync(`fixtures/tmdb/${name}.json`, 'utf8'));
// Recorded details: two films of a series and one of none, and a series
const movie = (name: string) => movieProductionSchema.parse(load(name));
const films: Record<number, ReturnType<typeof movie>> = {
  11: movie('movie-11-production'),
  1891: movie('movie-1891-production'),
  289: movie('movie-289'),
};

/** What TMDB says of a person: a photo, an id and no credits, unless said otherwise. */
const answer = (id: number, more: object = {}) =>
  personSchema.parse({ id, name: `Person ${id}`, profile_path: `/${id}.jpg`, imdb_id: `nm000000${id}`, combined_credits: { cast: [], crew: [] }, ...more });

const fakeClient = () => ({
  fetchMovieProduction: vi.fn(async (id: number) => films[id]!),
  fetchSeriesProduction: vi.fn(async () => seriesProductionSchema.parse(load('tv-4613'))),
  fetchPerson: vi.fn(async (id: number) => answer(id)),
});

const run = (client = fakeClient(), limit?: number) => withJobRun(db, 'backfill', () => backfill(db, client, limit));

/** An enriched title stored before film series and companies were kept. */
const add = (imdbId: string, tmdbId: number, type: 'movie' | 'series' = 'movie', values: Partial<typeof titles.$inferInsert> = {}) =>
  db.insert(titles).values({ imdbId, tmdbId, type, name: 'Unnamed', enrichedAt: new Date('2026-01-01'), ...values });

const stored = async () => ({
  titles: await db
    .select({ imdbId: titles.imdbId, collectionId: titles.collectionId, asked: titles.productionFetchedAt })
    .from(titles)
    .orderBy(asc(titles.imdbId)),
  collections: await db.select().from(collections).orderBy(asc(collections.id)),
  companies: await db.select().from(companies).orderBy(asc(companies.id)),
  links: await db.select().from(titleCompanies).orderBy(asc(titleCompanies.titleId), asc(titleCompanies.companyId)),
});
const lastRun = async () => (await db.select().from(jobRuns).orderBy(desc(jobRuns.id)).limit(1))[0];
const asked = (client: ReturnType<typeof fakeClient>) => client.fetchMovieProduction.mock.calls.map(([id]) => id);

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

describe('backfill', () => {
  it('stores the collection and the companies of films and series, and a second run writes nothing', async () => {
    await add('tt0000011', 11);
    await add('tt0000289', 289);
    await add('tt0004613', 4613, 'series');
    await run();

    const first = await stored();
    expect(first.titles.map(({ imdbId, collectionId }) => [imdbId, collectionId])).toEqual([
      ['tt0000011', 10],
      ['tt0000289', null],
      ['tt0004613', null],
    ]);
    expect(first.collections).toEqual([{ id: 10, name: 'Star Wars Collection' }]);
    expect(first.links.filter((link) => link.titleId === 'tt0000011')).toEqual([{ titleId: 'tt0000011', companyId: 1 }]);
    expect(first.links.filter((link) => link.titleId === 'tt0004613').length).toBeGreaterThan(0);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: 3, rowsWritten: 3 });

    const client = fakeClient();
    await run(client);
    expect(await stored()).toEqual(first);
    expect(client.fetchMovieProduction).not.toHaveBeenCalled();
    expect(client.fetchSeriesProduction).not.toHaveBeenCalled();
    expect(await lastRun()).toMatchObject({ rowsRead: 0, rowsWritten: 0 });
  });

  it('does not ask again about a title with neither, or one TMDB no longer has', async () => {
    await add('tt0000001', 1);
    await add('tt0000002', 2);
    const client = fakeClient();
    client.fetchMovieProduction.mockImplementation(async (id) => {
      if (id === 2) throw new Error('TMDB /movie/2 returned HTTP 404');
      return { belongs_to_collection: null, production_companies: [] };
    });
    await run(client);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: 2, rowsWritten: 1, rowsSkipped: 1 });
    client.fetchMovieProduction.mockClear();
    await run(client);
    expect(client.fetchMovieProduction).not.toHaveBeenCalled();
  });

  it('takes the library first, then the titles over the floors, each by votes', async () => {
    const rated = (imdbId: string, averageRating: number, voteCount: number) => ({ imdbId, averageRating, voteCount });
    for (const [imdbId, tmdbId] of [['tt0000001', 1], ['tt0000002', 2], ['tt0000003', 3], ['tt0000004', 4], ['tt0000005', 5]] as const) {
      await add(imdbId, tmdbId);
    }
    await db.insert(imdbRatings).values([
      rated('tt0000002', 4, 900_000),
      rated('tt0000003', 8, 5_000),
      rated('tt0000004', 8, 50_000),
    ]);
    await db.insert(librarySnapshots).values({
      titleId: 'tt0000005',
      name: 'Unnamed',
      stremioType: 'movie',
      removed: false,
      temp: false,
      mtime: new Date('2026-06-01'),
      timeWatched: 0,
      timeOffset: 0,
      duration: 0,
      overallTimeWatched: 0,
      timesWatched: 0,
      flaggedWatched: 0,
    });
    const taken: number[] = [];
    for (let i = 0; i < 5; i++) {
      const client = fakeClient();
      client.fetchMovieProduction.mockResolvedValue({ belongs_to_collection: null, production_companies: [] });
      await run(client, 1);
      taken.push(...asked(client));
    }
    expect(taken).toEqual([5, 4, 3, 2, 1]);
  });

  it('goes on where it stopped, and one bad title fails neither the run nor the rest', async () => {
    await add('tt0000011', 11);
    await add('tt0000289', 289);
    await add('tt0001891', 1891);
    await run(fakeClient(), 1);
    expect((await stored()).titles.filter((title) => title.asked)).toHaveLength(1);

    const client = fakeClient();
    client.fetchMovieProduction.mockImplementation(async (id) => {
      if (id === 289) throw new Error('TMDB /movie/289 returned HTTP 400');
      return films[id]!;
    });
    await run(client);
    expect(asked(client).sort()).toEqual([1891, 289].sort());
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: 2, rowsWritten: 1 });
    // The bad one is asked again, the others not
    const next = fakeClient();
    await run(next);
    expect(asked(next)).toEqual([289]);
  });

  it('leaves titles never enriched to enrich', async () => {
    await add('tt0000001', 1, 'movie', { enrichedAt: null });
    const client = fakeClient();
    await run(client);
    expect(client.fetchMovieProduction).not.toHaveBeenCalled();
  });

  it('fails on a rejected key, and after many failures in a row, keeping what it had written', async () => {
    await add('tt0000011', 11);
    const client = fakeClient();
    client.fetchMovieProduction.mockRejectedValue(new Error('TMDB /movie/11 returned HTTP 401'));
    await expect(run(client)).rejects.toThrow('HTTP 401');

    await db.insert(titles).values(
      Array.from({ length: OUTAGE_FAILURES * 2 }, (_, i) => ({
        imdbId: `tt1${String(i).padStart(6, '0')}`,
        tmdbId: 1000 + i,
        type: 'movie' as const,
        name: 'Unnamed',
        enrichedAt: new Date(),
      })),
    );
    client.fetchMovieProduction.mockClear().mockRejectedValue(new Error('TMDB /movie/1 returned HTTP 403'));
    await expect(run(client)).rejects.toThrow('HTTP 403');
    expect(client.fetchMovieProduction.mock.calls.length).toBeLessThan(OUTAGE_FAILURES * 2);
    expect((await db.select().from(titles).where(eq(titles.imdbId, 'tt0000011')))[0]!.productionFetchedAt).toBeNull();
  });

  describe('photos', () => {
    // A person in the titles, each of which is asked about already
    const actor = async (personId: number, titleCount: number, billingOrder = 0) => {
      await db.insert(people).values({ id: personId, name: `Person ${personId}` });
      for (let i = 0; i < titleCount; i++) {
        const imdbId = `tt2${personId}${i}`.padEnd(9, '0');
        await add(imdbId, personId * 10 + i, 'movie', { productionFetchedAt: new Date() });
        await db.insert(titlePeople).values({ titleId: imdbId, personId, role: 'cast', billingOrder });
      }
    };
    const portraits = () => db.select().from(people).orderBy(asc(people.id));

    it('asks once for everybody, those most likely to be shown first, one without a photo and one gone included', async () => {
      await actor(1, params.taste_photo_min_titles);
      await actor(2, params.taste_photo_min_titles + 1);
      // First of the cast of a title that can reach a row, and one further down it
      await actor(3, 1);
      await actor(4, 1, 4);
      for (const imdbId of ['tt2300000', 'tt2400000']) {
        await db.insert(imdbRatings).values({ imdbId, averageRating: params.quality_floor, voteCount: params.min_votes });
      }
      await actor(5, params.taste_photo_min_titles, params.guest_billing_order);
      // Answered about, in no title
      await db.insert(people).values({ id: 6, name: 'Person 6' });
      await ensureViewers(db, configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' }));
      const [viewer] = await db.select().from(viewers);
      await db.insert(personTastes).values({ viewerId: viewer!.id, personId: 6, answer: 'love' });
      const client = fakeClient();
      client.fetchPerson.mockImplementation(async (id) => {
        if (id === 3) throw new Error('TMDB /person/3 returned HTTP 404');
        const directed = [{ id: 1, media_type: 'movie', vote_count: 900, job: 'Director' }];
        return id === 2
          ? answer(id, { profile_path: null, imdb_id: '', known_for_department: 'Directing', combined_credits: { cast: [], crew: directed } })
          : answer(id);
      });
      await run(client);
      expect(client.fetchPerson.mock.calls.map(([id]) => id)).toEqual([2, 1, 6, 3, 4, 5]);
      expect(
        (await portraits()).map((one) => [one.id, one.profilePath, one.imdbId, one.knownFor, one.factsFetchedAt !== null, one.goneAt !== null]),
      ).toEqual([
        [1, '/1.jpg', 'nm0000001', null, true, false],
        [2, null, null, 'Directing', true, false],
        [3, null, null, null, false, true],
        [4, '/4.jpg', 'nm0000004', null, true, false],
        [5, '/5.jpg', 'nm0000005', null, true, false],
        [6, '/6.jpg', 'nm0000006', null, true, false],
      ]);
      expect(await db.select().from(personRoleTallies)).toEqual([{ personId: 2, role: 'director', titles: 1, weight: 900 }]);

      const first = await portraits();
      const next = fakeClient();
      await run(next);
      expect(next.fetchPerson).not.toHaveBeenCalled();
      expect(await portraits()).toEqual(first);
      expect(await lastRun()).toMatchObject({ rowsRead: 0, rowsWritten: 0 });
    });

    it('goes on past one that fails, and asks that one again', async () => {
      await actor(1, params.taste_photo_min_titles);
      await actor(2, params.taste_photo_min_titles);
      const client = fakeClient();
      client.fetchPerson.mockImplementation(async (id) => {
        if (id === 1) throw new Error('TMDB /person/1 returned HTTP 400');
        return answer(id);
      });
      await run(client);
      expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: 2, rowsWritten: 1 });
      const next = fakeClient();
      await run(next);
      expect(next.fetchPerson.mock.calls.map(([id]) => id)).toEqual([1]);
    });

    it('keeps the photo it holds of one TMDB no longer has', async () => {
      await db.insert(people).values({ id: 1, name: 'Person 1', profilePath: '/1.jpg', profileFetchedAt: new Date() });
      const client = fakeClient();
      client.fetchPerson.mockRejectedValue(new Error('TMDB /person/1 returned HTTP 404'));
      await run(client);
      expect(await portraits()).toMatchObject([{ profilePath: '/1.jpg', imdbId: null, factsFetchedAt: null, goneAt: expect.any(Date) }]);
    });

    it('marks nobody as asked in an outage, and goes on past replies that do not parse', async () => {
      const ids = Array.from({ length: OUTAGE_FAILURES * 2 }, (_, i) => i + 1);
      await db.insert(people).values(ids.map((id) => ({ id, name: `Person ${id}` })));
      const client = fakeClient();
      client.fetchPerson.mockRejectedValue(new Error('TMDB /person/1 returned HTTP 403'));
      await expect(run(client)).rejects.toThrow('HTTP 403');
      expect(client.fetchPerson.mock.calls.length).toBeLessThan(ids.length);
      expect((await portraits()).filter((one) => one.factsFetchedAt)).toEqual([]);

      const last = ids.at(-1)!;
      client.fetchPerson.mockImplementation(async (id) => (id === last ? answer(id) : personSchema.parse({ id })));
      await run(client);
      expect((await portraits()).filter((one) => one.factsFetchedAt).map((one) => one.id)).toEqual([last]);
    }, 20_000);

    it('refuses an id that is none of IMDb’s, or one with no time it was asked for', async () => {
      const asked = { factsFetchedAt: new Date() };
      await expect(db.insert(people).values({ id: 2, name: 'Person 2', imdbId: 'tt0000001', ...asked })).rejects.toThrow();
      await expect(db.insert(people).values({ id: 2, name: 'Person 2', imdbId: 'nm0000001' })).rejects.toThrow();
      await db.insert(people).values({ id: 2, name: 'Person 2', imdbId: 'nm0000001', ...asked });
      const tally = { personId: 2, role: 'actor' as const, titles: 1, weight: 1 };
      await expect(db.insert(personRoleTallies).values({ ...tally, weight: -1 })).rejects.toThrow();
      await db.insert(personRoleTallies).values(tally);
      await expect(db.insert(personRoleTallies).values(tally)).rejects.toThrow();
    });

    it('refuses a photo with no time it was asked for', async () => {
      await expect(db.insert(people).values({ id: 1, name: 'Person 1', profilePath: '/1.jpg' })).rejects.toThrow();
      await db.insert(people).values({ id: 1, name: 'Person 1', profilePath: '/1.jpg', profileFetchedAt: new Date() });
    });
  });

  it('takes `--all` and no other argument', () => {
    expect(parseBackfillArgs([])).toBe(false);
    expect(parseBackfillArgs(['--all'])).toBe(true);
    expect(() => parseBackfillArgs(['--none'])).toThrow();
  });
});
