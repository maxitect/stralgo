import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccount } from '../auth/test-session.js';
import { createAddition, createLookup, readAddition, readLookup, startLookup } from '../db/lookups.js';
import { pruneLookups } from '../db/prune.js';
import {
  additions,
  currentModel,
  jobRequests,
  lookups,
  people,
  personTastes,
  titleCompanies,
  titleEmbeddings,
  titleGenres,
  titleKeywords,
  titleOpinions,
  titlePeople,
  titles,
  titleSources,
  titleYears,
  seriesEpisodes,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { activeViewers } from '../db/labels.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import {
  externalIdsSchema,
  moviePageSchema,
  movieSchema,
  personCreditsSchema,
  personPageSchema,
  seriesPageSchema,
  seasonListSchema,
  seasonSchema,
  seriesSchema,
} from '../sources/tmdb.js';
import type { fetchSeriesMeta } from '../sources/stremio.js';
import { add, bring, embedAdded, lookup, parseId, parseTitleIds } from './lookup.js';
import { NAME, REST, splitStub, videos, WHOLE } from './test-split.js';

const db = useTestDb();

const fixture = (name: string): unknown => JSON.parse(readFileSync(`fixtures/tmdb/${name}.json`, 'utf8'));
const paddington = movieSchema.parse(fixture('movie-116149'));
const PADDINGTON = 116149;
const IMDB = 'tt1109624';

const page = (results: object[]) => ({ page: 1, total_pages: 1, total_results: results.length, results });
const client = () => ({
  searchMovies: vi.fn(async () => moviePageSchema.parse(fixture('search-movie'))),
  searchSeries: vi.fn(async () => seriesPageSchema.parse(page([]))),
  searchPersons: vi.fn(async () => personPageSchema.parse(fixture('search-person'))),
  fetchExternalIds: vi.fn(async (_type: string, id: number) =>
    externalIdsSchema.parse({ id, imdb_id: paddington.external_ids.imdb_id }),
  ),
  fetchMovie: vi.fn(async () => paddington),
  fetchSeries: vi.fn(async () => seriesSchema.parse(fixture('tv-68595'))),
  fetchSeasonList: vi.fn<(id: number) => Promise<ReturnType<typeof seasonListSchema.parse>>>(async () => seasonListSchema.parse({ seasons: [] })),
  fetchSeasons: vi.fn<(id: number) => Promise<ReturnType<typeof seasonSchema.parse>[]>>(async () => [seasonSchema.parse({ episodes: [] })]),
  fetchSeriesMeta: vi.fn<typeof fetchSeriesMeta>(async () => ({ videos: [] })),
});

let userId: string;
let alex: number;
let sam: number;
let output: string[];

beforeEach(async () => {
  output = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void output.push(args.join(' ')));
  }
  const config = join(tmpdir(), 'stralgo-lookup-config.json');
  writeFileSync(config, JSON.stringify({ viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }], region: 'GB' }));
  vi.stubEnv('CONFIG_PATH', config);
  vi.stubEnv('TMDB_API_KEY', 'test-key');
  await ensureViewers(db, { viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }] });
  [alex, sam] = (await activeViewers(db)).map(({ id }) => id) as [number, number];
  userId = await createAccount('boss', 'admin');
});

const searched = async (subject: 'title' | 'person', query: string, viewerId = alex, stand = client()) => {
  const id = await createLookup(db, { userId, viewerId, subject, query });
  if (typeof id !== 'number') throw new Error(id);
  await lookup(db, id, stand);
  return { id, found: (await readLookup(db, id, viewerId))! };
};
const picked = async (lookupId: number, position: number, answer: string, viewerId = alex) => {
  const id = await createAddition(db, userId, viewerId, { lookupId, position, answer, answeredAt: new Date(Date.UTC(2026, 0, 2)) });
  if (typeof id !== 'number') throw new Error(id);
  return id;
};
const outcomes = async () => (await db.select().from(additions).orderBy(asc(additions.id))).map((row) => row.outcome);
const requests = async () => (await db.select().from(jobRequests).orderBy(asc(jobRequests.id))).map((row) => `${row.jobName} ${row.argument}`.trim());

