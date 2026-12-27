// Vitest's global setup: makes the test database that the workers copy, and drops the copies afterwards
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { createDb } from './index.js';
import { configuredDatabaseUrl, databaseName, isWorkerOf, testDatabaseUrl, withDatabase } from './test-databases.js';

declare module 'vitest' {
  interface ProvidedContext {
    databaseUrl: string | undefined;
  }
}

const quoted = (name: string) => pg.escapeIdentifier(name);

async function dropWorkers(server: pg.Client, test: string): Promise<void> {
  const { rows } = await server.query<{ datname: string }>('select datname from pg_database');
  for (const { datname } of rows) {
    if (isWorkerOf(datname, test)) await server.query(`drop database ${quoted(datname)} with (force)`);
  }
}

export default async function setup(project: TestProject) {
  const databaseUrl = configuredDatabaseUrl();
  project.provide('databaseUrl', databaseUrl);
  if (!databaseUrl) return;

  const testUrl = testDatabaseUrl(databaseUrl);
  const test = databaseName(testUrl);
  // The database that DATABASE_URL names is never connected to
  const server = new pg.Client({ connectionString: withDatabase(databaseUrl, 'postgres') });
  try {
    await server.connect();
  } catch (error) {
    // Tests that need no database still run; the others say what is wrong
    console.warn(`No database server for the tests: ${error instanceof Error ? error.message : error}`);
    return;
  }

  // Two runs on one test database would empty each other's tables: the second waits
  const { rows } = await server.query('select pg_try_advisory_lock(hashtext($1)) as free', [test]);
  if (!rows[0]?.free) {
    console.warn(`Waiting for another test run on ${test}`);
    await server.query('select pg_advisory_lock(hashtext($1))', [test]);
  }
  await dropWorkers(server, test);
  await server.query(`drop database if exists ${quoted(test)}`);
  await server.query(`create database ${quoted(test)}`);
  const db = createDb(testUrl);
  try {
    await migrate(db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
  } finally {
    await db.$client.end();
  }

  return async () => {
    await dropWorkers(server, test);
    await server.end();
  };
}
