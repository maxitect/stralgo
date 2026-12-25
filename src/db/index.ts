import { drizzle } from 'drizzle-orm/node-postgres';
import type { PoolConfig } from 'pg';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';

export function createDb(url: string, options: PoolConfig = {}) {
  const db = drizzle({ connection: { ...options, connectionString: url } });
  // Without a listener, losing an idle connection ends the process
  db.$client.on('error', (error) => console.error(`Database connection lost: ${errorMessage(error)}`));
  // The same for a connection lost while a transaction holds it between two queries: the next query reports it
  db.$client.on('connect', (client) => client.on('error', () => {}));
  return db;
}

const databaseUrl = () => envSchema.pick({ DATABASE_URL: true }).parse(process.env).DATABASE_URL;

let shared: ReturnType<typeof createDb> | undefined;
let requestWrites: ReturnType<typeof createDb> | undefined;
let signIns: ReturnType<typeof createDb> | undefined;

/** The process's connection pool, opened on first use. */
export const getDb = () => (shared ??= createDb(databaseUrl()));

/**
 * One connection for the writes of a request path, so that blocked writes cannot take the connections that reads
 * need. A write gives up rather than wait long for the connection or for a lock.
 */
export const getWriteDb = () =>
  (requestWrites ??= createDb(databaseUrl(), { max: 1, connectionTimeoutMillis: 5_000, statement_timeout: 5_000 }));

/** A small pool for accounts and sessions, so that sign-in traffic cannot take the connections catalog reads need. */
export const getAuthDb = () =>
  (signIns ??= createDb(databaseUrl(), { max: 3, connectionTimeoutMillis: 5_000, statement_timeout: 5_000 }));

export async function closeDb(): Promise<void> {
  const open = [shared, requestWrites, signIns];
  shared = requestWrites = signIns = undefined;
  await Promise.all(open.map((db) => db?.$client.end()));
}
