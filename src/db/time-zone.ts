import { sql } from 'drizzle-orm';
import { getDb } from './index.js';

/** Fails on a zone that PostgreSQL does not list, though Node knows it (SPEC §10.8). */
export async function assertTimeZone(timezone: string): Promise<void> {
  const { rowCount } = await getDb().execute(
    sql`select from pg_timezone_names where lower(name) = lower(${timezone}) limit 1`,
  );
  if (!rowCount) {
    throw new Error(`Invalid configuration: timezone "${timezone}" is not a time zone that PostgreSQL lists`);
  }
}
