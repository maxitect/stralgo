import { desc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { writeManualAudience } from '../db/audiences.js';
import {
  currentModel,
  embeddingModels,
  jobRuns,
  librarySnapshots,
  titleAudiences,
  titleAudienceViewers,
  titleEmbeddings,
  titles,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { attribute } from './attribute.js';
import { jobs } from './registry.js';

const db = useTestDb();

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };

const alexes = ['tt9900001', 'tt9900002'];
const sams = ['tt9900003', 'tt9900004'];
const clear = 'tt9900005';
const unclear = 'tt9900006';
const noVector = 'tt9900007';
const manual = 'tt9900008';
const vectors: Record<string, number[]> = {
  [alexes[0]!]: [1, 0, 0],
  [alexes[1]!]: [1, 0.05, 0],
  [sams[0]!]: [0, 1, 0],
  [sams[1]!]: [0.05, 1, 0],
  [clear]: [1, 0.02, 0],
  [unclear]: [0, 0, 1],
  [manual]: [1, 0, 0],
};
const all = [...alexes, ...sams, clear, unclear, noVector, manual];

const stored = async () => {
  const slugs = new Map((await db.select().from(viewers)).map(({ id, slug }) => [id, slug]));
  const audiences = await db.select().from(titleAudiences).orderBy(titleAudiences.titleId);
  const members = await db
    .select()
    .from(titleAudienceViewers)
    .orderBy(titleAudienceViewers.titleId, titleAudienceViewers.viewerId);
  return Object.fromEntries(
    audiences.map(({ titleId, source }) => [
      titleId,
      [source, ...members.filter((row) => row.titleId === titleId).map((row) => slugs.get(row.viewerId)!)].join(' '),
    ]),
  );
};

async function label() {
  const [alexId, samId] = (await db.select().from(viewers).orderBy(viewers.position)).map(({ id }) => id);
  for (const titleId of alexes) await writeManualAudience(titleId, [alexId!]);
  for (const titleId of sams) await writeManualAudience(titleId, [samId!]);
  await writeManualAudience(manual, [samId!]);
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers({ viewers: [alex, sam] });
  await db.insert(titles).values(all.map((imdbId) => ({ imdbId, name: imdbId, type: 'movie' as const })));
  await db.insert(librarySnapshots).values(
    all.map((titleId) => ({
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
    })),
  );
  await db.insert(embeddingModels).values(currentModel);
  await db.insert(titleEmbeddings).values(
    Object.entries(vectors).map(([titleId, values]) => ({
      titleId,
      modelId: currentModel.id,
      embedding: [...values, ...Array<number>(currentModel.dimension - values.length).fill(0)],
      documentHash: 'synthetic',
    })),
  );
});

describe('attribute', () => {
  it('labels a clear title, queues an unclear one and leaves the rest', async () => {
    await label();
    const before = await stored();
    expect(await attribute()).toEqual({ rowsRead: 3, rowsWritten: 2, rowsSkipped: 1 });
    expect(console.log).toHaveBeenCalledWith('attribute: 1 auto, 1 queued, 1 skipped with no vector');
    expect(await stored()).toEqual({ ...before, [clear]: 'auto alex', [unclear]: 'guess alex sam' });
    expect((await stored())[manual]).toBe('manual sam');
  });

  it('writes nothing on a second run', async () => {
    await label();
    await attribute();
    const before = await db.select().from(titleAudiences).orderBy(titleAudiences.titleId);
    expect(await attribute()).toEqual({ rowsRead: 1, rowsWritten: 0, rowsSkipped: 1 });
    expect(await db.select().from(titleAudiences).orderBy(titleAudiences.titleId)).toEqual(before);
  });

  it('leaves a manual audience whose viewers are all deactivated, and does not count it', async () => {
    await label();
    await ensureViewers({ viewers: [alex, sam, { slug: 'jo', name: 'Jo' }] });
    const [, , jo] = await db.select().from(viewers).orderBy(viewers.position);
    await writeManualAudience(clear, [jo!.id]);
    await ensureViewers({ viewers: [alex, sam] });
    expect(await attribute()).toEqual({ rowsRead: 3, rowsWritten: 1, rowsSkipped: 1 });
    expect((await stored())[clear]).toBe('manual jo');
  });

  it('does nothing with one viewer, and records a successful run', async () => {
    await ensureViewers({ viewers: [alex] });
    await jobs.attribute!([]);
    expect(await stored()).toEqual({});
    const [run] = await db.select().from(jobRuns).where(eq(jobRuns.jobName, 'attribute')).orderBy(desc(jobRuns.id));
    expect(run).toMatchObject({ outcome: 'succeeded', rowsRead: 0, rowsWritten: 0, rowsSkipped: 0 });
  });
});
