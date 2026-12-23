import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getTableName, is, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { PgTable } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { closeDb, getDb } from './index.js';
import * as schema from './schema/index.js';

/**
 * Call at the top of a database test file. Migrates the database of DATABASE_URL, empties every table
 * before each test (destroying whatever it held) and returns the connection the code under test uses.
 */
export function useTestDb(): ReturnType<typeof getDb> {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const db = getDb();
  const tables = Object.values(schema)
    .filter((value) => is(value, PgTable))
    .map((table) => sql.identifier(getTableName(table)));

  beforeAll(() => migrate(db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) }));
  beforeEach(async () => {
    await db.execute(sql`truncate ${sql.join(tables, sql`, `)} restart identity cascade`);
  });
  afterAll(closeDb);

  return db;
}
