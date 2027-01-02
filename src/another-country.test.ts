// SPEC §6.1, §8.3: households in different countries, each with its own dates, lists and picks, over one catalogue
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './addon/app.js';
import { authSecret, createAccount, sessionCookie } from './auth/test-session.js';
import { configSchema } from './config.js';
import { addHousehold } from './db/households.js';
import { type HouseholdDb, householdDb, instanceDb } from './db/index.js';
import { writeOpinion } from './db/opinions.js';
import * as schema from './db/schema/index.js';
import { loadSettings, saveSettings } from './db/settings.js';
import { useTestDb } from './db/test-db.js';
import { ensureViewers } from './db/viewers.js';
import { loadBrief } from './jobs/curator-brief.js';
import { checkReplies, isNewPick } from './jobs/curator-check.js';
import { scoredTraces } from './jobs/curator-score.js';
import { enrich } from './jobs/enrich.js';
import { expand } from './jobs/expand.js';
import { rebuild } from './jobs/rebuild.js';
import { jobs } from './jobs/registry.js';
import { externalIdsSchema, moviePageSchema, movieSchema, releaseDatesSchema, seriesPageSchema } from './sources/tmdb.js';

const first = useTestDb();
const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB', releaseRegions: ['GB', 'US'], timezone: 'UTC' });
const token = 'a'.repeat(64);
const NOW = new Date('2099-06-15T09:00:00Z');
const { titles, titleHomeReleases } = schema;
const FILM = movieSchema.parse(JSON.parse(readFileSync('fixtures/tmdb/movie-116149.json', 'utf8')));

let second: HouseholdDb;
const abroad = (region = 'FR', name = 'The others') =>
  addHousehold({ name, region, viewers: [{ slug: 'sam', name: 'Sam' }], timezone: 'UTC' }, config).then(({ id }) => householdDb(id));

beforeEach(async () => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  const path = join(mkdtempSync(join(tmpdir(), 'stralgo-abroad-')), 'config.json');
  writeFileSync(path, JSON.stringify(config));
  vi.stubEnv('CONFIG_PATH', path);
  vi.stubEnv('TMDB_API_KEY', 'dummy-key');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 404 })));
  await ensureViewers(first, config);
  second = await abroad();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const viewerOf = async (db: HouseholdDb) => (await db.select().from(schema.viewers))[0]!;

/** Out in cinemas everywhere a month before `NOW`, and at home where the name says. None of it is named to a household. */
const YOUNG = { releaseDate: '2099-05-15', homeReleasesReadAt: NOW };
const [OUT_IN_US, OUT_IN_FR, UNREAD, LATER_IN_FR] = ['tt8600001', 'tt8600002', 'tt8600003', 'tt8600004'] as const;

/** Old titles enough for rows, and the young films, all near to what both households love. */
async function seedCatalogue() {
  const old = Array.from({ length: 60 }, (_, i) => ({ imdbId: `tt87${String(i).padStart(5, '0')}`, type: i % 2 ? ('movie' as const) : ('series' as const), releaseDate: '2015-01-01' }));
  const young = [OUT_IN_US, OUT_IN_FR, LATER_IN_FR].map((imdbId) => ({ imdbId, type: 'movie' as const, ...YOUNG }));
  const unread = { imdbId: UNREAD, type: 'movie' as const, releaseDate: YOUNG.releaseDate, homeReleaseDate: '2099-06-01' };
  const all = [...old, ...young, unread].map((title) => ({ ...title, name: `Film ${title.imdbId}`, enrichedAt: NOW }));
  await instanceDb().insert(titles).values(all);
  await instanceDb()
    .insert(titleHomeReleases)
    .values([
      { titleId: OUT_IN_US, countryCode: 'GB', releasedOn: '2099-07-01' },
      { titleId: OUT_IN_US, countryCode: 'US', releasedOn: '2099-06-01' },
      { titleId: OUT_IN_FR, countryCode: 'FR', releasedOn: '2099-06-10' },
      { titleId: LATER_IN_FR, countryCode: 'FR', releasedOn: '2099-06-20' },
      { titleId: LATER_IN_FR, countryCode: 'GB', releasedOn: '2099-06-14' },
    ]);
  await instanceDb().insert(schema.embeddingModels).values(schema.currentModel).onConflictDoNothing();
  await instanceDb().insert(schema.imdbRatings).values(all.map(({ imdbId }) => ({ imdbId, averageRating: 8, voteCount: 50_000 })));
  const vectorAt = (angle: number) => Array.from({ length: schema.currentModel.dimension }, (_, i) => [Math.cos(angle), Math.sin(angle)][i] ?? 0);
  await instanceDb()
    .insert(schema.titleEmbeddings)
    .values(all.map(({ imdbId }, i) => ({ titleId: imdbId, modelId: schema.currentModel.id, documentHash: imdbId, embedding: vectorAt(i < old.length ? i / 50 : 0.01 * i - 0.6) })));
  for (const db of [first, second]) {
    for (const titleId of ['tt8700001', 'tt8700002']) {
      await writeOpinion(db, { titleId, viewerId: (await viewerOf(db)).id, opinion: 'loved', updatedAt: new Date(NOW.getTime() - 86_400_000) });
    }
  }
}

