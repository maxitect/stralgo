import { drizzle } from 'drizzle-orm/node-postgres';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';

export function createDb(url: string) {
  const db = drizzle(url);
  // Without a listener, losing an idle connection ends the process
  db.$client.on('error', (error) => console.error(`Database connection lost: ${errorMessage(error)}`));
  // The same for a connection lost while a transaction holds it between two queries: the next query reports it
  db.$client.on('connect', (client) => client.on('error', () => {}));
  return db;
}

let shared: ReturnType<typeof createDb> | undefined;

/** The process's one connection pool, opened on first use. */
export const getDb = () =>
  (shared ??= createDb(envSchema.pick({ DATABASE_URL: true }).parse(process.env).DATABASE_URL));

export async function closeDb(): Promise<void> {
  const db = shared;
  shared = undefined;
  await db?.$client.end();
}
