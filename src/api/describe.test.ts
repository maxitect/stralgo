import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { pruneLookups } from '../db/prune.js';
import {
  currentModel,
  descriptionSearches,
  embeddingModels,
  genres,
  jobRequests,
  people,
  titleEmbeddings,
  titleGenres,
  titlePeople,
  titles,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { forgetCategoryMembers } from '../db/title-search.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import type { rateCardSchema } from './schema/rate.js';

const db = useTestDb();
const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' });

/** A vector `angle` radians from the one a query is given. */
const vector = (angle: number) => Array.from({ length: currentModel.dimension }, (_, at) => (at === 0 ? Math.cos(angle) : at === 1 ? Math.sin(angle) : 0));
const catalogue = [
  { imdbId: 'tt9900101', name: 'Invented Near', type: 'movie' as const, releaseDate: '1995-01-01', angle: 0.1 },
  { imdbId: 'tt9900102', name: 'Invented Series', type: 'series' as const, releaseDate: '2004-01-01', angle: 0.3 },
  { imdbId: 'tt9900103', name: 'Invented Old', type: 'movie' as const, releaseDate: '1985-01-01', angle: 0.5 },
  { imdbId: 'tt9900104', name: 'Invented Scare', type: 'movie' as const, releaseDate: '1999-01-01', angle: 0.7 },
  // Beyond `description_max_distance`, so never shown
  { imdbId: 'tt9900105', name: 'Invented Stranger', type: 'movie' as const, releaseDate: '1997-01-01', angle: 1.2 },
];

const answer = (status = 200) =>
  new Response(JSON.stringify({ embeddings: [{ values: vector(0) }], usageMetadata: { promptTokenCount: 9 } }), { status });
let service = vi.fn<typeof fetch>();
let logged: string[] = [];

async function app() {
  const hono = signedInApp({ token: 'e'.repeat(64), config });
  return async (q: string) => {
    const response = await hono.request('/api/rate/alex/describe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q }),
    });
    return { status: response.status, body: (await response.json().catch(() => null)) as unknown };
  };
}
const found = async (ask: Awaited<ReturnType<typeof app>>, q: string) =>
  ((await ask(q)).body as z.infer<typeof rateCardSchema>[]).map(({ name }) => name);

