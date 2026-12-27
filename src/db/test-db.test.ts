import { sql } from 'drizzle-orm';
import { describe, expect, inject, it } from 'vitest';
import { viewers } from './schema/index.js';
import { getDb } from './index.js';
import { testDatabaseUrl, useTestDb } from './test-db.js';

describe('testDatabaseUrl', () => {
  it('names another database on the same server', () => {
    expect(testDatabaseUrl('postgres://alex:pw@localhost:5433/stralgo?sslmode=disable')).toBe(
      'postgres://alex:pw@localhost:5433/stralgo_test?sslmode=disable',
    );
  });

  it('rejects a connection string that names no database', () => {
    expect(() => testDatabaseUrl('postgres://localhost')).toThrow('must name a database');
  });
});

describe('useTestDb', () => {
  const db = useTestDb();

  it('connects the code under test to the database of this worker', async () => {
    const name = `${new URL(inject('databaseUrl')!).pathname.slice(1)}_test_${process.env.VITEST_POOL_ID}`;
    const { rows } = await db.execute(sql`select current_database() as name`);
    expect(rows).toEqual([{ name }]);
    expect(getDb()).toBe(db);
    expect(new URL(process.env.DATABASE_URL!).pathname).toBe(`/${name}`);
  });

  // The two tests are in order: the second sees what the harness left of the first
  it('writes rows and counts', async () => {
    await db.insert(viewers).values([{ slug: 'alex', name: 'Alex', position: 0 }]);
    await db.delete(viewers);
    await db.insert(viewers).values([{ slug: 'sam', name: 'Sam', position: 1 }]);
    expect(await db.select({ slug: viewers.slug }).from(viewers)).toEqual([{ slug: 'sam' }]);
  });

  it('starts every test with empty tables and sequences at their start', async () => {
    expect(await db.select().from(viewers)).toEqual([]);
    const [alex] = await db.insert(viewers).values([{ slug: 'alex', name: 'Alex', position: 0 }]).returning();
    expect(alex!.id).toBe(1);
  });

  it('keeps the tests from the disk, and from what the machine has in its environment', async () => {
    const { rows } = await db.execute(sql`show synchronous_commit`);
    expect(rows).toEqual([{ synchronous_commit: 'off' }]);
    for (const name of ['ADDON_TOKEN', 'AUTH_SECRET', 'TMDB_API_KEY', 'ANTHROPIC_API_KEY', 'STREMIO_AUTH_KEY']) {
      expect(process.env[name]).toBeUndefined();
    }
    expect(process.env.CONFIG_PATH).toBe('/nonexistent/config.json');
  });
});
