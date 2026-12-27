import { sql } from 'drizzle-orm';
import { timezone as zone } from '../settings-fields.js';
import { getDb } from './index.js';

/** Whether PostgreSQL lists the zone: Node knows some that it does not. */
export async function isListedTimeZone(timezone: string, db: Pick<ReturnType<typeof getDb>, 'execute'> = getDb()): Promise<boolean> {
  const { rowCount } = await db.execute(
    sql`select from pg_timezone_names where lower(name) = lower(${timezone}) limit 1`,
  );
  return !!rowCount;
}

/** The zones that can be chosen: those that both PostgreSQL and Node know. */
export async function timeZones(): Promise<string[]> {
  const { rows } = await getDb().execute<{ name: string }>(sql`select name from pg_timezone_names order by name`);
  return rows.map(({ name }) => name).filter((name) => zone.safeParse(name).success);
}

/** Fails on a zone that PostgreSQL does not list (SPEC §10.8). */
export async function assertTimeZone(timezone: string): Promise<void> {
  if (!(await isListedTimeZone(timezone))) {
    throw new Error(`Invalid configuration: timezone "${timezone}" is not a time zone that PostgreSQL lists`);
  }
}
