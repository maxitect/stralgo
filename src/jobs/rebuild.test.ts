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
import { params } from '../engine/params.js';
import { viewerTaste } from '../engine/score.js';
import { rebuild } from './rebuild.js';

vi.mock('../engine/score.js', async (actual) => {
  const score = await actual<typeof import('../engine/score.js')>();
  return { ...score, viewerTaste: vi.fn(score.viewerTaste) };
});

const db = useTestDb();

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const SEED = 'tt9900001';
const range = (from: number, type: 'movie' | 'series') =>
  Array.from({ length: 130 }, (_, index) => ({ imdbId: `tt99${from}${String(index).padStart(4, '0')}`, type }));
const pool = [...range(2, 'movie'), ...range(3, 'series')];

const options = { timezone: 'UTC', now: new Date('2026-06-15T12:00:00Z') };

/** A vector at the given angle to the seed's: the smaller, the more similar. */
const vectorAt = (angle: number) =>
  Array.from({ length: currentModel.dimension }, (_, index) => [Math.cos(angle), Math.sin(angle)][index] ?? 0);

/** The higher a candidate's place in the pool, the closer to the seed, and the seed itself closest. */
const angle = (imdbId: string) => (imdbId === SEED ? 0 : 1 - pool.findIndex((title) => title.imdbId === imdbId) / 300);

async function add(all: { imdbId: string; type: 'movie' | 'series' }[], rating = 8, at = angle) {
  await db.insert(titles).values(all.map((title) => ({ ...title, name: `Name ${title.imdbId}`, releaseDate: '2015-01-01' })));
  await db.insert(imdbRatings).values(all.map(({ imdbId }) => ({ imdbId, averageRating: rating, voteCount: 50_000 })));
  await db.insert(titleEmbeddings).values(
    all.map(({ imdbId }) => ({
      titleId: imdbId,
      modelId: currentModel.id,
      documentHash: imdbId,
      embedding: vectorAt(at(imdbId)),
    })),
  );
}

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
  vi.mocked(viewerTaste).mockClear();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers({ viewers: [alex, sam] });
  await db.insert(embeddingModels).values(currentModel).onConflictDoNothing();
  await add([{ imdbId: SEED, type: 'movie' }, ...pool]);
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

  it('takes each taste percentile among the eligible titles alone, as the backtest does', async () => {
    // Closer to the seed than any candidate, and removed by the quality floor
    const poor = range(4, 'movie');
    await add(poor, 3, () => 0.01);
    await rebuild(options);
    const items = (await latestRunItems())!.items;
    const best = items.find((item) => item.titleId === pool.at(-1)!.imdbId)!;
    // The best title is in the shared row, whose entries carry the bonus (SPEC §6.5)
    expect(best.taste).toBeCloseTo(params.w_taste * (1 + params.shared_bonus), 10);
    for (const call of vi.mocked(viewerTaste).mock.calls) {
      const ids = [...call[2]];
      expect(ids).toHaveLength(pool.length);
      expect(ids).not.toContain(SEED);
    }
  });

  it('keeps the previous run when the engine throws', async () => {
    await rebuild(options);
    const before = await latestRun('for-us-movie');
    vi.mocked(viewerTaste).mockImplementationOnce(() => {
      throw new Error('ranking failed');
    });
    await expect(rebuild(options)).rejects.toThrow('ranking failed');
    expect(await latestRun('for-us-movie')).toEqual(before);
    expect(await db.select().from(recommendationRuns)).toHaveLength(1);
  });
});
