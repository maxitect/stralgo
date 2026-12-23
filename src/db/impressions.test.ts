import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { impressions, titles } from './schema/index.js';
import { useTestDb } from './test-db.js';

const db = useTestDb();

const impression = { titleId: 'tt9900001', rowId: 'for-us-movie', position: 1, shownOn: '2026-06-15' };
const seed = async () => {
  await db.insert(titles).values({ imdbId: impression.titleId, name: 'First Film', type: 'movie' });
  await db.insert(impressions).values(impression);
};

describe('impressions', () => {
  it('holds a title once per row per day', async () => {
    await seed();
    await expect(db.insert(impressions).values({ ...impression, position: 2 })).rejects.toMatchObject({
      cause: { code: '23505' },
    });
    await db.insert(impressions).values([
      { ...impression, rowId: 'for-alex-movie' },
      { ...impression, shownOn: '2026-06-16' },
    ]);
  });

  it('rejects a position below 1', async () => {
    await seed();
    await expect(
      db.insert(impressions).values({ ...impression, shownOn: '2026-06-16', position: 0 }),
    ).rejects.toMatchObject({ cause: { code: '23514' } });
  });

  it.each([
    ['UPDATE', sql`update impressions set position = 2`],
    ['DELETE', sql`delete from impressions`],
  ])('is append-only: %s fails', async (_, statement) => {
    await seed();
    await expect(db.execute(statement)).rejects.toMatchObject({ cause: { code: '23001' } });
    expect(await db.select().from(impressions)).toMatchObject([impression]);
  });
});