describe('lookup', () => {
  it('keeps both people of one name, with their jobs, photos and known titles', async () => {
    const { found } = await searched('person', 'Harrison Ford');
    expect(found.failed).toBe(false);
    const [first, second] = found.results;
    expect([first!.name, second!.name]).toEqual(['Harrison Ford', 'Harrison Ford']);
    expect(first!.tmdbId).not.toBe(second!.tmdbId);
    expect(first!.department).toBe('Acting');
    expect(first!.imagePath).toMatch(/^\//);
    expect(first!.known.length).toBeGreaterThan(0);
    expect(first!.known.length).toBeLessThanOrEqual(3);
  });

  it('shows films and series, the name itself first', async () => {
    const stand = client();
    const { found } = await searched('title', 'paddington 2', alex, stand);
    expect(found.results[0]).toMatchObject({ name: 'Paddington 2', type: 'movie', year: 2017 });
    expect(stand.searchSeries).toHaveBeenCalledOnce();
  });

  it('ends with no result', async () => {
    const stand = client();
    stand.searchPersons.mockResolvedValue(personPageSchema.parse(page([])));
    const { found } = await searched('person', 'nobody at all', alex, stand);
    expect(found).toMatchObject({ failed: false, results: [] });
    expect(found.finishedAt).not.toBeNull();
  });

  it('ends as failed on an outage, with nothing stored and no search words in the log', async () => {
    const stand = client();
    stand.searchPersons.mockRejectedValue(new Error('TMDB /search/person returned HTTP 503'));
    const { found } = await searched('person', 'a secret name', alex, stand);
    expect(found).toMatchObject({ failed: true, results: [] });
    expect(output.join('\n')).toContain('HTTP 503');
    expect(output.join('\n')).not.toContain('secret');
  });

  it('runs once: a lookup that is done is not asked again', async () => {
    const stand = client();
    const { id } = await searched('title', 'Paddington', alex, stand);
    await lookup(db, id, stand);
    expect(stand.searchMovies).toHaveBeenCalledOnce();
    expect(await startLookup(db, id)).toBeUndefined();
  });

  it('is refused past the limit of a minute, additions counted with searches', async () => {
    const { id } = await searched('title', 'Paddington');
    await picked(id, 0, 'liked');
    for (let i = 2; i < params.lookups_per_minute; i++) {
      expect(await createLookup(db, { userId, viewerId: alex, subject: 'title', query: 'x' })).toEqual(expect.any(Number));
    }
    expect(await createLookup(db, { userId, viewerId: alex, subject: 'title', query: 'x' })).toBe('limited');
    expect(await createAddition(db, userId, alex, { lookupId: id, position: 0, answer: 'liked', answeredAt: new Date() })).toBe('limited');
  });

  it('is refused past the limit of a day', async () => {
    const asked = Array.from({ length: params.lookups_per_day }, () => ({
      userId, viewerId: alex, subject: 'title' as const, query: 'x', requestedAt: new Date(Date.now() - 3_600_000),
    }));
    await db.insert(lookups).values(asked);
    expect(await createLookup(db, { userId, viewerId: alex, subject: 'title', query: 'x' })).toBe('limited_day');
    await db.update(lookups).set({ requestedAt: sql`now() - interval '25 hours'` });
    expect(await createLookup(db, { userId, viewerId: alex, subject: 'title', query: 'x' })).toEqual(expect.any(Number));
  });

  it('is dropped after a day with its words and results, unless an addition still waits', async () => {
    const old = await searched('title', 'Paddington');
    const waiting = await searched('title', 'Paddington');
    await picked(waiting.id, 0, 'liked');
    await db.update(lookups).set({ requestedAt: sql`now() - interval '25 hours'` });
    const recent = await searched('title', 'Paddington');
    expect(await pruneLookups()).toMatchObject({ rowsWritten: 1 });
    expect(await pruneLookups()).toMatchObject({ rowsWritten: 0 });
    expect(await readLookup(db, old.id, alex)).toBeUndefined();
    expect(await readLookup(db, waiting.id, alex)).toBeDefined();
    expect(await readLookup(db, recent.id, alex)).toBeDefined();
    await db.update(lookups).set({ requestedAt: sql`now() - interval '8 days'` });
    expect(await pruneLookups()).toMatchObject({ rowsWritten: 2 });
    expect(await db.$count(additions)).toBe(0);
  });

  it('is stored only in states that can be', async () => {
    const { id } = await searched('title', 'Paddington');
    const refused = { cause: { code: '23514' } };
    const row = { lookupId: id, position: 0, answeredAt: new Date() };
    await expect(db.insert(additions).values(row)).rejects.toMatchObject(refused);
    await expect(db.insert(additions).values({ ...row, opinion: 'liked', taste: 'love' })).rejects.toMatchObject(refused);
    await expect(db.insert(additions).values({ ...row, opinion: 'liked', outcome: 'added' })).rejects.toMatchObject(refused);
    await expect(db.insert(additions).values({ ...row, position: 99, opinion: 'liked' })).rejects.toMatchObject({ cause: { code: '23503' } });
    await expect(db.update(lookups).set({ failed: true, finishedAt: null })).rejects.toMatchObject(refused);
    await db.insert(additions).values({ ...row, opinion: 'liked' });
  });

  it('belongs to the viewer whose pages asked', async () => {
    const { id } = await searched('title', 'Paddington');
    expect(await readLookup(db, id, sam)).toBeUndefined();
    expect(await createAddition(db, userId, sam, { lookupId: id, position: 0, answer: 'liked', answeredAt: new Date() })).toBe('unknown');
  });

  it('takes an opinion for a title and a taste for a person', async () => {
    const title = await searched('title', 'Paddington');
    const person = await searched('person', 'Harrison Ford');
    const answer = (lookupId: number, value: string) =>
      createAddition(db, userId, alex, { lookupId, position: 0, answer: value, answeredAt: new Date() });
    expect(await answer(title.id, 'love')).toBe('unknown');
    expect(await answer(person.id, 'liked')).toBe('unknown');
    expect(await answer(person.id, 'skip')).toEqual(expect.any(Number));
  });
});

describe('adding a title', () => {
  const position = async (lookupId: number) => (await readLookup(db, lookupId, alex))!.results.findIndex((r) => r.tmdbId === PADDINGTON);

  it('stores it whole under its own source, with the answer at the time it was tapped', async () => {
    const { id } = await searched('title', 'Paddington');
    await add(db, await picked(id, await position(id), 'favourite'), client());
    expect(await outcomes()).toEqual(['added']);
    expect(await db.select().from(titles)).toMatchObject([{ imdbId: IMDB, tmdbId: PADDINGTON, type: 'movie' }]);
    expect((await db.select().from(titles))[0]!.enrichedAt).not.toBeNull();
    for (const table of [titleGenres, titleKeywords, titlePeople, titleCompanies]) {
      expect(await db.$count(table)).toBeGreaterThan(0);
    }
    expect(await db.select().from(titleSources)).toMatchObject([{ titleId: IMDB, source: 'added' }]);
    expect(await db.select().from(titleOpinions)).toMatchObject([
      { titleId: IMDB, viewerId: alex, opinion: 'favourite', updatedAt: new Date(Date.UTC(2026, 0, 2)) },
    ]);
    expect(await requests()).toEqual([`embed-added ${IMDB}`, 'rebuild', 'mark-watched']);
  });

  it('asks for its categories too where they are switched on, before the rows', async () => {
    const config = join(tmpdir(), 'stralgo-lookup-categories.json');
    writeFileSync(config, JSON.stringify({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB', categories: { enabled: true } }));
    vi.stubEnv('CONFIG_PATH', config);
    const { id } = await searched('title', 'Paddington');
    await add(db, await picked(id, await position(id), 'favourite'), client());
    expect(await requests()).toEqual([`embed-added ${IMDB}`, 'categories-next', 'rebuild', 'mark-watched']);
  });

  it('is stored once when two viewers add it at the same moment', async () => {
    const mine = await searched('title', 'Paddington');
    const theirs = await searched('title', 'Paddington', sam);
    const first = await picked(mine.id, await position(mine.id), 'liked');
    const second = await picked(theirs.id, await position(mine.id), 'disliked', sam);
    await Promise.all([add(db, first, client()), add(db, second, client())]);
    expect(await outcomes()).toEqual(['added', 'added']);
    expect(await db.$count(titles)).toBe(1);
    expect(await db.$count(titleSources)).toBe(1);
    expect((await db.select().from(titleOpinions).orderBy(asc(titleOpinions.viewerId))).map((row) => row.opinion)).toEqual([
      'liked',
      'disliked',
    ]);
  });

  it('matches what is held on type and TMDB id, and asks TMDB nothing more', async () => {
    await db.insert(titles).values([
      { imdbId: 'tt9900001', tmdbId: PADDINGTON, type: 'series', name: 'Paddington' },
    ]);
    const { id } = await searched('title', 'Paddington');
    const stand = client();
    await add(db, await picked(id, await position(id), 'liked'), stand);
    // The series of that number is another title
    expect(await db.$count(titles)).toBe(2);
    expect(stand.fetchMovie).toHaveBeenCalledOnce();
  });

  it('keeps the title that holds the IMDb id already under another TMDB id', async () => {
    await db.insert(titles).values({ imdbId: IMDB, tmdbId: 5, type: 'movie', name: 'Held', enrichedAt: new Date() });
    const { id } = await searched('title', 'Paddington');
    await add(db, await picked(id, await position(id), 'liked'), client());
    expect(await db.select().from(titles)).toMatchObject([{ imdbId: IMDB, tmdbId: 5, name: 'Held' }]);
    expect(await db.select().from(titleOpinions)).toMatchObject([{ titleId: IMDB, opinion: 'liked' }]);
  });

  it('completes one the sync made and nobody asked TMDB about', async () => {
    await db.insert(titles).values({ imdbId: IMDB, type: 'series', name: 'Bare' });
    const { id } = await searched('title', 'Paddington');
    await add(db, await picked(id, await position(id), 'liked'), client());
    expect(await db.select().from(titles)).toMatchObject([{ imdbId: IMDB, tmdbId: PADDINGTON, type: 'movie' }]);
    expect(await db.$count(titlePeople)).toBeGreaterThan(0);
  });

  it.each([
    ['no IMDb id', 'no_imdb_id', (stand: ReturnType<typeof client>) => stand.fetchExternalIds.mockResolvedValue(externalIdsSchema.parse({ id: 1, imdb_id: null }))],
    ['gone', 'gone', (stand: ReturnType<typeof client>) => stand.fetchExternalIds.mockRejectedValue(new Error('TMDB /movie/1 returned HTTP 404'))],
    ['an outage', 'failed', (stand: ReturnType<typeof client>) => stand.fetchMovie.mockRejectedValue(new Error('TMDB /movie/1 returned HTTP 503'))],
  ] as const)('stores nothing of one with %s', async (_, outcome, break_) => {
    const { id } = await searched('title', 'Paddington');
    const stand = client();
    break_(stand);
    await add(db, await picked(id, 0, 'liked'), stand);
    expect(await outcomes()).toEqual([outcome]);
    for (const table of [titles, titleSources, titleOpinions, jobRequests]) expect(await db.$count(table)).toBe(0);
  });
});

describe('adding a person', () => {
  it('stores the one picked, with the answer, and asks for a loved one’s titles', async () => {
    const { id, found } = await searched('person', 'Harrison Ford');
    await add(db, await picked(id, 1, 'love'), client());
    const { tmdbId } = found.results[1]!;
    const { imagePath } = found.results[1]!;
    expect(await db.select().from(people)).toEqual([
      { id: tmdbId, name: 'Harrison Ford', profilePath: imagePath, profileFetchedAt: expect.any(Date), imdbId: null, knownFor: null, factsFetchedAt: null, goneAt: null },
    ]);
    expect(await db.select().from(personTastes)).toMatchObject([{ personId: tmdbId, viewerId: alex, answer: 'love' }]);
    expect(await requests()).toEqual([`bring ${tmdbId}`, 'rebuild', 'mark-watched']);
    const [row] = await db.select().from(additions);
    expect((await readAddition(db, row!.id, alex))!.addition.outcome).toBe('added');
  });
});

describe('bringing a person’s titles in', () => {
  it('stores those that name them, under `people`, and asks for their vectors and the rows', async () => {
    const PERSON = paddington.credits.cast[0]!.id;
    await db.insert(people).values({ id: PERSON, name: 'Ben' });
    const credits = personCreditsSchema.parse({
      cast: [{ id: PADDINGTON, media_type: 'movie', title: 'Paddington', popularity: 1, vote_count: 9, order: 0 }],
      crew: [],
    });
    const stand = { ...client(), fetchPersonCredits: vi.fn(async () => credits) };
    await bring(db, PERSON, stand as unknown as Parameters<typeof bring>[2]);
    expect(await db.select().from(titleSources)).toMatchObject([{ titleId: IMDB, source: 'people' }]);
    expect(stand.fetchPersonCredits).toHaveBeenCalledOnce();
    expect(await requests()).toEqual([`embed-added ${IMDB}`, 'rebuild', 'mark-watched']);
  });
});

describe('vectors for what was added', () => {
  const vector = Array.from({ length: currentModel.dimension }, () => 0.5);
  const embedder = () => vi.fn(async (documents: string[]) => ({ vectors: documents.map(() => vector), tokens: documents.length }));

  beforeEach(async () => {
    await db.insert(titles).values([
      { imdbId: 'tt9900001', type: 'movie', name: 'Added', enrichedAt: new Date() },
      { imdbId: 'tt9900002', type: 'movie', name: 'Not asked for', enrichedAt: new Date() },
    ]);
  });

  it('embeds those alone, once', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'stand-in');
    const stand = embedder();
    await embedAdded(['tt9900001'], stand);
    await embedAdded(['tt9900001'], stand);
    expect(stand).toHaveBeenCalledOnce();
    expect(stand.mock.calls[0]![0]).toHaveLength(1);
    expect((await db.select().from(titleEmbeddings)).map((row) => row.titleId)).toEqual(['tt9900001']);
  });

  it('calls nothing without a key', async () => {
    vi.stubEnv('GEMINI_API_KEY', undefined);
    const stand = embedder();
    await embedAdded(['tt9900001'], stand);
    expect(stand).not.toHaveBeenCalled();
  });

  it('calls nothing while another embed holds the lock', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'stand-in');
    const stand = embedder();
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('stralgo.embed'))`);
      await embedAdded(['tt9900001'], stand);
    });
    expect(stand).not.toHaveBeenCalled();
  });

  it('reads its arguments', () => {
    expect(parseTitleIds(['tt1,tt2'])).toEqual(['tt1', 'tt2']);
    expect(() => parseTitleIds(['x'])).toThrow();
    expect(parseId(['4'])).toBe(4);
  });
});

describe('a series TMDB splits in two (SPEC §4.1)', () => {
  const stand = () => {
    const series = seriesSchema.parse(fixture('tv-68595'));
    return {
      ...client(),
      ...splitStub(),
      searchMovies: vi.fn(async () => moviePageSchema.parse(page([]))),
      fetchSeries: vi.fn(async () => ({ ...series, name: NAME, first_air_date: '2011-10-31' })),
    };
  };
  const later = async () => {
    const { id, found } = await searched('title', NAME, alex, stand());
    return picked(id, found.results.find((result) => result.tmdbId === REST.tmdbId)!.position, 'loved');
  };

  it('opens the title that covers it, with all its seasons, and keeps the answer there', async () => {
    await add(db, await later(), stand());
    expect(await db.select().from(additions)).toMatchObject([{ outcome: 'added', titleId: WHOLE.imdbId }]);
    expect(await db.select().from(titles)).toMatchObject([{ imdbId: WHOLE.imdbId, tmdbId: WHOLE.tmdbId }]);
    expect(await db.select().from(titleOpinions)).toMatchObject([{ titleId: WHOLE.imdbId, opinion: 'loved' }]);
    expect(await db.select().from(titleYears)).toEqual([{ titleId: WHOLE.imdbId, startYear: 2011, endYear: 2023 }]);
    expect(await db.$count(seriesEpisodes)).toBe(videos.length);
  });

  it('does not write over an answer the title has', async () => {
    await db.insert(titles).values({ imdbId: WHOLE.imdbId, tmdbId: WHOLE.tmdbId, type: 'series', name: NAME });
    await db.insert(titleOpinions).values({ titleId: WHOLE.imdbId, viewerId: alex, opinion: 'disliked', updatedAt: new Date() });
    await add(db, await later(), stand());
    expect(await db.select().from(additions)).toMatchObject([{ outcome: 'added', titleId: WHOLE.imdbId }]);
    expect(await db.select().from(titleOpinions)).toMatchObject([{ opinion: 'disliked' }]);
  });

  it('stores nothing where no title covers it', async () => {
    const client = stand();
    client.fetchSeriesMeta.mockResolvedValue({ videos: [] });
    await add(db, await later(), client);
    expect(await outcomes()).toEqual(['no_imdb_id']);
    expect(await db.$count(titles)).toBe(0);
  });
});
