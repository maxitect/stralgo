import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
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
  const configured = process.env.DATABASE_URL;
  const db = useTestDb();

  it('connects the code under test to the test database', async () => {
    const { rows } = await db.execute(sql`select current_database() as name`);
    expect(rows).toEqual([{ name: expect.stringMatching(/_test$/) }]);
    expect(getDb()).toBe(db);
    expect(process.env.DATABASE_URL).not.toBe(configured);
  });
});
