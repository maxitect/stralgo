import { sql } from 'drizzle-orm';
import { errorMessage } from '../error-message.js';
import { APP_ROLE, type createDb, getDb, type Queries } from './index.js';

type Db = ReturnType<typeof createDb>;

const role = sql.identifier(APP_ROLE);

/** The views that go past the policies on purpose, and that the app may read (SPEC §10.3). */
export const INSTANCE_VIEWS = ['instance_settings', 'instance_ai_choices', 'instance_job_times'];

/**
 * Makes the role that the policies hold for, where the server has none, and lets this user take it on. Roles belong to
 * the whole server, so another database may be making it at the same moment.
 */
export async function makeAppRole(db: Db): Promise<void> {
  const { rows } = await db.execute<{ name: string }>(sql`select current_user as name`);
  try {
    await db.execute(sql`do ${sql.raw(`$$
      begin
        if not exists (select from pg_roles where rolname = '${APP_ROLE}') then
          create role ${APP_ROLE} nologin;
        end if;
      exception when duplicate_object or unique_violation then
        null;
      end $$`)}`);
    const { rows: found } = await db.execute<{ member: boolean }>(sql`select pg_has_role(current_user, ${APP_ROLE}, 'set') as member`);
    if (!found[0]!.member) await db.execute(sql`grant ${role} to current_user`);
  } catch (error) {
    // The database's own words, without the query
    const why = errorMessage(error instanceof Error && error.cause ? error.cause : error);
    throw new Error(
      `This database user may not make the role "${APP_ROLE}", which keeps households apart (${why}). ` +
        `As a database administrator, run 'CREATE ROLE ${APP_ROLE} NOLOGIN; GRANT ${APP_ROLE} TO "${rows[0]!.name}";', then migrate again.`,
      { cause: error },
    );
  }
}

/**
 * What the role may do, granted anew at each start, since a dump holds no grants. Never `TRUNCATE`, which goes past the
 * policies and the triggers of the append-only tables.
 */
export const grantAppRole = (db: Db): Promise<void> =>
  db.transaction(async (tx) => {
    // Two processes that start at once would change the same rows of the catalogue
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('stralgo.grants'))`);
    const { rows } = await tx.execute<{ name: string }>(sql`select current_database() as name`);
    await tx.execute(sql`revoke all on all tables in schema public from ${role}`);
    await tx.execute(sql`grant usage on schema public to ${role}`);
    await tx.execute(sql`grant select, insert, update, delete on all tables in schema public to ${role}`);
    await tx.execute(sql`grant usage on all sequences in schema public to ${role}`);
    // The jobs that load a dataset do so through a temporary table
    await tx.execute(sql`grant temporary on database ${sql.identifier(rows[0]!.name)} to ${role}`);
    await tx.execute(sql`revoke all on households from ${role}`);
    await tx.execute(sql`grant select, update (name) on households to ${role}`);
    // A view that has its owner's rights is closed unless it is on the list
    const { rows: views } = await tx.execute<{ name: string }>(sql`
      select relname as name from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'v' and not coalesce('security_invoker=true' = any(reloptions), false)`);
    for (const { name } of views) await tx.execute(sql`revoke all on ${sql.identifier(name)} from ${role}`);
    for (const name of INSTANCE_VIEWS) await tx.execute(sql`grant select on ${sql.identifier(name)} to ${role}`);
  });

/** Stops a process that stays up where the policies would not hold for it (SPEC §10.3). */
export async function assertHouseholdsApart(db: Queries = getDb()): Promise<void> {
  const { rows } = await db.execute<{ user: string; name: string }>(sql`
    select current_user as user, c.relname as name from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not row_security_active(c.oid)
      and (c.relname in ('households', 'sessions', 'credentials', 'job_run_counts')
        or exists (select from pg_attribute a where a.attrelid = c.oid and a.attname = 'household_id'))
    order by c.relname`);
  if (!rows.length) return;
  throw new Error(
    `Households are not kept apart: the policies do not hold for the role "${rows[0]!.user}" on ${rows.length} tables (${rows[0]!.name}, ...). ` +
      `It must be no superuser, own no table and have no BYPASSRLS, and row-level security must be enabled on each table.`,
  );
}