beforeEach(async () => {
  logged = [];
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...line) => void logged.push(line.join(' ')));
  vi.stubEnv('GEMINI_API_KEY', 'synthetic-key');
  service = vi.fn<typeof fetch>(async () => answer());
  vi.stubGlobal('fetch', service);
  forgetCategoryMembers();
  await ensureViewers(db, config);
  await db.insert(titles).values(catalogue.map(({ imdbId, name, type, releaseDate }) => ({ imdbId, name, type, releaseDate })));
  await db.insert(embeddingModels).values(currentModel).onConflictDoNothing();
  await db.insert(titleEmbeddings).values(
    catalogue.map(({ imdbId, angle }) => ({ titleId: imdbId, modelId: currentModel.id, embedding: vector(angle), documentHash: 'x' })),
  );
  await db.insert(genres).values({ id: 27, name: 'Horror' });
  await db.insert(titleGenres).values({ titleId: 'tt9900104', genreId: 27 });
  await db.insert(people).values([
    { id: 1, name: 'Ottoline Brask' },
    { id: 2, name: 'Pim Vandersloot' },
  ]);
  await db.insert(titlePeople).values([
    { titleId: 'tt9900103', personId: 1, role: 'director' },
    { titleId: 'tt9900101', personId: 2, role: 'director' },
  ]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('searching by description', () => {
  it('shows the nearest first, narrowed by what the words say plainly', async () => {
    const ask = await app();
    expect(await found(ask, 'something gentle')).toEqual(['Invented Near', 'Invented Series', 'Invented Old', 'Invented Scare']);
    expect(await found(ask, 'a series')).toEqual(['Invented Series']);
    expect(await found(ask, 'a film from the 90s')).toEqual(['Invented Near', 'Invented Scare']);
    expect(await found(ask, 'a horror film')).toEqual(['Invented Scare']);
    expect(await found(ask, 'from the 90s, no horror')).toEqual(['Invented Near']);
  });

  it('narrows by a person named in full', async () => {
    const ask = await app();
    expect(await found(ask, 'the quiet one by Ottoline Brask')).toEqual(['Invented Old']);
    expect(await found(ask, 'a quiet one, not by Ottoline Brask')).toEqual(['Invented Near', 'Invented Series', 'Invented Scare']);
    expect(await found(ask, 'without Ottoline Brask or Pim Vandersloot')).toEqual(['Invented Series', 'Invented Scare']);
    expect(await found(ask, 'by Ottoline Brask or Pim Vandersloot')).toHaveLength(4);
    expect(await found(ask, 'the life and times, about Ottoline Brask')).toHaveLength(4);
  });

  it('leaves a category that holds no title yet to the meaning', async () => {
    expect(await found(await app(), 'a heist film')).toEqual(['Invented Near', 'Invented Old', 'Invented Scare']);
  });

  it('sends the words, as a query, and nothing else', async () => {
    const ask = await app();
    await ask('a lighthouse keeper');
    const [url, init] = service.mock.calls[0]!;
    expect(String(url)).not.toContain('lighthouse');
    expect(JSON.parse(String(init!.body))).toEqual({
      requests: [
        {
          model: 'models/gemini-embedding-2',
          content: { parts: [{ text: 'task: search result | query: a lighthouse keeper' }] },
          embedContentConfig: { outputDimensionality: 768 },
        },
      ],
    });
  });

  it('asks once for the same words, also when tapped twice', async () => {
    const ask = await app();
    await Promise.all([ask('a lighthouse keeper'), ask('a lighthouse keeper')]);
    await ask('A lighthouse  keeper!');
    expect(service).toHaveBeenCalledOnce();
  });

  it('asks nothing of signs alone, nor of more than the field takes', async () => {
    const ask = await app();
    expect(await ask('?! …')).toEqual({ status: 200, body: [] });
    expect((await ask('a'.repeat(5000))).status).toBe(400);
    expect((await ask('  ')).status).toBe(400);
    expect(service).not.toHaveBeenCalled();
  });

  it('keeps a vector with its model or not at all', async () => {
    const ask = await app();
    await ask('a lighthouse keeper');
    const [kept] = await db.select().from(descriptionSearches);
    expect(kept).toMatchObject({ modelId: currentModel.id });
    for (const half of [{ modelId: null }, { embedding: null }]) {
      await expect(db.update(descriptionSearches).set(half)).rejects.toMatchObject({
        cause: { constraint: 'description_searches_vector_check' },
      });
    }
  });

  it('asks nothing without a key, or of an ordinary search', async () => {
    const hono = signedInApp({ token: 'e'.repeat(64), config });
    await hono.request('/api/rate/alex/search?q=a lighthouse keeper');
    const ask = await app();
    vi.stubEnv('GEMINI_API_KEY', undefined);
    expect((await ask('a lighthouse keeper')).status).toBe(404);
    expect(service).not.toHaveBeenCalled();
  });

  it('asks nothing over the limit of a minute', async () => {
    const ask = await app();
    for (let at = 0; at < params.description_per_minute; at++) expect((await ask(`words ${at}`)).status).toBe(200);
    expect((await ask('one more')).status).toBe(429);
    expect(service).toHaveBeenCalledTimes(params.description_per_minute);
  });

  it('asks nothing over the limit of a day', async () => {
    const ask = await app();
    const userId = (await ask('first'), (await db.select().from(descriptionSearches))[0]!.userId);
    const requestedAt = new Date(Date.now() - 3_600_000);
    await db.insert(descriptionSearches).values(
      Array.from({ length: params.description_per_day - 1 }, (_, at) => ({ userId, wordsHash: `${at}`, requestedAt })),
    );
    expect((await ask('one more')).status).toBe(429);
    expect(service).toHaveBeenCalledOnce();
  });

  it('keeps the words out of logs, errors, jobs and the database', async () => {
    const ask = await app();
    await ask('a lighthouse keeper');
    service.mockRejectedValueOnce(new Error('refused: a lonely beekeeper'));
    const failed = await ask('a lonely beekeeper');
    service.mockResolvedValueOnce(new Response('a lonely beekeeper', { status: 500 }));
    await ask('a lonely beekeeper at sea');
    expect(failed.status).toBe(503);
    const kept = JSON.stringify([logged, failed.body, await db.select().from(descriptionSearches), await db.select().from(jobRequests)]);
    expect(kept).not.toMatch(/lighthouse|beekeeper/);
    expect(logged.join()).toContain('Search by description failed');
  });

  it('drops a search after a day', async () => {
    const ask = await app();
    await ask('a lighthouse keeper');
    await db.update(descriptionSearches).set({ requestedAt: new Date(Date.now() - 25 * 3_600_000) });
    await pruneLookups();
    expect(await db.select().from(descriptionSearches)).toEqual([]);
  });
});
