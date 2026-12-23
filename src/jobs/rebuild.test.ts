import { describe, expect, it, beforeEach, vi } from 'vitest';
import { withJobRun } from '../db/job-run.js';
import { latestRun } from '../db/latest-run.js';
import { jobRunCounts, librarySnapshots, recommendationRuns, titleRelated, titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { rebuild } from './rebuild.js';

const db = useTestDb();

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const SEED = 'tt9900001';
const candidates = Array.from({ length: 45 }, (_, index) => `tt99200${String(index).padStart(2, '0')}`);

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers({ viewers: [alex, sam] });
  await db
    .insert(titles)
    .values([SEED, ...candidates].map((imdbId, popularity) => ({ imdbId, name: imdbId, type: 'movie', popularity } as const)));
  await db.insert(librarySnapshots).values({
    titleId: SEED,
    name: 'Seed',
    stremioType: 'movie',
    removed: false,
    temp: false,
    mtime: new Date(Date.UTC(2026, 0, 1)),
    timeWatched: 0,
    timeOffset: 0,
    duration: 0,
    overallTimeWatched: 0,
    timesWatched: 1,
    flaggedWatched: 1,
  });
  await db.insert(titleRelated).values(candidates.map((titleId) => ({ seedTitleId: SEED, titleId })));
});

const series = Array.from({ length: 45 }, (_, index) => `tt99300${String(index).padStart(2, '0')}`);

/** Series that are all more popular than any film, so a mixed ranking would hold no film. */
async function addSeries() {
  await db
    .insert(titles)
    .values(series.map((imdbId, index) => ({ imdbId, name: imdbId, type: 'series', popularity: 100 + index }) as const));
  await db.insert(titleRelated).values(series.map((titleId) => ({ seedTitleId: SEED, titleId })));
}

const ranks = (items: Awaited<ReturnType<typeof latestRun>>) => items.map((item) => item.rank);
const oneToForty = Array.from({ length: 40 }, (_, index) => index + 1);

describe('rebuild', () => {
  it('writes the top 40 to the shared film row for two viewers', async () => {
    await rebuild();
    const items = await latestRun('for-us-movie');
    expect(ranks(items)).toEqual(oneToForty);
    expect(items[0]).toMatchObject({ titleId: candidates[44], reason: `Because you watched ${SEED}`, score: null });
    expect(await latestRun('for-alex-movie')).toEqual([]);
    expect(await db.select().from(recommendationRuns)).toMatchObject([{ engine: 'naive', outcome: 'succeeded' }]);
  });

  it("writes them to the viewer's rows for one viewer", async () => {
    await ensureViewers({ viewers: [alex] });
    await addSeries();
    await rebuild();
    expect(ranks(await latestRun('for-alex-movie'))).toEqual(oneToForty);
    expect(ranks(await latestRun('for-alex-series'))).toEqual(oneToForty);
    expect(await latestRun('for-us-movie')).toEqual([]);
    expect(await latestRun('for-us-series')).toEqual([]);
  });

  it('ranks each type on its own when series outrank every film', async () => {
    await addSeries();
    await rebuild();
    const best = (ids: string[]) => ids.toReversed().slice(0, 40);
    for (const [rowId, ids] of [['for-us-movie', candidates], ['for-us-series', series]] as const) {
      const items = await latestRun(rowId);
      expect(ranks(items)).toEqual(oneToForty);
      expect(items.map((item) => item.titleId)).toEqual(best(ids));
    }
  });

  it('leaves the film row empty when no film is a candidate', async () => {
    await db.delete(titleRelated);
    await addSeries();
    await rebuild();
    expect(await latestRun('for-us-movie')).toEqual([]);
    expect(ranks(await latestRun('for-us-series'))).toEqual(oneToForty);
    expect(await db.select().from(recommendationRuns)).toMatchObject([{ outcome: 'succeeded' }]);
  });

  it('records its job run with no counter', async () => {
    await withJobRun('rebuild', () => rebuild());
    expect(await db.select().from(jobRunCounts)).toEqual([]);
  });

  it('reads the newest run', async () => {
    await rebuild();
    await rebuild(() => [{ titleId: candidates[0]!, reason: 'Newer' }]);
    expect(await latestRun('for-us-movie')).toMatchObject([{ rank: 1, reason: 'Newer' }]);
  });

  it('keeps the previous run when the ranking throws', async () => {
    await rebuild();
    const before = await latestRun('for-us-movie');
    await expect(
      rebuild(() => {
        throw new Error('ranking failed');
      }),
    ).rejects.toThrow('ranking failed');
    expect(await latestRun('for-us-movie')).toEqual(before);
    expect(await db.select().from(recommendationRuns)).toHaveLength(1);
  });

  it('keeps the previous run when the write fails half way', async () => {
    await rebuild();
    const before = await latestRun('for-us-movie');
    // The second item repeats a title, which one run cannot hold
    await expect(
      rebuild(() => [
        { titleId: candidates[0]!, reason: 'First' },
        { titleId: candidates[0]!, reason: 'Second' },
      ]),
    ).rejects.toThrow();
    expect(await latestRun('for-us-movie')).toEqual(before);
    expect(await db.select().from(recommendationRuns)).toHaveLength(1);
  });
});
