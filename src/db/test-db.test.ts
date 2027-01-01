import { sql } from 'drizzle-orm';
import { describe, expect, inject, it, vi } from 'vitest';
import { FIRST_HOUSEHOLD, householdDb } from './index.js';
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
    expect(householdDb(FIRST_HOUSEHOLD)).toBe(db);
    expect(new URL(process.env.DATABASE_URL!).pathname).toBe(`/${name}`);
  });

  // Refused before anything is opened or a hook is set
  it.each(['stralgo', 'stralgo_test', 'stralgo_t119'])('refuses to work on %s', (name) => {
    vi.stubEnv('DATABASE_URL', `postgres://localhost/${name}`);
    expect(() => useTestDb()).toThrow(`Refusing to touch database "${name}"`);
    vi.unstubAllEnvs();
  });

  it('keeps the tests from what the machine has in its environment', () => {
    for (const name of ['ADDON_TOKEN', 'AUTH_SECRET', 'TMDB_API_KEY', 'ANTHROPIC_API_KEY', 'STREMIO_AUTH_KEY']) {
      expect(process.env[name]).toBeUndefined();
    }
    expect(process.env.CONFIG_PATH).toBe('/nonexistent/config.json');
  });
});
