import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { configSchema } from '../config.js';
import { imdbRatings, jobRuns, recommendationItems, recommendationRuns, titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { createApp } from './app.js';
import { authSecret } from '../auth/test-session.js';
import { metaPreviewSchema } from './schemas.js';

const db = useTestDb();

const token = 'b'.repeat(64);
const encodedToken = '%62'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const appFor = (viewers: object[]) => createApp({ token, config: configSchema.parse({ viewers, region: 'GB' }), authSecret });
const app = appFor([alex, sam]);
const catalog = `/${token}/catalog/movie/for-us-movie.json`;
const seriesCatalog = `/${token}/catalog/series/for-us-series.json`;
const metas = async (path: string, from = app) => {
  const response = await from.request(path);
  expect(response.status).toBe(200);
  return z.strictObject({ metas: z.array(metaPreviewSchema) }).parse(await response.json()).metas;
};

let log: ReturnType<typeof vi.spyOn>;
let errorLog: ReturnType<typeof vi.spyOn>;
const logged = () => [...log.mock.calls, ...errorLog.mock.calls].flat().join('\n');

beforeEach(() => {
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
});

async function seedRun(pairId = 'for-us') {
  await db.insert(titles).values([
    { imdbId: 'tt9900001', name: 'First Film', type: 'movie', releaseDate: '1999-03-31' },
    { imdbId: 'tt9900002', name: 'Second Film', type: 'movie' },
    { imdbId: 'tt9900003', name: 'Only Series', type: 'series' },
  ]);
  const [run] = await db.insert(recommendationRuns).values({ engine: 'naive', outcome: 'succeeded' }).returning();
  const rowId = `${pairId}-movie`;
  await db.insert(recommendationItems).values([
    { runId: run!.id, rowId, rank: 2, titleId: 'tt9900001', reason: 'Reason two' },
    { runId: run!.id, rowId, rank: 1, titleId: 'tt9900002', reason: 'Reason one' },
    { runId: run!.id, rowId: `${pairId}-series`, rank: 1, titleId: 'tt9900003', reason: 'Reason three' },
  ]);
}

describe('token guard', () => {
  it.each([
    '/manifest.json',
    `/${'c'.repeat(64)}/manifest.json`,
    `/${token.slice(1)}/manifest.json`,
    `/${token}x/manifest.json`,
    `/${token.toUpperCase()}/manifest.json`,
    `/%62${token.slice(1)}/manifest.json`,
    `/${encodedToken}/manifest.json`,
    `//${token}/manifest.json`,
    `/x/${token}/manifest.json`,
    `/${token}`,
    `/${token}/unknown`,
    `/${token}/catalog/movie/for-us/skip=abc.json`,
  ])('answers %s with an empty 404', async (path) => {
    const response = await app.request(path);
    expect(response.status).toBe(404);
    expect(response.headers.get('content-length')).toBe('0');
    expect(await response.text()).toBe('');
    expect(logged()).not.toContain(token.slice(1));
  });
});

describe('catalog', () => {
  it('is empty with no run', async () => {
    expect(await metas(catalog)).toEqual([]);
  });

  it('gives the IMDb rating of a rated title, and no field for another', async () => {
    await seedRun();
    await db.insert(imdbRatings).values({ imdbId: 'tt9900001', averageRating: 8, voteCount: 120 });
    const [unrated, rated] = await metas(catalog);
    expect(rated!.imdbRating).toBe('8.0');
    expect(unrated).not.toHaveProperty('imdbRating');
  });

  it('serves each row of the latest run under its type, in rank order', async () => {
    await seedRun();
    const poster = (id: string) => `https://images.metahub.space/poster/medium/${id}/img`;
    expect(await metas(catalog)).toEqual([
      { id: 'tt9900002', type: 'movie', name: 'Second Film', poster: poster('tt9900002'), description: 'Reason one' },
      {
        id: 'tt9900001',
        type: 'movie',
        name: 'First Film',
        poster: poster('tt9900001'),
        description: 'Reason two',
        releaseInfo: '1999',
      },
    ]);
    expect(await metas(seriesCatalog)).toEqual([
      { id: 'tt9900003', type: 'series', name: 'Only Series', poster: poster('tt9900003'), description: 'Reason three' },
    ]);
  });

  it('skips the given number of items', async () => {
    await seedRun();
    const rest = await metas(`/${token}/catalog/movie/for-us-movie/skip=1.json`);
    expect(rest.map((meta) => meta.id)).toEqual(['tt9900001']);
    expect(await metas(`/${token}/catalog/movie/for-us-movie/skip=100.json`)).toEqual([]);
    expect(await metas(`/${token}/catalog/series/for-us-series/skip=1.json`)).toEqual([]);
  });

  it("serves the lone viewer's rows", async () => {
    await seedRun('for-alex');
    expect(await metas(`/${token}/catalog/movie/for-alex-movie.json`, appFor([alex]))).toHaveLength(2);
    expect(await metas(`/${token}/catalog/series/for-alex-series.json`, appFor([alex]))).toHaveLength(1);
  });

  it.each([
    'movie/unknown',
    'series/for-us-movie',
    'movie/for-us-series',
    'movie/for-us',
    'movie/for-chris-movie',
  ])('is empty for %s', async (row) => {
    await seedRun(row.includes('for-chris') ? 'for-chris' : 'for-us');
    expect(await metas(`/${token}/catalog/${row}.json`)).toEqual([]);
  });

  it('lets no client keep an empty catalog', async () => {
    const { headers } = await app.request(catalog);
    expect(headers.get('cache-control')).toBe('no-store');
    expect(headers.get('access-control-allow-origin')).toBe('*');
  });

  it('carries the cache and CORS headers', async () => {
    await seedRun();
    for (const [path, kept] of [
      [catalog, 'max-age=900, stale-while-revalidate=3600, stale-if-error=86400'],
      // The addon is installed again after a change of the rows, and must not come from a cache
      [`/${token}/manifest.json`, 'no-store'],
    ] as const) {
      const { headers } = await app.request(path);
      expect(headers.get('cache-control')).toBe(kept);
      expect(headers.get('access-control-allow-origin')).toBe('*');
    }
  });
});

describe('health', () => {
  it('reports nothing yet on an empty database', async () => {
    const response = await app.request('/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', latestRunAgeSeconds: null, jobs: [] });
  });

  it("reports the run's age and each job's last outcome, without error text", async () => {
    await seedRun();
    const finishedAt = new Date(Date.UTC(2026, 0, 3));
    await db.insert(jobRuns).values([
      { jobName: 'sync', outcome: 'succeeded', startedAt: new Date(Date.UTC(2026, 0, 1)), finishedAt },
      { jobName: 'sync', outcome: 'failed', error: 'private detail', startedAt: new Date(Date.UTC(2026, 0, 2)), finishedAt },
      { jobName: 'rebuild', outcome: 'succeeded', finishedAt },
    ]);
    const response = await app.request('/health');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const text = await response.text();
    expect(text).not.toMatch(/private detail|First Film|tt99|alex/i);
    expect(JSON.parse(text)).toMatchObject({
      latestRunAgeSeconds: expect.any(Number),
      jobs: [
        { name: 'rebuild', outcome: 'succeeded' },
        { name: 'sync', outcome: 'failed', startedAt: '2026-01-02T00:00:00.000Z', finishedAt: '2026-01-03T00:00:00.000Z' },
      ],
    });
  });
});

