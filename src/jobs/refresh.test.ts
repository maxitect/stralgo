import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc, eq, getTableName, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from '../config.js';
import { writeManualAudience } from '../db/audiences.js';
import { closeCall, inputHash, openCall, readStates, startRun, versionId, writeCorrection } from '../db/categories.js';
import { latestSucceededRun } from '../db/latest-run.js';
import { writeOpinion } from '../db/opinions.js';
import {
  categoryCalls,
  categoryCallTitles,
  categoryCorrections,
  currentModel,
  embeddingModels,
  favouriteRowItems,
  imdbRatings,
  librarySnapshots,
  people,
  personRoleTallies,
  personTastes,
  recommendationItems,
  seriesEpisodes,
  titleAudiences,
  titleAudienceViewers,
  titleCategories,
  titleCompanies,
  titleCountries,
  titleHomeReleases,
  titleEmbeddings,
  titleGenres,
  titleImdbGenres,
  titleJudgements,
  titleKeywords,
  titleNetworks,
  titleOpinions,
  titlePeople,
  titleRelated,
  titles,
  titleSources,
  users,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import { fetchSeriesMeta } from '../sources/stremio.js';
import { externalIdsSchema, type findByImdbId, findSchema, moviePageSchema, movieSchema, personSchema, releaseDatesSchema, type searchSeries, seasonListSchema, seriesPageSchema, seriesSchema } from '../sources/tmdb.js';
import { standIn } from '../sources/test-category-api.js';
import { standInJev } from '../sources/test-jev.js';
import { backfill } from './backfill.js';
import { categories } from './categories.js';
import { enrich, OUTAGE_FAILURES } from './enrich.js';
import { expand } from './expand.js';
import { rebuild } from './rebuild.js';

const db = useTestDb();

const load = (name: string): unknown => JSON.parse(readFileSync(`fixtures/tmdb/${name}.json`, 'utf8'));
const film = (id: number) => movieSchema.parse({ ...(load('movie-289') as object), id, title: `Film ${id}` });
const series = (id: number) => seriesSchema.parse({ ...(load('tv-4613') as object), id, name: `Series ${id}` });

/** In the library and outside it. */
const OWNED = 'tt9900001';
const OTHER = 'tt9900002';
const DAY_MS = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY_MS);
const { tmdb_max_age_days: LIMIT, tmdb_refresh_days: PERIOD } = params;

const gone = (path: string) => new Error(`TMDB ${path} returned HTTP 404`);
const client = () => ({
  findByImdbId: vi.fn<typeof findByImdbId>(async () => findSchema.parse({ movie_results: [], tv_results: [], tv_episode_results: [] })),
  fetchMovie: vi.fn(async (id: number) => film(id)),
  fetchSeries: vi.fn(async (id: number) => series(id)),
  fetchReleaseDates: vi.fn(async () => releaseDatesSchema.parse({ results: [] })),
  fetchSeasonList: vi.fn(async () => seasonListSchema.parse({ seasons: [] })),
  fetchSeasons: vi.fn(async () => []),
  searchSeries: vi.fn<typeof searchSeries>(async () => seriesPageSchema.parse({ page: 1, total_pages: 1, total_results: 0, results: [] })),
  fetchExternalIds: vi.fn(async (_type: string, id: number) => externalIdsSchema.parse({ id })),
  fetchSeriesMeta: vi.fn<typeof fetchSeriesMeta>(async () => ({ videos: [] })),
});
const everythingGone = () => {
  const one = client();
  one.fetchMovie.mockImplementation(async (id) => Promise.reject(gone(`/movie/${id}`)));
  return one;
};

const title = async (imdbId: string) => (await db.select().from(titles).where(eq(titles.imdbId, imdbId)))[0]!;
const age = (days: number) => db.update(titles).set({ enrichedAt: ago(days), productionFetchedAt: ago(days) });
/** Every row of the tables as PostgreSQL holds it. */
const contents = async (tables: PgTable[], without: string[] = []) =>
  Object.fromEntries(
    await Promise.all(
      tables.map(async (table) => {
        const { rows } = await db.execute(sql`select to_jsonb(t) - ${sql.param(without)}::text[] as row from ${table} as t order by 1`);
        return [getTableName(table), rows] as const;
      }),
    ),
  );

