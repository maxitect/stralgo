import { beforeEach, describe, expect, it } from 'vitest';
import { buildProfile } from '../engine/profile.js';
import { writeManualAudience } from './audiences.js';
import { loadProfileInputs } from './profile-inputs.js';
import {
  currentModel,
  embeddingModels,
  externalWatches,
  librarySnapshots,
  titleEmbeddings,
  titleOpinions,
  titles,
  viewers,
} from './schema/index.js';
import { useTestDb } from './test-db.js';
import { ensureViewers } from './viewers.js';

const db = useTestDb();

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const [inLibrary, elsewhere] = ['tt9900001', 'tt9900002'] as const;
const today = new Date('2026-12-01T00:00:00Z');

const snapshot = (timeOffset: number, capturedAt: string) => ({
  titleId: inLibrary,
  name: 'First Film',
  stremioType: 'movie',
  removed: false,
  temp: false,
  mtime: new Date('2026-09-01T00:00:00Z'),
  lastWatched: new Date('2026-09-01T00:00:00Z'),
  timeWatched: timeOffset,
  timeOffset,
  duration: 1000,
  overallTimeWatched: timeOffset,
  timesWatched: 0,
  flaggedWatched: 0,
  capturedAt: new Date(capturedAt),
});

beforeEach(async () => {
  await db.insert(titles).values([
    { imdbId: inLibrary, name: 'First Film', type: 'movie' },
    { imdbId: elsewhere, name: 'Second Film', type: 'movie' },
  ]);
  await db.insert(librarySnapshots).values([snapshot(200, '2026-09-01T00:00:00Z'), snapshot(900, '2026-09-02T00:00:00Z')]);
});

const configure = async (configured: (typeof alex)[]) => {
  await ensureViewers(db, { viewers: configured });
  return db.select().from(viewers).orderBy(viewers.position);
};

describe('loadProfileInputs', () => {
  it('returns the current item, its history, the marks and the audiences for two viewers', async () => {
    const [first, second] = await configure([alex, sam]);
    await writeManualAudience(db, inLibrary, [second!.id]);
    await db.insert(externalWatches).values({ titleId: elsewhere, viewerId: first!.id, createdAt: today });
    const vector = Array.from({ length: currentModel.dimension }, (_, i) => (i ? 0 : 1));
    await db.insert(embeddingModels).values(currentModel);
    await db
      .insert(titleEmbeddings)
      .values({ titleId: inLibrary, modelId: currentModel.id, embedding: vector, documentHash: 'hash' });

    const inputs = await loadProfileInputs(db);

    expect(inputs.viewers.map(({ slug }) => slug)).toEqual(['alex', 'sam']);
    expect(inputs.titles).toMatchObject([
      { titleId: inLibrary, item: { timeOffset: 900 }, audience: { viewerIds: [second!.id], source: 'manual' }, seen: [] },
      { titleId: elsewhere, item: undefined, snapshots: [], seen: [{ viewerId: first!.id, createdAt: today }] },
    ]);
    expect(inputs.titles.map((title) => title.vector)).toEqual([vector, undefined]);
    expect(inputs.titles[0]!.snapshots.map(({ timeOffset }) => timeOffset).sort()).toEqual([200, 900]);
    expect(inputs.viewers.map((viewer) => buildProfile(viewer, inputs, today).exemplars.map((e) => e.titleId))).toEqual([
      [elsewhere],
      [inLibrary],
    ]);
  });

  it('returns each viewer’s answers, on titles outside the library too', async () => {
    const [first, second] = await configure([alex, sam]);
    await db.insert(titleOpinions).values([
      { titleId: elsewhere, viewerId: second!.id, opinion: 'disliked', updatedAt: today },
      { titleId: elsewhere, viewerId: first!.id, opinion: 'favourite', updatedAt: today },
    ]);

    const inputs = await loadProfileInputs(db);

    expect(inputs.titles).toMatchObject([
      { titleId: inLibrary, opinions: [] },
      {
        titleId: elsewhere,
        item: undefined,
        opinions: [
          { viewerId: first!.id, opinion: 'favourite', updatedAt: today },
          { viewerId: second!.id, opinion: 'disliked', updatedAt: today },
        ],
      },
    ]);
  });

  it('gives a single viewer the whole library and drops a deactivated viewer’s marks and answers', async () => {
    const [, second] = await configure([alex, sam]);
    await db.insert(externalWatches).values({ titleId: elsewhere, viewerId: second!.id });
    await db.insert(titleOpinions).values({ titleId: elsewhere, viewerId: second!.id, opinion: 'liked' });
    await configure([alex]);

    const inputs = await loadProfileInputs(db);

    expect(inputs.titles.map(({ titleId }) => titleId)).toEqual([inLibrary]);
    expect(buildProfile(inputs.viewers[0]!, inputs, today).exemplars.map((e) => e.titleId)).toEqual([inLibrary]);
  });
});
