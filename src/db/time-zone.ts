import { sql } from 'drizzle-orm';
import { getDb } from './index.js';

/** Whether PostgreSQL lists the zone: Node knows some that it does not. */
export async function isListedTimeZone(timezone: string): Promise<boolean> {
  const { rowCount } = await getDb().execute(
    sql`select from pg_timezone_names where lower(name) = lower(${timezone}) limit 1`,
  );
  return !!rowCount;
}

/** Fails on a zone that PostgreSQL does not list (SPEC §10.8). */
export async function assertTimeZone(timezone: string): Promise<void> {
  if (!(await isListedTimeZone(timezone))) {
    throw new Error(`Invalid configuration: timezone "${timezone}" is not a time zone that PostgreSQL lists`);
  }
}
