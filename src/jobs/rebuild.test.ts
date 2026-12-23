import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withJobRun } from '../db/job-run.js';
import { latestRun, latestRunItems } from '../db/latest-run.js';
import {
  currentModel,
  embeddingModels,
  imdbRatings,
  jobRunCounts,
  librarySnapshots,
  recommendationRuns,
  titleEmbeddings,
  titles,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { rebuild, type TasteOf } from './rebuild.js';

const db = useTestDb();

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const SEED = 'tt9900001';
const range = (from: number, type: 'movie' | 'series') =>
  Array.from({ length: 130 }, (_, index) => ({ imdbId: `tt99${from}${String(index).padStart(4, '0')}`, type }));
const pool = [...range(2, 'movie'), ...range(3, 'series')];

/** Every candidate has a taste, the higher its id the better, and the seed as its exemplar. */
const tasteOf: TasteOf = (_, __, ids) =>
  new Map(ids.map((id, index) => [id, { taste: index / ids.length, exemplars: [{ titleId: SEED, share: 0.5 }] }]));

const options = { timezone: 'UTC', now: new Date('2026-06-15T12:00:00Z'), tasteOf };

async function watch(titleId: string) {
  await db.insert(librarySnapshots).values({
    titleId,
    name: titleId,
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
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers({ viewers: [alex, sam] });
  await db.insert(embeddingModels).values(currentModel).onConflictDoNothing();
  const all = [{ imdbId: SEED, type: 'movie' as const }, ...pool];
  await db.insert(titles).values(all.map((title) => ({ ...title, name: `Name ${title.imdbId}`, releaseDate: '2015-01-01' })));
  await db.insert(imdbRatings).values(all.map(({ imdbId }) => ({ imdbId, averageRating: 8, voteCount: 50_000 })));
  const embedding = Array.from({ length: currentModel.dimension }, (_, index) => (index ? 0 : 1));
  await db
    .insert(titleEmbeddings)
    .values(all.map(({ imdbId }) => ({ titleId: imdbId, modelId: currentModel.id, documentHash: imdbId, embedding })));
  await watch(SEED);
});

const rowsOf = async () => Map.groupBy((await latestRunItems())!.items, (item) => item.rowId);

describe('rebuild', () => {
  it('writes the shared rows and a pair per viewer, each title once, with breakdowns and reasons', async () => {
    await rebuild(options);
    const rows = await rowsOf();
    for (const key of ['us', 'alex', 'sam']) {
      for (const type of ['movie', 'series']) {
        const items = rows.get(`for-${key}-${type}`)!;
        expect(items.map((item) => item.rank)).toEqual(Array.from({ length: items.length }, (_, index) => index + 1));
        expect(items.length).toBeGreaterThan(0);
        expect(items.length).toBeLessThanOrEqual(40);
      }
    }
    const items = [...rows.values()].flat();
    expect(new Set(items.map((item) => item.titleId)).size).toBe(items.length);
    expect(items.map((item) => item.titleId)).not.toContain(SEED);
    for (const item of items) {
      const { score, taste, quality, freshness, intent, curator, decay } = item;
      expect(taste! + quality! + freshness! + intent! + curator! + decay!).toBeCloseTo(score!, 10);
      expect(item.reason).not.toBe('');
    }
    expect(rows.get('for-alex-movie')![0]!.reason).toBe(`Because you liked Name ${SEED}`);
    expect(await db.select().from(recommendationRuns)).toMatchObject([{ engine: 'hybrid', outcome: 'succeeded' }]);
  });

  it('writes no shared row for one viewer', async () => {
    await ensureViewers({ viewers: [alex] });
    await rebuild(options);
    expect([...(await rowsOf()).keys()].filter((id) => id.startsWith('for-')).sort()).toEqual([
      'for-alex-movie',
      'for-alex-series',
    ]);
  });

  it('drops a title from every row once it is watched', async () => {
    await rebuild(options);
    const [placed] = await latestRun('for-us-movie');
    await watch(placed!.titleId);
    await rebuild(options);
    expect((await latestRunItems())!.items.map((item) => item.titleId)).not.toContain(placed!.titleId);
  });

  it('records its job run with no counter', async () => {
    await withJobRun('rebuild', () => rebuild(options));
    expect(await db.select().from(jobRunCounts)).toEqual([]);
  });

  it('keeps the previous run when the engine throws', async () => {
    await rebuild(options);
    const before = await latestRun('for-us-movie');
    const failing: TasteOf = () => {
      throw new Error('ranking failed');
    };
    await expect(rebuild({ ...options, tasteOf: failing })).rejects.toThrow('ranking failed');
    expect(await latestRun('for-us-movie')).toEqual(before);
    expect(await db.select().from(recommendationRuns)).toHaveLength(1);
  });
});
