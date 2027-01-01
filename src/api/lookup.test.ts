import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { finishAddition, finishLookup, startAddition, startLookup } from '../db/lookups.js';
import {
  additions,
  companies,
  imdbRatings,
  jobRequests,
  lookups,
  networks,
  titleCompanies,
  titleNetworks,
  titles,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';

const db = useTestDb();

const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }], region: 'GB' });
let app: ReturnType<typeof signedInApp>;
const post = (path: string, body: unknown) =>
  app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const json = async (response: Response | Promise<Response>) => (await (await response).json()) as never;

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(db, config);
  app = signedInApp({ token: 'f'.repeat(64), config });
  await db.insert(titles).values([
    { imdbId: 'tt9900001', tmdbId: 1, type: 'movie', name: 'Amélie Returns', releaseDate: '2001-01-01' },
    { imdbId: 'tt9900002', tmdbId: 2, type: 'movie', name: 'Amelie Low', releaseDate: '2001-01-01' },
    { imdbId: 'tt9900003', tmdbId: 3, type: 'movie', name: 'Amelie Later', releaseDate: '2999-01-01' },
  ]);
  await db.insert(imdbRatings).values([
    { imdbId: 'tt9900001', averageRating: 8, voteCount: 100_000 },
    { imdbId: 'tt9900002', averageRating: 2, voteCount: 100_000 },
  ]);
});

const search = async (subject: 'title' | 'person' = 'title') => {
  const response = await post('/api/lookup/alex', { subject, query: 'amelie' });
  return { status: response.status, ...((await response.json()) as { id: number; error?: string }) };
};

const found = async (id: number) => {
  await startLookup(db, id);
  await finishLookup(db, id, [
    { tmdbId: 1, type: 'movie', name: 'Amélie Returns', department: null, year: 2001, imagePath: '/a.jpg', popularity: 3, known: [] },
    { tmdbId: 9, type: 'movie', name: 'Amelie Elsewhere', department: null, year: null, imagePath: null, popularity: 2, known: [] },
  ]);
};

describe('a lookup from a page', () => {
  it('asks the scheduler, with the search words in no job’s name or argument', async () => {
    const { status, id } = await search();
    expect(status).toBe(202);
    expect((await db.select().from(jobRequests)).map((row) => `${row.jobName} ${row.argument}`)).toEqual([`lookup ${id}`]);
    expect(await json(app.request(`/api/lookup/alex/${id}`))).toEqual({ state: 'searching', results: [] });
  });

  it('says it failed once nothing has answered for a minute', async () => {
    const { id } = await search();
    await db.update(lookups).set({ requestedAt: sql`now() - interval '2 minutes'` });
    expect(await json(app.request(`/api/lookup/alex/${id}`))).toMatchObject({ state: 'failed' });
  });

  it('marks what the catalogue holds, by type and TMDB id', async () => {
    const { id } = await search();
    await found(id);
    const reply = await json(app.request(`/api/lookup/alex/${id}`));
    expect(reply).toMatchObject({
      state: 'found',
      results: [
        { position: 0, id: 'tt9900001', about: 'Film · 2001', image: 'https://image.tmdb.org/t/p/w185/a.jpg' },
        { position: 1, name: 'Amelie Elsewhere' },
      ],
    });
    expect((reply as { results: object[] }).results[1]).not.toHaveProperty('id');
  });

  it('is refused past the limit, with what to do', async () => {
    for (let i = 0; i < params.lookups_per_minute; i++) expect((await search()).status).toBe(202);
    const refused = await search();
    expect(refused.status).toBe(429);
    expect(refused.error).toMatch(/Wait a minute/);
  });

  it('refuses an empty search and an answer to no result', async () => {
    expect((await post('/api/lookup/alex', { subject: 'title', query: '  ' })).status).toBe(400);
    expect((await post('/api/lookup/alex/additions', { lookup: 99, position: 0, answer: 'liked', at: 1 })).status).toBe(400);
  });

  it('follows an addition to its end', async () => {
    const { id } = await search();
    await found(id);
    const started = (await json(post('/api/lookup/alex/additions', { lookup: id, position: 1, answer: 'liked', at: Date.now() }))) as { id: number };
    const state = async () => ((await json(app.request(`/api/lookup/alex/additions/${started.id}`))) as { state: string; message: string });
    expect((await state()).state).toBe('adding');
    await db.update(additions).set({ requestedAt: sql`now() - interval '2 minutes'` });
    // No scheduler has taken it: it still will
    expect((await state()).state).toBe('waiting');
    await startAddition(db, started.id);
    // Taken and never finished, as after a restart
    expect((await state()).state).toBe('failed');
    await finishAddition(db, started.id, 'no_imdb_id');
    expect((await state()).message).toMatch(/no IMDb id/);
    await db.update(additions).set({ outcome: 'added', titleId: 'tt9900003' }).where(eq(additions.id, started.id));
    expect((await state()).message).toMatch(/Added\..*Not out at home yet/);
  });
});

