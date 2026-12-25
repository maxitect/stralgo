import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eq, getTableName, is, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { PgTable } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { envSchema } from '../env.js';
import { closeDb, createDb, getDb } from './index.js';
import * as schema from './schema/index.js';

const databaseName = (url: string) => decodeURIComponent(new URL(url).pathname.slice(1));

/** The connection string of the test database: the same server, with `_test` added to the name. */
export function testDatabaseUrl(databaseUrl: string): string {
  if (!databaseName(databaseUrl)) throw new Error('DATABASE_URL must name a database');
  const url = new URL(databaseUrl);
  url.pathname += '_test';
  return url.href;
}

async function createIfMissing(databaseUrl: string, name: string): Promise<void> {
  const db = createDb(databaseUrl);
  try {
    const { rowCount } = await db.execute(sql`select from pg_database where datname = ${name}`);
    if (!rowCount) await db.execute(sql`create database ${sql.identifier(name)}`);
  } finally {
    await db.$client.end();
  }
}

/** Fails unless the server itself says this connection is to the test database. */
async function assertTestDatabase(db: Pick<ReturnType<typeof getDb>, 'execute'>, name: string): Promise<void> {
  const { rows } = await db.execute(sql`select current_database() as name`);
  if (rows[0]?.name !== name) throw new Error(`Refusing to touch database "${rows[0]?.name}": expected "${name}"`);
}

/**
 * Call at the top of a database test file. Points DATABASE_URL at the test database, creates and migrates it,
 * empties every table before each test and returns the connection the code under test uses. The database that
 * DATABASE_URL named is never written to.
 */
export function useTestDb(): ReturnType<typeof getDb> {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const { DATABASE_URL: databaseUrl } = envSchema.pick({ DATABASE_URL: true }).parse(process.env);
  const testUrl = testDatabaseUrl(databaseUrl);
  const name = databaseName(testUrl);
  process.env.DATABASE_URL = testUrl;
  const db = getDb();
  const tables = Object.values(schema)
    .filter((value) => is(value, PgTable))
    .map((table) => sql.identifier(getTableName(table)));

  beforeAll(async () => {
    await createIfMissing(databaseUrl, name);
    await assertTestDatabase(db, name);
    await migrate(db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
  });
  beforeEach(() =>
    db.transaction(async (tx) => {
      await assertTestDatabase(tx, name);
      await tx.execute(sql`truncate ${sql.join(tables, sql`, `)} restart identity cascade`);
    }),
  );
  afterAll(async () => {
    await closeDb();
    process.env.DATABASE_URL = databaseUrl;
  });

  return db;
}

/** An audience of a source the app no longer writes, which the schema still allows. */
export const proposeAudience = (titleId: string, viewerIds: number[], source: 'guess' | 'auto', confidence: number | null = null) =>
  getDb().transaction(async (tx) => {
    await tx.delete(schema.titleAudiences).where(eq(schema.titleAudiences.titleId, titleId));
    await tx.insert(schema.titleAudiences).values({ titleId, source, confidence });
    await tx.insert(schema.titleAudienceViewers).values(viewerIds.map((viewerId) => ({ titleId, viewerId })));
  });
