import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { readAudiences, writeManualAudience } from './audiences.js';
import { titleAudiences, titleAudienceViewers, titles, viewers } from './schema/index.js';
import { proposeAudience, useTestDb } from './test-db.js';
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
const audience = async () => (await readAudiences(db, [title])).get(title);

let alexId: number;
let samId: number;

beforeEach(async () => {
  await ensureViewers(db, { viewers: [alex, sam] });
  [alexId, samId] = (await db.select().from(viewers).orderBy(viewers.position)).map(({ id }) => id) as [number, number];
  await db.insert(titles).values({ imdbId: title, name: 'First Film', type: 'movie' });
});

describe('writes', () => {
  it.each(['guess', 'auto', 'manual'] as const)('replaces a %s audience with a manual one', async (source) => {
    if (source === 'manual') await writeManualAudience(db, title, [alexId]);
    else await proposeAudience(db, title, [alexId], source, 0.5);
    await writeManualAudience(db, title, [alexId, samId, samId]);
    expect(await stored()).toEqual([
      { viewerId: alexId, source: 'manual', confidence: null },
      { viewerId: samId, source: 'manual', confidence: null },
    ]);
  });

  it('rejects an empty audience and changes nothing', async () => {
    await writeManualAudience(db, title, [alexId]);
    const before = await stored();
    await expect(writeManualAudience(db, title, [])).rejects.toThrow('at least one viewer');
    expect(await stored()).toEqual(before);
  });

  it('rejects an unknown or deactivated viewer and changes nothing', async () => {
    await ensureViewers(db, { viewers: [alex, kit] });
    await writeManualAudience(db, title, [alexId]);
    const before = await stored();
    for (const viewerIds of [[samId], [alexId, samId], [alexId, 999]]) {
      await expect(writeManualAudience(db, title, viewerIds)).rejects.toThrow('active viewers only');
    }
    expect(await stored()).toEqual(before);
  });
});

describe('a wider transaction', () => {
  it('takes a manual audience with it when it rolls back', async () => {
    await writeManualAudience(db, title, [alexId]);
    const before = await stored();
    await expect(
      db.transaction(async (tx) => {
        await writeManualAudience(tx, title, [samId]);
        throw new Error('later step failed');
      }),
    ).rejects.toThrow('later step failed');
    expect(await stored()).toEqual(before);
  });
});

describe('reads', () => {
  it('returns the set of viewers and their source', async () => {
    await writeManualAudience(db, title, [samId, alexId]);
    expect(await audience()).toEqual({ viewerIds: [alexId, samId], source: 'manual' });
  });

  it('has no entry for an unlabelled title', async () => {
    expect(await audience()).toBeUndefined();
  });

  it('leaves out a deactivated viewer', async () => {
    await ensureViewers(db, { viewers: [alex, sam, kit] });
    await writeManualAudience(db, title, [alexId, samId]);
    await ensureViewers(db, { viewers: [alex, kit] });
    expect(await audience()).toEqual({ viewerIds: [alexId], source: 'manual' });
  });

  it('has no entry while every viewer in the audience is deactivated', async () => {
    await writeManualAudience(db, title, [samId]);
    await ensureViewers(db, { viewers: [alex, kit] });
    expect(await audience()).toBeUndefined();
    await ensureViewers(db, { viewers: [alex, sam] });
    expect(await audience()).toEqual({ viewerIds: [samId], source: 'manual' });
  });

  it('gives a lone viewer every title, without reading or writing the table', async () => {
    await ensureViewers(db, { viewers: [alex] });
    await writeManualAudience(db, title, [alexId]);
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

  describe('nobody watched it', () => {
    const ofNobody = (tx: Transaction) => tx.insert(titleAudiences).values({ titleId: title, source: 'manual', nobody: true });
    const naming = () => db.insert(titleAudienceViewers).values({ titleId: title, viewerId: alexId });

    it('is stored alone, and never with a viewer', async () => {
      await db.transaction(ofNobody);
      expect(await audience()).toEqual({ viewerIds: [], source: 'manual' });
      await expect(naming()).rejects.toMatchObject(check!);
      expect(await db.$count(titleAudienceViewers)).toBe(0);
    });

    it('is refused with a viewer in the same transaction', async () => {
      await expect(
        db.transaction(async (tx) => {
          await ofNobody(tx);
          await tx.insert(titleAudienceViewers).values({ titleId: title, viewerId: alexId });
        }),
      ).rejects.toMatchObject(check!);
      expect(await db.$count(titleAudiences)).toBe(0);
    });

    it('is told apart from an audience that lost its viewers, either way round', async () => {
      await write([alexId]);
      await expect(db.update(titleAudiences).set({ source: 'manual', nobody: true })).rejects.toMatchObject(check!);
      await db.transaction(async (tx) => {
        await tx.update(titleAudiences).set({ source: 'manual', nobody: true });
        await tx.delete(titleAudienceViewers);
      });
      await expect(db.update(titleAudiences).set({ nobody: false })).rejects.toMatchObject(check!);
    });

    it('is a person’s answer alone', async () => {
      await expect(
        db.insert(titleAudiences).values({ titleId: title, source: 'guess', nobody: true }),
      ).rejects.toMatchObject(check!);
    });

    it('takes the place of an audience and gives way to one', async () => {
      await writeManualAudience(db, title, [alexId]);
      await writeManualAudience(db, title, 'nobody');
      expect(await stored()).toEqual([]);
      expect(await audience()).toEqual({ viewerIds: [], source: 'manual' });
      await writeManualAudience(db, title, [samId]);
      expect(await audience()).toEqual({ viewerIds: [samId], source: 'manual' });
    });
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
