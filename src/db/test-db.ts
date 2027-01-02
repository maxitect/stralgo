import { eq, getTableName, is, sql } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { envSchema } from '../env.js';
import { closeDb, createDb, FIRST_HOUSEHOLD, type HouseholdDb, householdDb, instanceDb, type Queries } from './index.js';
import * as schema from './schema/index.js';
import { databaseName, isWorkerDatabase, testDatabaseUrl, withDatabase } from './test-databases.js';

export { testDatabaseUrl };

/** The worker's database, a copy of the migrated test database where it is missing. */
async function createIfMissing(databaseUrl: string, name: string): Promise<void> {
  const db = createDb(withDatabase(databaseUrl, 'postgres'));
  try {
    const { rowCount } = await db.execute(sql`select from pg_database where datname = ${name}`);
    const template = name.replace(/_\d+$/, '');
    if (!rowCount) await db.execute(sql`create database ${sql.identifier(name)} template ${sql.identifier(template)}`);
  } finally {
    await db.$client.end();
  }
}

/** Fails unless the server itself says this connection is to the test database. */
async function assertTestDatabase(db: Queries, name: string): Promise<void> {
  const { rows } = await db.execute(sql`select current_database() as name`);
  if (rows[0]?.name !== name) throw new Error(`Refusing to touch database "${rows[0]?.name}": expected "${name}"`);
}

/**
 * Call at the top of a database test file. Returns the first household's connection to the worker's own database, which
 * DATABASE_URL names since before the file was loaded (`test-setup.ts`). Every table is emptied before each test, and no
 * other household is left.
 */
export function useTestDb() {
  const { DATABASE_URL: databaseUrl } = envSchema.pick({ DATABASE_URL: true }).parse(process.env);
  const name = databaseName(databaseUrl);
  if (!isWorkerDatabase(name)) throw new Error(`Refusing to touch database "${name}": it is no test database`);
  const tables = Object.values(schema)
    .filter((value) => is(value, PgTable))
    .filter((table) => table !== schema.households)
    .map((table) => sql.identifier(getTableName(table)));

  beforeAll(async () => {
    await createIfMissing(databaseUrl, name);
    await assertTestDatabase(instanceDb(), name);
  });
  beforeEach(() =>
    instanceDb().transaction(async (tx) => {
      await assertTestDatabase(tx, name);
      await tx.execute(sql`truncate ${sql.join(tables, sql`, `)} restart identity cascade`);
      await tx.execute(sql`delete from households where id <> ${FIRST_HOUSEHOLD}`);
      // As the migration leaves it
      await tx.execute(sql`update households set name = 'First household', shares_results = true where name <> 'First household' or not shares_results`);
    }),
  );
  afterAll(() => closeDb());

  return householdDb(FIRST_HOUSEHOLD);
}

/** An audience of a source the app no longer writes, which the schema still allows. */
export const proposeAudience = (db: HouseholdDb, titleId: string, viewerIds: number[], source: 'guess' | 'auto', confidence: number | null = null) =>
  db.transaction(async (tx) => {
    await tx.delete(schema.titleAudiences).where(eq(schema.titleAudiences.titleId, titleId));
    await tx.insert(schema.titleAudiences).values({ titleId, source, confidence });
    await tx.insert(schema.titleAudienceViewers).values(viewerIds.map((viewerId) => ({ titleId, viewerId })));
  });
