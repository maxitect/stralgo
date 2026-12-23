import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from '../config.js';
import { impressions, recommendationItems, recommendationRuns, titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { params } from '../engine/params.js';
import { createApp } from './app.js';

const db = useTestDb();

const token = 'b'.repeat(64);
const appIn = (timezone: string) =>
  createApp({
    token,
    config: configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB', timezone }),
  });
const app = appIn('UTC');
const row = `/${token}/catalog/movie/for-alex-movie`;
const size = params.impression_depth + 5;
const titleId = (rank: number) => `tt99${String(rank).padStart(5, '0')}`;

let errorLog: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function seedRun() {
  const ranks = Array.from({ length: size }, (_, i) => i + 1);
  await db
    .insert(titles)
    .values(ranks.map((rank) => ({ imdbId: titleId(rank), name: `Film ${rank}`, type: 'movie' as const })));
  const [run] = await db.insert(recommendationRuns).values({ engine: 'naive', outcome: 'succeeded' }).returning();
  await db.insert(recommendationItems).values(
    ranks.map((rank) => ({ runId: run!.id, rowId: 'for-alex-movie', rank, titleId: titleId(rank), reason: '-' })),
  );
}

const logged = () =>
  db
    .select({
      titleId: impressions.titleId,
      rowId: impressions.rowId,
      position: impressions.position,
      shownOn: impressions.shownOn,
    })
    .from(impressions)
    .orderBy(asc(impressions.shownOn), asc(impressions.position));

/** Requests, then waits for the write that the response does not wait for. */
async function get(path: string, from = app) {
  const response = await from.request(path);
  await vi.waitFor(() => expect(db.$client.totalCount - db.$client.idleCount + db.$client.waitingCount).toBe(0));
  return response;
}

const clock = (instant: string) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(instant));
};

describe('impressions', () => {
  it('logs the first titles of the row with their positions', async () => {
    await seedRun();
    clock('2026-06-15T12:00:00Z');
    expect((await get(`${row}.json`)).status).toBe(200);
    expect(await logged()).toEqual(
      Array.from({ length: params.impression_depth }, (_, i) => ({
        titleId: titleId(i + 1),
        rowId: 'for-alex-movie',
        position: i + 1,
        shownOn: '2026-06-15',
      })),
    );
  });

  it('logs a title once per row per day, however many requests come at once', async () => {
    await seedRun();
    clock('2026-06-15T12:00:00Z');
    const responses = await Promise.all([get(`${row}.json`), get(`${row}.json`), get(`${row}.json`)]);
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
    await get(`${row}.json`);
    expect(await logged()).toHaveLength(params.impression_depth);
    expect(errorLog).not.toHaveBeenCalled();
    clock('2026-06-16T12:00:00Z');
    await get(`${row}.json`);
    expect(await logged()).toHaveLength(2 * params.impression_depth);
  });

  it.each([
    ['Pacific/Auckland', '2026-06-16'],
    ['UTC', '2026-06-15'],
  ])('dates the day in %s', async (timezone, shownOn) => {
    await seedRun();
    clock('2026-06-15T23:30:00Z');
    await get(`${row}.json`, appIn(timezone));
    expect(new Set((await logged()).map((impression) => impression.shownOn))).toEqual(new Set([shownOn]));
  });

  it('logs nothing for a later page, a wrong token or an empty row', async () => {
    await seedRun();
    await get(`${row}/skip=20.json`);
    await get(`${row}/skip=100.json`);
    expect((await get(`/${'c'.repeat(64)}/catalog/movie/for-alex-movie.json`)).status).toBe(404);
    await get(`/${token}/catalog/series/for-alex-series.json`);
    expect(await logged()).toEqual([]);
    expect(errorLog).not.toHaveBeenCalled();
  });

  const writing = (result: () => Promise<unknown>) => () => ({ values: () => ({ onConflictDoNothing: result }) });

  it.each([
    [
      'throws',
      () => {
        throw new Error(`failed for ${token}`);
      },
    ],
    ['rejects', writing(() => Promise.reject(new Error(`failed for ${token}`)))],
  ])('serves the catalog when the insert %s', async (_, failure) => {
    await seedRun();
    vi.stubEnv('ADDON_TOKEN', token);
    vi.spyOn(db, 'insert').mockImplementation(failure as never);
    const response = await app.request(`${row}.json`);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { metas: unknown[] }).metas).toHaveLength(size);
    await vi.waitFor(() => expect(errorLog).toHaveBeenCalledWith('Impressions not recorded: failed for <redacted>'));
  });

  it('does not hold the response for a write that never ends', async () => {
    await seedRun();
    vi.spyOn(db, 'insert').mockImplementation(writing(() => new Promise(() => {})) as never);
    expect((await app.request(`${row}.json`)).status).toBe(200);
  });
});