const LINKS = [titleGenres, titleKeywords, titlePeople, titleNetworks, titleCompanies, titleCountries, titleHomeReleases];
const SAID = [titleOpinions, personTastes, categoryCorrections, librarySnapshots, titleAudiences, titleAudienceViewers, titleImdbGenres, imdbRatings, titleSources];
const JUDGED = [titleJudgements, titleCategories];

beforeEach(async () => {
  vi.stubEnv('TMDB_API_KEY', 'dummy-key');
  vi.stubEnv('CONFIG_PATH', 'config.example.json');
  for (const method of ['log', 'warn'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  await ensureViewers(db, configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }], region: 'GB' }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A film of the library and one outside it, read from TMDB, with a vector, a judgement and all that people can say. */
async function household() {
  const [alex] = await db.select().from(viewers).orderBy(asc(viewers.position));
  const viewerId = alex!.id;
  await db.insert(titles).values([
    { imdbId: OWNED, tmdbId: 1, name: 'Film 1', type: 'movie' },
    { imdbId: OTHER, tmdbId: 2, name: 'Film 2', type: 'movie' },
  ]);
  await db.insert(librarySnapshots).values({
    titleId: OWNED, name: 'Film One in Stremio', stremioType: 'movie', removed: false, temp: false, mtime: ago(200), lastWatched: ago(200),
    timeWatched: 0, timeOffset: 0, duration: 6_000_000, overallTimeWatched: 6_000_000, timesWatched: 1, flaggedWatched: 1,
  });
  await db.insert(titleSources).values([{ titleId: OWNED, source: 'library' }, { titleId: OTHER, source: 'tmdb_related' }]);
  await enrich(db, client());
  await db.insert(titleRelated).values({ seedTitleId: OWNED, titleId: OTHER });
  await db.insert(imdbRatings).values([OWNED, OTHER].map((imdbId) => ({ imdbId, averageRating: 8, voteCount: 50_000 })));
  await db.insert(titleImdbGenres).values([OWNED, OTHER].map((titleId) => ({ titleId, genre: 'Drama' })));
  await db.insert(embeddingModels).values(currentModel);
  const embedding = Array.from({ length: currentModel.dimension }, (_, index) => Number(index === 0));
  await db.insert(titleEmbeddings).values([OWNED, OTHER].map((titleId) => ({ titleId, modelId: currentModel.id, documentHash: titleId, embedding })));
  for (const titleId of [OWNED, OTHER]) {
    await writeOpinion(db, { titleId, viewerId, opinion: titleId === OWNED ? 'liked' : 'interested', updatedAt: ago(100), givenBy: null });
  }
  await writeManualAudience(db, OWNED, [viewerId]);
  const [director] = await db.select().from(titlePeople).where(eq(titlePeople.role, 'director'));
  await db.insert(personTastes).values({ viewerId, personId: director!.personId, answer: 'love' });
  await db.insert(users).values({ id: 'u1', name: 'alex', username: 'alex', email: 'alex@example.invalid', emailVerified: false, createdAt: ago(1), updatedAt: ago(1) });
  await writeCorrection(db, { titleId: OTHER, category: 'heist', belongs: false, userId: 'u1' });

  const states = await readStates(0);
  const run = await startRun({ kind: 'all', versionId: await versionId('one', { heist: 'About a heist.' }), model: 'a-model', startedAt: ago(1) });
  const call = await openCall(
    { runId: run.id, batched: false, reservedUsd: 0 },
    [states.map(({ titleId, inputHash: hash }) => ({ titleId, inputHash: hash }))],
    { perRun: 1, perMonth: 1 }, 'UTC', ago(1),
  );
  await closeCall(call!, {
    costUsd: 0,
    outcomes: new Map([OWNED, OTHER].map((titleId) => [titleId, 'judged' as const])),
    judged: new Map([OWNED, OTHER].map((titleId) => [titleId, [{ category: 'heist', verdict: 'about' as const, reason: 'A heist.' }]])),
    now: ago(1),
  });
  return { viewerId };
}

/** Whether the title would be asked about again. */
const toJudge = async () =>
  (await readStates(0)).filter((state) => state.judged?.inputHash !== state.inputHash).map(({ titleId }) => titleId);

describe('a title read again', () => {
  it('changes its days alone when TMDB says the same', async () => {
    await household();
    await age(PERIOD + 1);
    const days = ['enriched_at', 'production_fetched_at', 'home_release_checked_at', 'home_releases_read_at', 'profile_fetched_at'];
    const all = [titles, people, ...LINKS, titleRelated, titleEmbeddings, categoryCallTitles, ...JUDGED, ...SAID];
    const before = await contents(all, days);
    const again = client();
    await enrich(db, again);

    expect(again.fetchMovie.mock.calls.map(([id]) => id).sort()).toEqual([1, 2]);
    expect(again.findByImdbId).not.toHaveBeenCalled();
    expect(await contents(all, days)).toEqual(before);
    expect((await title(OWNED)).enrichedAt!.getTime()).toBeGreaterThan(ago(1).getTime());
    expect(await toJudge()).toEqual([]);

    await enrich(db, again);
    expect(again.fetchMovie).toHaveBeenCalledTimes(2);
  });

  it('takes what TMDB changed and keeps what people said, and a new description alone asks for no new judgement', async () => {
    await household();
    await age(PERIOD + 1);
    const before = await contents([...SAID, ...JUDGED]);
    const again = client();
    again.fetchMovie.mockImplementation(async (id) => ({ ...film(id), title: `Renamed ${id}`, overview: 'Another description.', popularity: 99 }));
    await enrich(db, again);

    expect(await title(OTHER)).toMatchObject({ name: 'Renamed 2', overview: 'Another description.', popularity: 99 });
    expect(await contents([...SAID, ...JUDGED])).toEqual(before);
    expect(await toJudge()).toEqual([]);

    await age(PERIOD + 1);
    again.fetchMovie.mockImplementation(async (id) => ({ ...film(id), overview: 'A third.', genres: [{ id: 35, name: 'Comedy' }] }));
    await enrich(db, again);
    expect(await contents([...SAID, ...JUDGED])).toEqual(before);
    expect((await toJudge()).sort()).toEqual([OWNED, OTHER]);
  });

  it('follows a title that TMDB holds under another id by now', async () => {
    await household();
    await age(PERIOD + 1);
    const moved = everythingGone();
    moved.findByImdbId.mockImplementation(async (imdbId) =>
      findSchema.parse({ movie_results: imdbId === OTHER ? [{ id: 22 }] : [], tv_results: [], tv_episode_results: [] }),
    );
    moved.fetchMovie.mockImplementation(async (id) => (id === 22 ? film(22) : Promise.reject(gone(`/movie/${id}`))));
    await enrich(db, moved);
    expect(await title(OTHER)).toMatchObject({ tmdbId: 22, name: 'Film 22', enrichFailedAt: null });
    expect(await title(OWNED)).toMatchObject({ tmdbId: 1, name: 'Film 1', enrichFailedAt: expect.any(Date) });
  });
});

describe('the categories of a title read again', () => {
  const NOW = new Date();
  const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

  it.each(['api', 'jev'] as const)('are not paid for again for a new description, and once for new genres, by %s', async (runtime) => {
    const path = join(mkdtempSync(join(tmpdir(), 'stralgo-t147-')), 'config.json');
    const settings = { enabled: true, runtime, maxPerRunUsd: 50, maxPerMonthUsd: 50 };
    writeFileSync(path, JSON.stringify({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB', categories: settings }));
    vi.stubEnv('CONFIG_PATH', path);
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    vi.stubEnv('TYPESAFE_API_KEY', 'test-key');
    vi.stubGlobal('fetch', () => Promise.reject(new Error('A test reached for the network')));

    await db.insert(titles).values([{ imdbId: OWNED, tmdbId: 1, name: 'Film 1', type: 'movie' }, { imdbId: OTHER, tmdbId: 2, name: 'Film 2', type: 'movie' }]);
    await db.insert(imdbRatings).values([OWNED, OTHER].map((imdbId) => ({ imdbId, averageRating: 8, voteCount: 50_000 })));
    await db.insert(titleSources).values([OWNED, OTHER].map((titleId) => ({ titleId, source: 'library' as const })));
    await enrich(db, client());
    const claude = standIn(() => [{ category: 'sport' }]);
    const jev = standInJev(() => ({ sport: 0.9 }));
    const run = (command: 'all' | 'next' | 'daily', now: Date) => categories(db, { command }, { client: claude.client, jev: jev.client, now, retryMs: [] });
    await run('all', NOW);
    claude.end();
    await run('next', later(10));
    expect(await db.$count(titleJudgements)).toBe(2);
    const paid = () => db.$count(categoryCalls);
    const before = { calls: await paid(), judged: await contents(JUDGED) };

    await age(PERIOD + 1);
    const again = client();
    again.fetchMovie.mockImplementation(async (id) => ({ ...film(id), overview: 'Another description.' }));
    await enrich(db, again);
    expect((await title(OWNED)).overview).toBe('Another description.');
    for (const command of ['daily', 'next', 'all'] as const) await run(command, later(20));
    expect({ calls: await paid(), judged: await contents(JUDGED) }).toEqual(before);

    await age(PERIOD + 1);
    again.fetchMovie.mockImplementation(async (id) => ({ ...film(id), overview: 'A third.', genres: id === 1 ? [{ id: 35, name: 'Comedy' }] : film(id).genres }));
    await enrich(db, again);
    for (let times = 0; times < 2; times++) await run('daily', later(30 + times));
    expect(await paid()).toBe(before.calls + 1);
  });
});

describe('a title TMDB no longer has', () => {
  const options = { timezone: 'UTC', releaseRegions: ['GB'], curator: { enabled: false, runtime: 'api' as const } };
  /** Enough of a pool for a run to place something whatever becomes of the two. */
  const pool = async () => {
    const more = Array.from({ length: 30 }, (_, i) => ({ imdbId: `tt98000${String(i).padStart(2, '0')}`, tmdbId: 100 + i }));
    await db.insert(titles).values(more.map((one) => ({ ...one, name: one.imdbId, type: 'movie' as const, releaseDate: '2015-01-01', enrichedAt: new Date() })));
    await db.insert(imdbRatings).values(more.map(({ imdbId }) => ({ imdbId, averageRating: 7, voteCount: 50_000 })));
    const embedding = Array.from({ length: currentModel.dimension }, (_, index) => Number(index < 2));
    await db.insert(titleEmbeddings).values(more.map(({ imdbId }) => ({ titleId: imdbId, modelId: currentModel.id, documentHash: imdbId, embedding })));
  };
  const placed = async () => {
    await rebuild(db, options);
    const last = (await latestSucceededRun(db))!.id;
    const of = (table: typeof recommendationItems | typeof favouriteRowItems) => db.select({ id: table.titleId }).from(table).where(eq(table.runId, last));
    return new Set([...(await of(recommendationItems)), ...(await of(favouriteRowItems))].map(({ id }) => id));
  };

  it('keeps everything until it is too old, then loses what TMDB gave and its places, and nothing of what was said', async () => {
    await household();
    await pool();
    const before = await contents([...SAID, ...JUDGED]);
    expect(await placed()).toContain(OTHER);

    await db.update(titles).set({ enrichedAt: ago(PERIOD + 1) }).where(sql`${titles.tmdbId} < 100`);
    await enrich(db, everythingGone());
    expect(await title(OTHER)).toMatchObject({ tmdbId: 2, name: 'Film 2', enrichFailedAt: expect.any(Date) });
    expect(await placed()).toContain(OTHER);

    // Not asked again within the week, and emptied all the same
    await db.update(titles).set({ enrichedAt: ago(LIMIT + 1) }).where(sql`${titles.tmdbId} < 100`);
    const later = everythingGone();
    await enrich(db, later);
    expect(later.fetchMovie).not.toHaveBeenCalled();
    const nothing = {
      tmdbId: null, originalLanguage: null, releaseDate: null, runtime: null, overview: null, tagline: null, tmdbVoteAverage: null,
      popularity: null, homeReleaseDate: null, homeReleaseCheckedAt: null, homeReleasesReadAt: null, collectionId: null, productionFetchedAt: null, expandedAt: null, enrichedAt: null,
    };
    expect(await title(OWNED)).toMatchObject({ ...nothing, name: 'Film One in Stremio', type: 'movie' });
    expect(await title(OTHER)).toMatchObject({ ...nothing, name: OTHER });
    for (const table of LINKS) expect(await db.$count(table)).toBe(0);
    expect(await db.$count(titleRelated)).toBe(0);
    expect(await db.$count(titleEmbeddings, sql`${titleEmbeddings.titleId} in (${OWNED}, ${OTHER})`)).toBe(0);
    expect(await contents([...SAID, ...JUDGED])).toEqual(before);
    const rows = await placed();
    expect(rows.size).toBeGreaterThan(0);
    expect(rows).not.toContain(OTHER);
    expect(rows).not.toContain(OWNED);
  });

  it('comes back when TMDB has it again', async () => {
    await household();
    await age(LIMIT + 1);
    await enrich(db, everythingGone());
    expect((await title(OWNED)).tmdbId).toBeNull();
    await db.update(titles).set({ enrichFailedAt: ago(8) });
    const back = client();
    back.findByImdbId.mockImplementation(async (imdbId) =>
      findSchema.parse({ movie_results: [{ id: imdbId === OWNED ? 1 : 2 }], tv_results: [], tv_episode_results: [] }),
    );
    await enrich(db, back);
    expect(await title(OWNED)).toMatchObject({ tmdbId: 1, name: 'Film 1', enrichFailedAt: null, enrichedAt: expect.any(Date) });
  });
});

describe('an outage', () => {
  it('marks no title as read, empties none, and ends the run early', async () => {
    const many = Array.from({ length: OUTAGE_FAILURES * 3 }, (_, i) => ({ imdbId: `tt97${String(i).padStart(5, '0')}`, tmdbId: i + 1 }));
    await db.insert(titles).values(many.map((one) => ({ ...one, name: 'A Film', type: 'movie' as const, overview: 'Kept.', enrichedAt: ago(LIMIT + 10) })));
    const before = await contents([titles]);
    for (const error of ['fetch failed', 'TMDB /movie/1 returned HTTP 503']) {
      const down = client();
      down.fetchMovie.mockRejectedValue(new Error(error));
      await expect(enrich(db, down)).rejects.toThrow(error);
      expect(down.fetchMovie.mock.calls.length).toBeLessThan(many.length);
      expect(await contents([titles])).toEqual(before);
    }
  });

  it.each([401, 429, 500, 503])('leaves everything as it is while TMDB answers %i', async (status) => {
    await household();
    await age(LIMIT + 60);
    const before = await contents([titles, ...LINKS, titleEmbeddings]);
    const down = client();
    down.fetchMovie.mockRejectedValue(new Error(`TMDB /movie/1 returned HTTP ${status}`));
    await enrich(db, down).catch(() => {});
    expect(await contents([titles, ...LINKS, titleEmbeddings])).toEqual(before);
  });

  it('empties nothing after seven months without runs before TMDB has answered again', async () => {
    await household();
    await age(210);
    await db.update(titles).set({ enrichFailedAt: ago(205) });
    const before = await contents([titles, ...LINKS, titleEmbeddings]);
    const down = client();
    down.fetchMovie.mockRejectedValue(new Error('fetch failed'));
    await enrich(db, down);
    expect(await contents([titles, ...LINKS, titleEmbeddings])).toEqual(before);

    const back = client();
    back.fetchMovie.mockImplementation(async (id) => (id === 1 ? film(1) : Promise.reject(gone(`/movie/${id}`))));
    await enrich(db, back);
    expect(await title(OWNED)).toMatchObject({ tmdbId: 1, overview: film(1).overview, enrichFailedAt: null });
    expect(await title(OTHER)).toMatchObject({ tmdbId: null, overview: null });
  });

  it('leaves everything of one title whose request fails or cannot be read', async () => {
    await household();
    await age(LIMIT + 10);
    const before = await contents([titles, ...LINKS, titleEmbeddings]);
    const broken = client();
    broken.fetchMovie.mockImplementation(async (id) => {
      if (id === 1) throw new Error('fetch failed');
      return movieSchema.parse({ id });
    });
    await enrich(db, broken);
    expect(await contents([titles, ...LINKS, titleEmbeddings])).toEqual(before);
  });
});

describe('people read again', () => {
  const answer = (id: number, more: object = {}) =>
    personSchema.parse({ id, name: `New name ${id}`, profile_path: `/new${id}.jpg`, imdb_id: `nm000000${id}`, combined_credits: { cast: [], crew: [] }, ...more });
  const asking = (fetchPerson: (id: number) => Promise<ReturnType<typeof answer>>) => ({
    fetchMovieProduction: vi.fn(),
    fetchSeriesProduction: vi.fn(),
    fetchPerson: vi.fn(fetchPerson),
  });
  const person = async (id: number) => (await db.select().from(people).where(eq(people.id, id)))[0];
  /** 1 is answered about, 2 in a title, and nothing names 3. */
  const seed = async (days: number) => {
    const [alex] = await db.select().from(viewers).orderBy(asc(viewers.position));
    const at = { profileFetchedAt: ago(days), factsFetchedAt: ago(days) };
    await db.insert(people).values([1, 2, 3].map((id) => ({ id, name: `Person ${id}`, profilePath: `/${id}.jpg`, imdbId: `nm900000${id}`, knownFor: 'Acting', ...at })));
    await db.insert(personRoleTallies).values([1, 2, 3].map((personId) => ({ personId, role: 'actor' as const, titles: 9, weight: 90 })));
    await db.insert(personTastes).values({ viewerId: alex!.id, personId: 1, answer: 'love' });
    await db.insert(titles).values({ imdbId: OTHER, name: 'A Film', type: 'movie' });
    await db.insert(titlePeople).values({ titleId: OTHER, personId: 2, role: 'cast', billingOrder: 0 });
  };

  it('take what TMDB says now, once they are due', async () => {
    await seed(PERIOD - 1);
    const early = asking(async (id) => answer(id));
    await backfill(db, early);
    expect(early.fetchPerson).not.toHaveBeenCalled();
    await db.update(people).set({ factsFetchedAt: ago(PERIOD + 1) });
    await backfill(db, early);
    expect(await person(1)).toMatchObject({ name: 'New name 1', profilePath: '/new1.jpg', imdbId: 'nm0000001', knownFor: null, goneAt: null });
    expect(await db.$count(personRoleTallies)).toBe(0);
    // Nothing names the third any more
    expect(await person(3)).toBeUndefined();
    await backfill(db, early);
    expect(early.fetchPerson.mock.calls.filter(([id]) => id === 1)).toHaveLength(1);
  });

  it('keep what is stored of one TMDB no longer has until it is too old, and the answer with the name after that', async () => {
    await seed(PERIOD + 1);
    const none = asking(async (id) => Promise.reject(gone(`/person/${id}`)));
    await backfill(db, none);
    expect(await person(1)).toMatchObject({ profilePath: '/1.jpg', imdbId: 'nm9000001', goneAt: expect.any(Date) });
    await db.update(people).set({ factsFetchedAt: ago(LIMIT + 1), profileFetchedAt: ago(LIMIT + 1) });
    none.fetchPerson.mockClear();
    await backfill(db, none);
    expect(none.fetchPerson).not.toHaveBeenCalled();
    expect(await person(1)).toMatchObject({ name: 'Person 1', profilePath: null, profileFetchedAt: null, imdbId: null, knownFor: null, factsFetchedAt: null });
    expect(await db.$count(personRoleTallies)).toBe(0);
    expect(await db.select().from(personTastes)).toMatchObject([{ personId: 1, answer: 'love' }]);
  });

  it('are neither marked nor emptied in an outage', async () => {
    await seed(LIMIT + 10);
    await db.delete(personRoleTallies).where(eq(personRoleTallies.personId, 3));
    await db.delete(people).where(eq(people.id, 3));
    const before = await contents([people, personRoleTallies]);
    await backfill(db, asking(async () => Promise.reject(new Error('TMDB /person/1 returned HTTP 403'))));
    expect(await contents([people, personRoleTallies])).toEqual(before);

    // Nor by what TMDB said months ago
    await db.update(people).set({ goneAt: ago(205) });
    const marked = await contents([people, personRoleTallies]);
    await backfill(db, asking(async () => Promise.reject(new Error('fetch failed'))));
    expect(await contents([people, personRoleTallies])).toEqual(marked);
  });
});

describe('the recommendations of a seed', () => {
  it('are replaced once they are due, also when nobody counts as having watched it', async () => {
    await db.insert(titles).values([
      { imdbId: OWNED, tmdbId: 1, name: 'Seed', type: 'movie', expandedAt: ago(PERIOD + 1), enrichedAt: new Date() },
      { imdbId: OTHER, tmdbId: 2, name: 'Once related', type: 'movie', enrichedAt: new Date() },
      { imdbId: 'tt9900003', tmdbId: 3, name: 'Related now', type: 'movie', enrichedAt: new Date() },
    ]);
    await db.insert(titleRelated).values({ seedTitleId: OWNED, titleId: OTHER });
    const page = (...ids: number[]) =>
      moviePageSchema.parse({ page: 1, total_pages: 1, total_results: ids.length, results: ids.map((id) => ({ id, title: 'A Film', popularity: 1 })) });
    const fetchMovieRecommendations = vi.fn(async () => page(3));
    const api = { ...client(), fetchMovieRecommendations, fetchSimilarMovies: vi.fn(async () => page()) };
    await expand(db, ['tmdb_related'], api as unknown as Parameters<typeof expand>[2]);
    expect(await db.select().from(titleRelated)).toEqual([{ seedTitleId: OWNED, titleId: 'tt9900003' }]);
    await expand(db, ['tmdb_related'], api as unknown as Parameters<typeof expand>[2]);
    expect(fetchMovieRecommendations).toHaveBeenCalledOnce();
  });
});

it('reads the episodes of a series with a list again, whether or not it is in the library', async () => {
  await db.insert(titles).values({ imdbId: OTHER, tmdbId: 2, name: 'A Series', type: 'series', enrichedAt: new Date() });
  const episode = { titleId: OTHER, seasonNumber: 1, episodeNumber: 1, airDate: '2020-01-01' };
  await db.insert(seriesEpisodes).values({ ...episode, readAt: ago(params.tmdb_recent_refresh_days + 1) });
  const again = client();
  again.fetchSeasonList.mockResolvedValue({ seasons: [{ season_number: 1 }] });
  again.fetchSeasons.mockResolvedValue([{ episodes: [{ season_number: 1, episode_number: 1, air_date: '2020-01-01' }] }] as never);
  await enrich(db, again);
  const [read] = await db.select().from(seriesEpisodes);
  expect(read!.readAt.getTime()).toBeGreaterThan(ago(1).getTime());
});

it('hashes the same genres in any order as one, as the kept judgement needs', () => {
  expect(inputHash('a', [2, 1])).toBe(inputHash('a', [1, 2]));
});
