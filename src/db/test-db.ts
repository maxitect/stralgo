import { eq, getTableName, is, sql } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { envSchema } from '../env.js';
import { closeDb, createDb, getDb } from './index.js';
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
async function assertTestDatabase(db: Pick<ReturnType<typeof getDb>, 'execute'>, name: string): Promise<void> {
  const { rows } = await db.execute(sql`select current_database() as name`);
  if (rows[0]?.name !== name) throw new Error(`Refusing to touch database "${rows[0]?.name}": expected "${name}"`);
}

/**
 * Call at the top of a database test file. Returns the connection the code under test uses: to the worker's own
 * database, which DATABASE_URL names since before the file was loaded (`test-setup.ts`). Every table is empty, and
 * every sequence at its start, before each test.
 */
export function useTestDb(): ReturnType<typeof getDb> {
  const { DATABASE_URL: databaseUrl } = envSchema.pick({ DATABASE_URL: true }).parse(process.env);
  const name = databaseName(databaseUrl);
  if (!isWorkerDatabase(name)) throw new Error(`Refusing to touch database "${name}": it is no test database`);
  const db = getDb();
  const tables = Object.values(schema)
    .filter((value) => is(value, PgTable))
    .map((table) => getTableName(table));
  const identifiers = (names: string[]) => sql.join(names.map((table) => sql.identifier(table)), sql`, `);
  beforeAll(async () => {
    await createIfMissing(databaseUrl, name);
    await assertTestDatabase(db, name);
  });
  beforeEach(() =>
    db.transaction(async (tx) => {
      await assertTestDatabase(tx, name);
      // All are locked, in one order, so that a write the last test left running cannot deadlock with the emptying
      await tx.execute(sql`lock table ${identifiers(tables)} in access exclusive mode`);
      // Emptying a table costs far more than looking at it, and a test writes to few of them. A table that was
      // written to keeps its pages, so that its rows would not come back in the order they were put in
      const { rows } = await tx.execute<{ name: string }>(sql`
        select relname as name from pg_class
        where relnamespace = 'public'::regnamespace and relkind = 'r' and pg_relation_size(oid) > 0`);
      const written = tables.filter((table) => rows.some((row) => row.name === table));
      if (written.length) await tx.execute(sql`truncate ${identifiers(written)} restart identity cascade`);
      // A table left empty may still have counted
      await tx.execute(sql`
        select setval(s.seqrelid, s.seqstart, false) from pg_sequence s join pg_class c on c.oid = s.seqrelid
        where c.relnamespace = 'public'::regnamespace and pg_sequence_last_value(s.seqrelid) is not null`);
    }),
  );
  afterAll(() => closeDb());

  return db;
}

/** An audience of a source the app no longer writes, which the schema still allows. */
export const proposeAudience = (titleId: string, viewerIds: number[], source: 'guess' | 'auto', confidence: number | null = null) =>
  getDb().transaction(async (tx) => {
    await tx.delete(schema.titleAudiences).where(eq(schema.titleAudiences.titleId, titleId));
    await tx.insert(schema.titleAudiences).values({ titleId, source, confidence });
    await tx.insert(schema.titleAudienceViewers).values(viewerIds.map((viewerId) => ({ titleId, viewerId })));
  });
