import { beforeEach, describe, expect, it } from 'vitest';
import { readAudiences, writeManualAudience, writeProposedAudience } from './audiences.js';
import { titleAudiences, titles, viewers } from './schema/index.js';
import { useTestDb } from './test-db.js';
import { ensureViewers } from './viewers.js';

const db = useTestDb();

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const kit = { slug: 'kit', name: 'Kit' };
const title = 'tt9900001';
const stored = () =>
  db
    .select({ viewerId: titleAudiences.viewerId, source: titleAudiences.source, confidence: titleAudiences.confidence })
    .from(titleAudiences)
    .orderBy(titleAudiences.viewerId);
const audience = async () => (await readAudiences([title])).get(title);

let alexId: number;
let samId: number;

beforeEach(async () => {
  await ensureViewers({ viewers: [alex, sam] });
  [alexId, samId] = (await db.select().from(viewers).orderBy(viewers.position)).map(({ id }) => id) as [number, number];
  await db.insert(titles).values({ imdbId: title, name: 'First Film', type: 'movie' });
});

describe('writes', () => {
  it.each(['guess', 'auto'] as const)('leaves a manual audience alone on a %s write', async (source) => {
    await writeManualAudience(title, [alexId]);
    const before = await stored();
    await writeProposedAudience(title, [samId], source, 0.9);
    expect(await stored()).toEqual(before);
  });

  it('replaces a guess with an automatic audience', async () => {
    await writeProposedAudience(title, [alexId, samId], 'guess');
    await writeProposedAudience(title, [samId], 'auto', 0.8);
    expect(await stored()).toEqual([{ viewerId: samId, source: 'auto', confidence: 0.8 }]);
  });

  it.each(['guess', 'auto', 'manual'] as const)('replaces a %s audience with a manual one', async (source) => {
    if (source === 'manual') await writeManualAudience(title, [alexId]);
    else await writeProposedAudience(title, [alexId], source, 0.5);
    await writeManualAudience(title, [alexId, samId, samId]);
    expect(await stored()).toEqual([
      { viewerId: alexId, source: 'manual', confidence: null },
      { viewerId: samId, source: 'manual', confidence: null },
    ]);
  });

  it('rejects an empty audience and changes nothing', async () => {
    await writeProposedAudience(title, [alexId], 'guess');
    const before = await stored();
    await expect(writeManualAudience(title, [])).rejects.toThrow('at least one viewer');
    await expect(writeProposedAudience(title, [], 'auto', 1)).rejects.toThrow('at least one viewer');
    expect(await stored()).toEqual(before);
  });

  it('rejects an unknown or deactivated viewer and changes nothing', async () => {
    await ensureViewers({ viewers: [alex, kit] });
    await writeProposedAudience(title, [alexId], 'guess');
    const before = await stored();
    for (const viewerIds of [[samId], [alexId, samId], [alexId, 999]]) {
      await expect(writeManualAudience(title, viewerIds)).rejects.toThrow('active viewers only');
      await expect(writeProposedAudience(title, viewerIds, 'auto', 1)).rejects.toThrow('active viewers only');
    }
    expect(await stored()).toEqual(before);
  });

  it('keeps the old audience when the insert fails', async () => {
    await writeProposedAudience(title, [alexId], 'guess');
    const before = await stored();
    await expect(writeProposedAudience(title, [samId], 'auto', 'high' as never)).rejects.toThrow('insert into');
    expect(await stored()).toEqual(before);
  });

  it('never lets a concurrent automatic write replace a manual one', async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await db.delete(titleAudiences);
      await writeProposedAudience(title, [alexId], 'guess');
      await Promise.all([writeManualAudience(title, [alexId]), writeProposedAudience(title, [samId], 'auto', 1)]);
      expect(await stored()).toEqual([{ viewerId: alexId, source: 'manual', confidence: null }]);
    }
  });
});

describe('reads', () => {
  it('returns the set of viewers and their source', async () => {
    await writeManualAudience(title, [samId, alexId]);
    expect(await audience()).toEqual({ viewerIds: [alexId, samId], source: 'manual' });
  });

  it('has no entry for an unlabelled title', async () => {
    expect(await audience()).toBeUndefined();
  });

  it('leaves out a deactivated viewer', async () => {
    await ensureViewers({ viewers: [alex, sam, kit] });
    await writeManualAudience(title, [alexId, samId]);
    await ensureViewers({ viewers: [alex, kit] });
    expect(await audience()).toEqual({ viewerIds: [alexId], source: 'manual' });
  });

  it('has no entry while every viewer in the audience is deactivated', async () => {
    await writeManualAudience(title, [samId]);
    await ensureViewers({ viewers: [alex, kit] });
    expect(await audience()).toBeUndefined();
    await writeProposedAudience(title, [alexId], 'auto', 1);
    await ensureViewers({ viewers: [alex, sam] });
    expect(await audience()).toEqual({ viewerIds: [samId], source: 'manual' });
  });

  it('gives a lone viewer every title, without reading or writing the table', async () => {
    await ensureViewers({ viewers: [alex] });
    await writeManualAudience(title, [alexId]);
    await writeProposedAudience(title, [alexId], 'guess');
    expect(await stored()).toEqual([]);
    expect(await audience()).toEqual({ viewerIds: [alexId], source: null });
  });
});
