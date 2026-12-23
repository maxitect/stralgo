import { drizzle } from 'drizzle-orm/node-postgres';
import { envSchema } from '../env.js';

export const createDb = (url: string) => drizzle(url);

let shared: ReturnType<typeof createDb> | undefined;

/** The process's one connection pool, opened on first use. */
export const getDb = () =>
  (shared ??= createDb(envSchema.pick({ DATABASE_URL: true }).parse(process.env).DATABASE_URL));

export async function closeDb(): Promise<void> {
  const db = shared;
  shared = undefined;
  await db?.$client.end();
}
