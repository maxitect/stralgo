// For tests alone: the names of the databases they may touch. The build leaves this file out
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

export const databaseName = (url: string) => decodeURIComponent(new URL(url).pathname.slice(1));

/** The same server and another database. */
export function withDatabase(url: string, name: string): string {
  const other = new URL(url);
  other.pathname = `/${encodeURIComponent(name)}`;
  return other.href;
}

// PostgreSQL cuts a longer name short, so that `<name>_test` could come out as `<name>` itself, which a run drops
const NAME_BYTES = 63;
// `_<worker>`, up to 999
const WORKER_BYTES = 4;

/** The connection string of the test database: the same server, with `_test` added to the name. */
export function testDatabaseUrl(databaseUrl: string): string {
  if (!databaseName(databaseUrl)) throw new Error('DATABASE_URL must name a database');
  const name = `${databaseName(databaseUrl)}_test`;
  if (Buffer.byteLength(name) + WORKER_BYTES > NAME_BYTES) {
    throw new Error(`DATABASE_URL names a database too long to test beside: at most ${NAME_BYTES - WORKER_BYTES - '_test'.length} bytes`);
  }
  return withDatabase(databaseUrl, name);
}

/** The database of one worker, which its test files share one after the other: `<name>_test_<worker>`. */
export function workerDatabaseUrl(databaseUrl: string, worker: string | undefined): string {
  if (!/^[1-9]\d{0,2}$/.test(worker ?? '')) throw new Error(`Not a worker's number: ${worker}`);
  const test = testDatabaseUrl(databaseUrl);
  return withDatabase(test, `${databaseName(test)}_${worker}`);
}

export const isWorkerDatabase = (name: string) => /_test_[1-9]\d*$/.test(name);

/** Whether `name` is a worker's database made from the test database `test`. */
export const isWorkerOf = (name: string, test: string) =>
  name.startsWith(`${test}_`) && /^[1-9]\d*$/.test(name.slice(test.length + 1));

/** DATABASE_URL, from the environment or else from `.env`. Nothing else of `.env` reaches the tests. */
export function configuredDatabaseUrl(): string | undefined {
  return process.env.DATABASE_URL ?? (existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')).DATABASE_URL : undefined);
}