describe('unresponsive database', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([catalog, '/health', '/'])('answers %s with an uncached, empty 500', async (path) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const query = vi.spyOn(db.$client, 'query').mockImplementation(() => new Promise(() => {}));
    const pending = app.request(path);
    await vi.advanceTimersByTimeAsync(10_000);
    const response = await pending;
    query.mockRestore();
    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
  });
});

describe('logs', () => {
  it('writes <token> for the token and drops the query', async () => {
    await app.request(`${catalog}?key=${token}`);
    expect(logged()).toContain('GET /<token>/catalog/movie/for-us-movie.json 200');
    expect(logged()).not.toContain(token);
  });

  it.each([token, token.toUpperCase(), encodedToken])('drops a path that repeats the token as %s', async (copy) => {
    await app.request(`/${token}/catalog/movie/${copy}.json`);
    expect(logged()).toMatch(/^GET \/<token>\/<omitted> 200 \d+ms$/);
  });

  it('keeps the token out of a failed request', async () => {
    const failure = vi.spyOn(db, 'select').mockImplementation(() => {
      throw new Error(`failed for ${token}`);
    });
    vi.stubEnv('ADDON_TOKEN', token);
    const response = await app.request(catalog);
    failure.mockRestore();
    vi.unstubAllEnvs();
    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
    expect(logged()).toContain('Request failed: failed for <redacted>');
    expect(logged()).not.toContain(token);
  });
});
