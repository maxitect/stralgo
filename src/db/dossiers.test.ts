import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { params } from '../engine/params.js';
import { addDossierVersion, readDossiers } from './dossiers.js';
import { dossierRefreshes, tasteDossiers, viewers } from './schema/index.js';
import { useTestDb } from './test-db.js';
import { ensureViewers } from './viewers.js';

const db = useTestDb();

let alex: number;

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(db, { viewers: [{ slug: 'alex', name: 'Alex' }] });
  alex = (await db.select().from(viewers))[0]!.id;
});

const row = (viewerId: number | null, version = 1) => ({
  viewerId,
  version,
  body: 'Synthetic',
  note: '',
  source: 'draft' as const,
});
const code = (expected: string) => ({ cause: { code: expected } });

describe('taste_dossiers', () => {
  it.each([
    ['a viewer', () => alex],
    ['the household', () => null],
  ])('holds one row per version of %s', async (_, subject) => {
    await db.insert(tasteDossiers).values([row(subject()), row(subject(), 2)]);
    await expect(db.insert(tasteDossiers).values(row(subject()))).rejects.toMatchObject(code('23505'));
  });

  it.each([
    ['a version below 1', { version: 0 }],
    ['an empty body', { body: '' }],
  ])('rejects %s', async (_, change) => {
    await expect(db.insert(tasteDossiers).values({ ...row(alex), ...change })).rejects.toMatchObject(code('23514'));
  });

  it('rejects UPDATE and DELETE', async () => {
    await db.insert(tasteDossiers).values(row(alex));
    const one = eq(tasteDossiers.viewerId, alex);

    await expect(db.execute(sql`update taste_dossiers set body = 'Changed'`)).rejects.toMatchObject(code('23001'));
    await expect(db.execute(sql`delete from taste_dossiers`)).rejects.toMatchObject(code('23001'));
    expect(await db.select().from(tasteDossiers).where(one)).toMatchObject([{ body: 'Synthetic' }]);
  });
});

describe('dossier_refreshes', () => {
  it('holds an attempt while it runs and once it has failed', async () => {
    const finishedAt = new Date();
    await db.insert(dossierRefreshes).values([{ viewerId: alex }, { viewerId: null, finishedAt, error: 'Refused', inputTokens: 5 }]);
    expect(await db.select().from(dossierRefreshes)).toHaveLength(2);
  });

  it.each([
    ['an error of an attempt that has not finished', { error: 'Refused' }],
    ['a negative input count', { inputTokens: -1 }],
    ['a negative output count', { outputTokens: -1 }],
  ])('rejects %s', async (_, change) => {
    await expect(db.insert(dossierRefreshes).values({ viewerId: alex, ...change })).rejects.toMatchObject(code('23514'));
  });
});

describe('addDossierVersion', () => {
  it.each([
    ['a viewer', () => alex],
    ['the household', () => null],
  ])('numbers writes to %s that arrive at once', async (_, subject) => {
    const edit = { viewerId: subject(), note: '', source: 'manual' as const };
    const versions = await Promise.all(
      Array.from({ length: 8 }, (_, n) => addDossierVersion(db, { ...edit, body: `Edit ${n}` })),
    );

    expect(versions.toSorted()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(await readDossiers(db)).toHaveLength(8);
  });

  it('refuses an empty body and one over the cap', async () => {
    const edit = { viewerId: alex, note: '', source: 'manual' as const };

    await expect(addDossierVersion(db, { ...edit, body: '' })).rejects.toThrow('characters');
    await expect(addDossierVersion(db, { ...edit, body: 'x'.repeat(params.dossier_max_chars + 1) })).rejects.toThrow(
      'characters',
    );
    expect(await addDossierVersion(db, { ...edit, body: 'x'.repeat(params.dossier_max_chars) })).toBe(1);
  });
});
