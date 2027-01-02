import { beforeEach, describe, expect, it, vi } from 'vitest';
import { latestRunItems } from '../db/latest-run.js';
import {
  currentModel,
  embeddingModels,
  imdbRatings,
  recommendationRuns,
  titleEmbeddings,
  titleOpinions,
  titles,
  versionRuns,
  versionTitles,
  versionVerdicts,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { seeded } from '../engine/clusters.js';
import type { TasteOf } from '../engine/scales.js';
import { rebuild } from './rebuild.js';
import { compareVersions, parseVersionArgs, reportVersions } from './versions.js';

const db = useTestDb();

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const options = { timezone: 'UTC', releaseRegions: ['GB'], now: new Date('2026-06-15T12:00:00Z'), curator: { enabled: false, runtime: 'api' as const } };

// An angle from 0, what the household likes, to 1.5, what it does not
const films = Array.from({ length: 400 }, (_, i) => ({ imdbId: `tt99${String(i).padStart(5, '0')}`, angle: (i % 200) / 132 }));
const rated = (from: number, angle: number) =>
  Array.from({ length: 12 }, (_, i) => ({ imdbId: `tt98${from}${String(i).padStart(4, '0')}`, angle: angle + i / 500 }));
const liked = rated(1, 0);
const disliked = rated(2, 1.5);
const vectorAt = (angle: number) =>
  Array.from({ length: currentModel.dimension }, (_, i) => [Math.cos(angle), Math.sin(angle)][i] ?? 0);
const angles = new Map([...films, ...liked, ...disliked].map(({ imdbId, angle }) => [imdbId, angle]));

/** A version that knows nothing of taste. */
const noTaste: TasteOf = (_, vectors, ids) =>
  new Map([...ids].filter((id) => vectors.has(id)).map((id) => [id, { taste: 0, rank: 0, exemplars: [] }]));

async function seed(household: (typeof alex)[]) {
  await ensureViewers(db, { viewers: household });
  await db.insert(embeddingModels).values(currentModel).onConflictDoNothing();
  const all = [...films, ...liked, ...disliked];
  await db
    .insert(titles)
    // Films and series, so that there is a row of each
    .values(
      all.map(({ imdbId }, i) => ({
        imdbId,
        name: `Name ${imdbId}`,
        type: i % 2 ? ('series' as const) : ('movie' as const),
        releaseDate: '2015-01-01',
      })),
    );
  // Ratings that have nothing to do with the angle
  const random = seeded(7);
  await db
    .insert(imdbRatings)
    .values(all.map(({ imdbId }) => ({ imdbId, averageRating: 6.5 + 2.5 * random(), voteCount: 50_000 })));
  await db.insert(titleEmbeddings).values(
    all.map(({ imdbId, angle }) => ({ titleId: imdbId, modelId: currentModel.id, documentHash: imdbId, embedding: vectorAt(angle) })),
  );
  const found = await db.select().from(viewers);
  await db.insert(titleOpinions).values(
    found.flatMap(({ id }) => [
      ...liked.map(({ imdbId }) => ({ titleId: imdbId, viewerId: id, opinion: 'loved' as const })),
      ...disliked.map(({ imdbId }) => ({ titleId: imdbId, viewerId: id, opinion: 'disliked' as const })),
    ]),
  );
}

const served = async () => {
  const { run, items } = (await latestRunItems(db))!;
  return { run: run.id, items: items.map(({ rowId, rank, titleId, reason }) => ({ rowId, rank, titleId, reason })) };
};

/** The people answer by their taste: yes to four in five of what is near it, to one in five of the rest. */
async function answerAll() {
  const random = seeded(11);
  const asked = await db.select().from(versionTitles);
  await db.insert(versionVerdicts).values(
    asked.map(({ versionRunId, viewerId, titleId }) => ({
      versionRunId,
      viewerId,
      titleId,
      verdict: random() < (angles.get(titleId)! < 0.6 ? 0.8 : 0.2) ? ('yes' as const) : ('no' as const),
      answeredAt: options.now,
    })),
  );
  return asked;
}

beforeEach(() => void vi.spyOn(console, 'log').mockImplementation(() => {}));

// Each assembles the rows up to four times, which a slow machine does not do in the usual 5 seconds
describe.each([[[alex]], [[alex, sam]]])('comparing versions for %j', { timeout: 60_000 }, (household) => {
  beforeEach(async () => {
    await seed(household);
    await rebuild(db, options);
  }, 60_000);

  it('finds no title to ask about for the engine against itself', async () => {
    await compareVersions(db, 'engine', options);
    expect(await db.select().from(versionRuns)).toHaveLength(1);
    expect(await db.select().from(versionTitles)).toEqual([]);
  });

  it('asks about what one of the two alone puts first, and leaves what is served as it was', async () => {
    const before = await served();
    await compareVersions(db, 'standard', { ...options, tasteOf: noTaste });
    const asked = await db.select().from(versionTitles);
    for (const viewer of await db.select().from(viewers)) {
      const mine = asked.filter((one) => one.viewerId === viewer.id);
      expect(mine.length).toBeGreaterThan(0);
      // Both sides' rows are as long, so as many titles are asked about for each
      expect(mine.filter((one) => one.side === 'present').length).toBe(mine.filter((one) => one.side === 'version').length);
    }
    expect(await db.select().from(recommendationRuns)).toHaveLength(1);
    expect(await served()).toEqual(before);
    // Served again, the rows are what they were
    await rebuild(db, options);
    expect((await served()).items).toEqual(before.items);
  });

  it('finds the version without taste worse from the answers', async () => {
    await compareVersions(db, 'standard', { ...options, tasteOf: noTaste });
    await answerAll();
    const report = await reportVersions(db);
    expect(report).toContain('the served engine is ahead');
    expect(report).not.toContain('standard is ahead');
    expect(report).not.toContain('tt99');
    expect(report).not.toMatch(/alex|sam/i);
  });
});

describe('the job’s arguments', () => {
  it('name a version, the standard score when none is named', () => {
    expect([parseVersionArgs([]), parseVersionArgs(['chance']), parseVersionArgs(['engine'])]).toEqual([
      'standard',
      'chance',
      'engine',
    ]);
    for (const args of [['none'], ['toString'], ['chance', 'standard']]) expect(() => parseVersionArgs(args)).toThrow('Usage');
  });
});