describe('an addition that went to another entry’s title', () => {
  const added = async (answer: string) => {
    await db.update(titles).set({ type: 'series' }).where(eq(titles.imdbId, 'tt9900001'));
    const { id } = await search();
    await startLookup(db, id);
    await finishLookup(db, id, [
      { tmdbId: 8, type: 'series', name: 'Amélie Returns', department: null, year: 2019, imagePath: null, popularity: 1, known: [] },
    ]);
    const started = (await json(post('/api/lookup/alex/additions', { lookup: id, position: 0, answer, at: Date.now() }))) as { id: number };
    await startAddition(db, started.id);
    await finishAddition(db, started.id, 'added', 'tt9900001');
    return json(app.request(`/api/lookup/alex/additions/${started.id}`));
  };

  it('says that IMDb and Stremio keep both as one, and gives the title to open', async () => {
    await post('/api/rate/alex', { title: 'tt9900001', opinion: 'liked', at: Date.now() });
    expect(await added('liked')).toMatchObject({
      state: 'added',
      message: expect.stringContaining('IMDb and Stremio keep both as one, so this is Amélie Returns (2001).'),
      title: { id: 'tt9900001', answer: 'liked', said: 'IMDb and Stremio keep both as one, so this is Amélie Returns (2001).' },
    });
  });

  it('shows the answer that was there', async () => {
    await post('/api/rate/alex', { title: 'tt9900001', opinion: 'disliked', at: Date.now() });
    expect(await added('loved')).toMatchObject({
      message: expect.stringContaining('You had answered it already, so that answer stands.'),
      title: { answer: 'disliked' },
    });
  });
});

describe('the search of the catalogue', () => {
  type Card = { id: string; name: string; note?: string; opinion?: string };

  it('finds titles on Rate, with why one cannot be recommended', async () => {
    await post('/api/rate/alex', { title: 'tt9900001', opinion: 'liked', at: Date.now() });
    const cards = (await json(app.request('/api/rate/alex/search?q=amelie'))) as Card[];
    const notes = new Map(cards.map((card) => [card.id, card.note]));
    expect(cards).toHaveLength(3);
    expect(notes.get('tt9900001')).toMatch(/^Seen/);
    expect(notes.get('tt9900002')).toMatch(/quality floor/);
    expect(notes.get('tt9900003')).toMatch(/Not out/);
    expect(cards.find((card) => card.id === 'tt9900001')!.opinion).toBe('liked');
  });

  it('finds concepts, universes, studios and channels on their tabs', async () => {
    await db.insert(companies).values({ id: 5, name: 'Amélie Pictures' });
    await db.insert(networks).values({ id: 6, name: 'Amelie TV' });
    await db.insert(titleCompanies).values({ titleId: 'tt9900001', companyId: 5 });
    await db.insert(titleNetworks).values({ titleId: 'tt9900002', networkId: 6 });
    const ids = async (query: string) => ((await json(app.request(`/api/tastes/alex/search?${query}`))) as Card[]).map((card) => card.id);
    expect(await ids('list=studios&q=amelie')).toEqual(['c:studio-5', 'c:channel-6']);
    expect(await ids('list=concepts&q=heist')).toContain('c:heist');
    expect(await ids('list=studios&q=marvel')).toContain('c:marvel');
  });

  it('refuses a tab there is none of', async () => {
    expect((await app.request('/api/tastes/alex/search?list=films&q=a')).status).toBe(400);
  });
});
