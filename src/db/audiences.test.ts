import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { readAudiences, writeManualAudience, writeProposedAudience } from './audiences.js';
import { titleAudiences, titleAudienceViewers, titles, viewers } from './schema/index.js';
import { useTestDb } from './test-db.js';
import { ensureViewers } from './viewers.js';

const db = useTestDb();

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const kit = { slug: 'kit', name: 'Kit' };
const title = 'tt9900001';
const stored = () =>
  db
    .select({
      viewerId: titleAudienceViewers.viewerId,
      source: titleAudiences.source,
      confidence: titleAudiences.confidence,
    })
    .from(titleAudiences)
    .innerJoin(titleAudienceViewers, eq(titleAudienceViewers.titleId, titleAudiences.titleId))
    .orderBy(titleAudienceViewers.viewerId);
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

describe('a wider transaction', () => {
  it('takes a manual audience with it when it rolls back', async () => {
    await writeManualAudience(title, [alexId]);
    const before = await stored();
    await expect(
      db.transaction(async (tx) => {
        await writeManualAudience(title, [samId], tx);
        throw new Error('later step failed');
      }),
    ).rejects.toThrow('later step failed');
    expect(await stored()).toEqual(before);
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

describe('constraints', () => {
  type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
  const label = async (tx: Transaction, viewerIds: number[], confidence: number | null = null) => {
    await tx.insert(titleAudiences).values({ titleId: title, source: 'auto', confidence });
    if (viewerIds.length) {
      await tx.insert(titleAudienceViewers).values(viewerIds.map((viewerId) => ({ titleId: title, viewerId })));
    }
  };
  const write = (...args: [number[], (number | null)?]) => db.transaction((tx) => label(tx, ...args));
  const remove = (viewerId: number) =>
    db.delete(titleAudienceViewers).where(eq(titleAudienceViewers.viewerId, viewerId));
  // Drizzle wraps PostgreSQL's error
  const rejected = (code: string) => ({ cause: { code } });
  const [unique, foreignKey, check] = ['23505', '23503', '23514'].map(rejected);

  it('holds one audience for a title, with each of its viewers once', async () => {
    await write([alexId, samId], 1);
    expect(await stored()).toHaveLength(2);
    await expect(write([])).rejects.toMatchObject(unique!);
    await expect(db.insert(titleAudienceViewers).values({ titleId: title, viewerId: alexId })).rejects.toMatchObject(
      unique!,
    );
  });

  it('rejects an unknown viewer, an unknown audience and a confidence outside 0 to 1', async () => {
    await expect(write([999])).rejects.toMatchObject(foreignKey!);
    await expect(db.insert(titleAudienceViewers).values({ titleId: title, viewerId: alexId })).rejects.toMatchObject(
      foreignKey!,
    );
    for (const confidence of [-0.1, 1.5]) await expect(write([alexId], confidence)).rejects.toMatchObject(check!);
    await write([alexId], 0);
  });

  it('rejects, at commit, an audience with no viewer', async () => {
    await expect(write([])).rejects.toMatchObject(check!);
    expect(await db.$count(titleAudiences)).toBe(0);
  });

  it('rejects moving an audience with no viewer to another title before commit', async () => {
    await db.insert(titles).values({ imdbId: 'tt9900002', name: 'Second Film', type: 'movie' });
    await expect(
      db.transaction(async (tx) => {
        await label(tx, []);
        await tx.update(titleAudiences).set({ titleId: 'tt9900002' });
      }),
    ).rejects.toMatchObject(check!);
  });

  it('accepts a set replaced within one transaction', async () => {
    await write([alexId]);
    await db.transaction(async (tx) => {
      await tx.delete(titleAudienceViewers);
      await tx.insert(titleAudienceViewers).values({ titleId: title, viewerId: samId });
    });
    expect(await stored()).toMatchObject([{ viewerId: samId }]);
  });

  it('lets a viewer go while another stays, and never the last', async () => {
    await write([alexId, samId]);
    await remove(alexId);
    await expect(remove(samId)).rejects.toMatchObject(check!);
    expect(await stored()).toMatchObject([{ viewerId: samId }]);
  });

  it('rejects moving the last viewer to another title', async () => {
    await db.insert(titles).values({ imdbId: 'tt9900002', name: 'Second Film', type: 'movie' });
    await write([alexId]);
    await db.transaction(async (tx) => {
      await tx.insert(titleAudiences).values({ titleId: 'tt9900002', source: 'auto' });
      await tx.insert(titleAudienceViewers).values({ titleId: 'tt9900002', viewerId: samId });
    });
    await expect(
      db.update(titleAudienceViewers).set({ titleId: 'tt9900002' }).where(eq(titleAudienceViewers.viewerId, alexId)),
    ).rejects.toMatchObject(check!);
  });

  it('never lets two transactions empty an audience between them', async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await db.delete(titleAudiences);
      await write([alexId, samId]);
      const results = await Promise.allSettled([remove(alexId), remove(samId)]);
      expect(results.filter(({ status }) => status === 'rejected')).toHaveLength(1);
      expect(await stored()).toHaveLength(1);
    }
  });

  it('removes its viewers with the audience, and keeps a viewer who has one', async () => {
    await write([alexId]);
    await expect(db.delete(viewers).where(eq(viewers.id, alexId))).rejects.toMatchObject(foreignKey!);
    await db.delete(titleAudiences);
    expect(await db.$count(titleAudienceViewers)).toBe(0);
  });
});