/** The young films in the household's new rows. */
async function placed(db: HouseholdDb): Promise<string[]> {
  await rebuild(db, { now: NOW });
  const { rows } = await db.execute<{ id: string }>(sql`
    select distinct title_id as id from recommendation_items
    where run_id = (select max(id) from recommendation_runs) and title_id like 'tt86%' order by 1`);
  return rows.map(({ id }) => id);
}

describe('a film out at home in one country and not in another', () => {
  beforeEach(seedCatalogue);

  it('is in the rows of the household where it is out, by the earliest of its release regions', async () => {
    expect(await placed(first)).toEqual([OUT_IN_US, UNREAD, LATER_IN_FR]);
    expect(await placed(second)).toEqual([OUT_IN_FR]);
  });

  it('has the one date there was until its countries are read, for a household with the first one’s release regions alone', async () => {
    const neighbour = await abroad('GB', 'Third');
    for (const titleId of ['tt8700001', 'tt8700002']) {
      await writeOpinion(neighbour, { titleId, viewerId: (await viewerOf(neighbour)).id, opinion: 'loved', updatedAt: new Date(NOW.getTime() - 86_400_000) });
    }
    // That date may be the one of a country that this household did not name
    expect(await placed(neighbour)).not.toContain(UNREAD);
    await saveSettings(neighbour, { releaseRegions: ['US', 'GB'] }, await loadSettings(neighbour), {});
    expect(await placed(neighbour)).toContain(UNREAD);

    await instanceDb().insert(titleHomeReleases).values({ titleId: UNREAD, countryCode: 'FR', releasedOn: '2099-06-02' });
    await instanceDb().update(titles).set({ homeReleasesReadAt: NOW }).where(eq(titles.imdbId, UNREAD));
    expect(await placed(second)).toContain(UNREAD);
    expect(await placed(first)).not.toContain(UNREAD);
    expect(await placed(neighbour)).not.toContain(UNREAD);
  });

  it('says on its page why it is not recommended, and names no country', async () => {
    vi.stubEnv('AUTH_SECRET', authSecret);
    await createAccount('boss', 'admin');
    await createAccount('others', 'admin', undefined, second.household);
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const app = createApp({ token, config, authSecret });
    const noteOf = async (username: string, slug: string, title: string) => {
      const response = await app.request(`/api/rate/${slug}/title/${title}`, { headers: { cookie: await sessionCookie(username) } });
      const text = await response.text();
      expect(text).not.toMatch(/\b(GB|US|FR)\b|France|United/);
      return (JSON.parse(text) as { card: { note?: string } }).card.note;
    };
    const notOut = 'Not out at home yet, so it is not recommended for now.';
    expect(await noteOf('boss', 'alex', OUT_IN_US)).toBeUndefined();
    expect(await noteOf('others', 'sam', OUT_IN_US)).toBe(notOut);
    expect(await noteOf('boss', 'alex', OUT_IN_FR)).toBe(notOut);
    expect(await noteOf('others', 'sam', OUT_IN_FR)).toBeUndefined();
    // Not read yet: the date there is says nothing of the other country
    expect([await noteOf('boss', 'alex', UNREAD), await noteOf('others', 'sam', UNREAD)]).toEqual([undefined, notOut]);
  });

  it('follows a change of release regions at the next rebuild, and nothing is asked', async () => {
    await saveSettings(second, { releaseRegions: ['FR', 'US'] }, await loadSettings(second), {});
    expect(await placed(second)).toEqual([OUT_IN_US, OUT_IN_FR]);
    expect(await placed(first)).toEqual([OUT_IN_US, UNREAD, LATER_IN_FR]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('what TMDB is asked', () => {
  const daysAgo = (days: number) => sql`current_date - ${days}::int`;
  const at = (country: string, type: number, day: string) => ({ iso_3166_1: country, release_dates: [{ type, release_date: `${day}T00:00:00.000Z` }] });
  const RELEASES = releaseDatesSchema.parse({ results: [at('GB', 4, '2026-03-01'), at('FR', 5, '2026-02-01'), at('US', 3, '2026-01-01')] });

  const client = () => {
    const unused = async () => {
      throw new Error('not asked in this test');
    };
    return {
      findByImdbId: vi.fn(unused),
      fetchMovie: vi.fn(async (id: number) => ({ ...FILM, id, release_dates: RELEASES })),
      fetchSeries: vi.fn(unused),
      fetchSeasonList: vi.fn(unused),
      fetchSeasons: vi.fn(unused),
      fetchReleaseDates: vi.fn(async () => RELEASES),
      searchSeries: vi.fn(unused),
      fetchExternalIds: vi.fn(unused),
      fetchSeriesMeta: vi.fn(unused),
    };
  };
  const requests = (one: ReturnType<typeof client>) => Object.entries(one).flatMap(([name, { mock }]) => mock.calls.map(([about]) => `${name} ${about as number}`)).toSorted();
  const releasesOf = (titleId: string) =>
    first.select({ country: titleHomeReleases.countryCode, on: titleHomeReleases.releasedOn }).from(titleHomeReleases).where(eq(titleHomeReleases.titleId, titleId)).orderBy(titleHomeReleases.countryCode);
  const NEW = { imdbId: 'tt8600010', tmdbId: 10, type: 'movie' as const, name: 'New' };
  const KNOWN = { imdbId: 'tt8600011', tmdbId: 11, type: 'movie' as const, name: 'Known', releaseDate: daysAgo(200), enrichedAt: new Date(), homeReleaseDate: '2026-03-01' };

  it('is one request about a film, whose reply holds every country, and a household abroad or new release regions add none', async () => {
    await instanceDb().insert(titles).values([NEW, KNOWN]);
    const one = client();
    await enrich(first, one);
    expect(requests(one)).toEqual(['fetchMovie 10', 'fetchReleaseDates 11']);
    for (const { imdbId } of [NEW, KNOWN]) expect(await releasesOf(imdbId)).toEqual([{ country: 'FR', on: '2026-02-01' }, { country: 'GB', on: '2026-03-01' }]);

    await abroad('DE', 'Third');
    await saveSettings(second, { releaseRegions: ['BE'] }, await loadSettings(second), {});
    for (const db of [first, second]) {
      const again = client();
      await enrich(db, again);
      expect(requests(again)).toEqual([]);
    }
  });

  it('keeps `titles.home_release_date` by the first household’s regions, whoever reads the film', async () => {
    await instanceDb().insert(titles).values([NEW, KNOWN]);
    await enrich(second, client());
    expect((await first.select({ date: titles.homeReleaseDate }).from(titles)).map(({ date }) => date)).toEqual(['2026-03-01', '2026-03-01']);
  });

  it('is asked weekly about a young film while any household has no date for it', async () => {
    const young = { ...KNOWN, releaseDate: daysAgo(30), homeReleasesReadAt: sql`now() - interval '8 days'` };
    await instanceDb().insert(titles).values(young);
    await instanceDb().insert(titleHomeReleases).values({ titleId: KNOWN.imdbId, countryCode: 'GB', releasedOn: '2026-03-01' });
    const one = client();
    await enrich(first, one);
    expect(requests(one)).toEqual(['fetchReleaseDates 11']);
    await instanceDb().update(titles).set({ homeReleasesReadAt: young.homeReleasesReadAt });
    const both = client();
    await enrich(first, both);
    expect(requests(both)).toEqual([]);
  });

  it('is the weekly lists of films once for each region, and those of series once', async () => {
    await abroad('GB', 'Third');
    const page = (results: object[] = []) => ({ page: 1, total_pages: 1, total_results: results.length, results });
    const discoverMovies = vi.fn(async (region: string) =>
      moviePageSchema.parse(page(region === 'FR' ? [{ id: 30, title: 'Found abroad', release_date: '2026-01-01', popularity: 1 }] : [])),
    );
    const discoverSeries = vi.fn(async () => seriesPageSchema.parse(page()));
    const lists = { ...client(), discoverMovies, discoverSeries, fetchExternalIds: async (_type: string, id: number) => externalIdsSchema.parse({ id, imdb_id: 'tt8600030' }) };
    await expand(first, ['tmdb_discover'], lists as unknown as Parameters<typeof expand>[2]);
    expect(discoverMovies.mock.calls.map(([region]) => region).toSorted()).toEqual(['FR', 'FR', 'FR', 'GB', 'GB', 'GB']);
    expect(discoverSeries).toHaveBeenCalledTimes(3);
    // What one finds is for all
    expect(await first.$count(titles, eq(titles.imdbId, 'tt8600030'))).toBe(1);
  });

  it('leaves a household out whose settings cannot be read, and goes on for the others', async () => {
    const broken = await abroad('DE', 'Third');
    await broken.update(schema.householdSettings).set({ region: null });
    const page = { page: 1, total_pages: 1, total_results: 0, results: [] };
    const discoverMovies = vi.fn<(region: string) => Promise<ReturnType<typeof moviePageSchema.parse>>>(async () => moviePageSchema.parse(page));
    const discoverSeries = async () => seriesPageSchema.parse(page);
    await expand(first, ['tmdb_discover'], { discoverMovies, discoverSeries } as unknown as Parameters<typeof expand>[2]);
    expect(new Set(discoverMovies.mock.calls.map(([region]) => region))).toEqual(new Set(['GB', 'FR']));

    await instanceDb().insert(titles).values({ ...KNOWN, releaseDate: daysAgo(30), homeReleasesReadAt: sql`now() - interval '8 days'` });
    await instanceDb().insert(titleHomeReleases).values({ titleId: KNOWN.imdbId, countryCode: 'GB', releasedOn: '2026-03-01' });
    const one = client();
    await enrich(first, one);
    expect(requests(one)).toEqual(['fetchReleaseDates 11']);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`household ${broken.household} cannot be read`));
  });

  it('is the usual day’s work where the version before was asked for the dates again and did not get to it', async () => {
    await jobs.enrich!(['--recheck-home-release'], first);
    expect(await first.select({ job: schema.jobRuns.jobName, outcome: schema.jobRuns.outcome }).from(schema.jobRuns)).toEqual([{ job: 'enrich', outcome: 'succeeded' }]);
  });
});

describe('the curator', () => {
  const PICKS = ['Held Film', 'Unknown Film'];
  const reply = (audience: string) =>
    JSON.stringify({
      picks: Array.from({ length: 12 }, (_, i) => ({ title: PICKS[i] ?? `Other ${i}`, year: 2099, type: 'movie', audience, reason: 'An invented reason, long enough to be one.', sources: ['https://example.com/1'] })),
      dossier_updates: [],
    });
  const clients = () => {
    const names = [...PICKS, ...Array.from({ length: 12 }, (_, i) => `Other ${i}`)];
    const searchMovies = vi.fn<Parameters<typeof checkReplies>[2]['searchMovies']>(async (title) =>
      moviePageSchema.parse({ page: 1, total_pages: 1, total_results: 1, results: [{ id: 7000 + names.indexOf(title), title, release_date: '2099-05-15', popularity: 1 }] }),
    );
    const details = { ...FILM, release_date: '2099-05-15', release_dates: { results: [{ iso_3166_1: 'FR', release_dates: [{ type: 4, release_date: '2099-06-01T00:00:00.000Z' }] }] } };
    return {
      searchMovies,
      fetchExternalIds: async (_type: string, id: number) => externalIdsSchema.parse({ id, imdb_id: `tt860${id}` }),
      fetchMovie: async (id: number) => ({ ...details, id }),
    };
  };

  it('has the household’s region in its brief and its searches, and a pick is new by the dates there', async () => {
    await instanceDb().insert(titles).values({ imdbId: 'tt8607000', tmdbId: 7000, name: 'Held Film', type: 'movie', enrichedAt: NOW, ...YOUNG });
    await instanceDb().insert(titleHomeReleases).values({ titleId: 'tt8607000', countryCode: 'FR', releasedOn: '2099-06-01' });
    const found = new Map<string, unknown>();
    for (const db of [first, second]) {
      const { slug, id } = await viewerOf(db);
      await db.insert(schema.tasteDossiers).values({ viewerId: id, version: 1, body: 'Likes films.', note: 'x', source: 'manual' });
      const { markdown } = await loadBrief(db, '2099-06-15');
      const tmdb = clients();
      const { checked, day } = await checkReplies(db, [reply(slug)], tmdb as unknown as Parameters<typeof checkReplies>[2], NOW);
      const news = PICKS.map((title) => isNewPick(checked.find(({ pick }) => pick.title === title)!, day));
      found.set(slug, { region: /^Region: (.*)$/m.exec(markdown)![1], searched: [...new Set(tmdb.searchMovies.mock.calls.map(([, request]) => request.region))], news });
    }
    expect(Object.fromEntries(found)).toEqual({
      alex: { region: 'GB', searched: ['GB'], news: [false, false] },
      sam: { region: 'FR', searched: ['FR'], news: [true, true] },
    });
  });

  it('is scored by the household’s dates', async () => {
    await instanceDb().insert(titles).values({ imdbId: 'tt8607000', name: 'Held Film', type: 'movie', ...YOUNG });
    await instanceDb().insert(titleHomeReleases).values({ titleId: 'tt8607000', countryCode: 'FR', releasedOn: '2099-06-01' });
    const fresh: number[] = [];
    for (const db of [first, second]) {
      const [run] = await db.insert(schema.curatorRuns).values({ startedAt: NOW, finishedAt: NOW, status: 'succeeded', raw: '{}' }).returning();
      await db.insert(schema.curatorPicks).values({ runId: run!.id, position: 1, title: 'Held Film', year: 2099, type: 'movie', viewerId: (await viewerOf(db)).id, reason: 'x', titleId: 'tt8607000', outcome: 'valid' });
      const [trace] = await db.insert(schema.curatorTraces).values({ runtime: 'api', promptVersion: '1', brief: 'x', runId: run!.id }).returning();
      await db.insert(schema.curatorTraceCalls).values({ traceId: trace!.id, round: 1, reply: 'x', startedAt: NOW, finishedAt: NOW, inputTokens: 1, outputTokens: 1 });
      fresh.push((await scoredTraces(db, { limit: 1 }, await loadSettings(db)))[0]!.score.fresh);
    }
    expect(fresh).toEqual([0, 1]);
  });
});

it('a country is two letters, and a film has one date in each', async () => {
  await instanceDb().insert(titles).values({ imdbId: OUT_IN_US, name: 'Film', type: 'movie' });
  const add = (countryCode: string) => instanceDb().insert(titleHomeReleases).values({ titleId: OUT_IN_US, countryCode, releasedOn: '2099-01-01' });
  await add('GB');
  await expect(add('GB')).rejects.toMatchObject({ cause: { code: '23505' } });
  await expect(add('uk')).rejects.toMatchObject({ cause: { code: '23514' } });
});
