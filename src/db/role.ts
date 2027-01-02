import { sql } from 'drizzle-orm';
import { errorMessage } from '../error-message.js';
import { APP_ROLE, type createDb, getDb, type Queries, SYSTEM_ROLE } from './index.js';

type Db = ReturnType<typeof createDb>;

const role = sql.identifier(APP_ROLE);
const system = sql.identifier(SYSTEM_ROLE);

/** The views that go past the policies on purpose, and that the app may read (SPEC §10.3). */
export const INSTANCE_VIEWS = ['instance_settings', 'instance_ai_choices', 'instance_job_times'];

/** Those that the system admin's pages read, and the app may not (SPEC §10.3). */
export const SYSTEM_VIEWS = [
  'system_households',
  'system_invitations',
  'system_household_costs',
  'system_household_jobs',
  'system_jobs',
  'system_requests',
  'system_clock',
  'system_results',
  'system_result_people',
  'system_result_figures',
  'system_result_points',
];

/**
 * Makes a role where the server has none, and lets this user take it on. Roles belong to the whole server, so another
 * database may be making it at the same moment.
 */
async function makeRole(db: Db, name: string): Promise<void> {
  await db.execute(sql`do ${sql.raw(`$$
    begin
      if not exists (select from pg_roles where rolname = '${name}') then
        create role ${name} nologin;
      end if;
    exception when duplicate_object or unique_violation then
      null;
    end $$`)}`);
  const { rows } = await db.execute<{ member: boolean }>(sql`select pg_has_role(current_user, ${name}, 'set') as member`);
  if (!rows[0]!.member) await db.execute(sql`grant ${sql.identifier(name)} to current_user`);
}

const byHand = async (db: Db, name: string) => {
  const { rows } = await db.execute<{ user: string }>(sql`select current_user as user`);
  return `As a database administrator, run 'CREATE ROLE ${name} NOLOGIN; GRANT ${name} TO "${rows[0]!.user}";', then migrate again.`;
};

/** The database's own words, without the query. */
const why = (error: unknown) => errorMessage(error instanceof Error && error.cause ? error.cause : error);

/** Makes the role that the policies hold for. */
export async function makeAppRole(db: Db): Promise<void> {
  try {
    await makeRole(db, APP_ROLE);
  } catch (error) {
    throw new Error(
      `This database user may not make the role "${APP_ROLE}", which keeps households apart (${why(error)}). ${await byHand(db, APP_ROLE)}`,
      { cause: error },
    );
  }
}

/**
 * Makes the role of the system admin's pages. An instance with no system admin works without it, so that a user who may
 * not make it is told what to run and the migration goes on.
 */
export async function makeSystemRole(db: Db): Promise<void> {
  await makeRole(db, SYSTEM_ROLE).catch(async (error: unknown) =>
    console.warn(
      `The role "${SYSTEM_ROLE}" could not be made (${why(error)}). Nothing needs it while this server has no system admin. To have one: ${await byHand(db, SYSTEM_ROLE)}`,
    ),
  );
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
    await tx.execute(sql`grant select, update (name, shares_results) on households to ${role}`);
    // What is the system admin's: the links that make the account or a household, and which learners are offered
    await tx.execute(sql`revoke all on system_admin_link, household_invitations from ${role}`);
    await tx.execute(sql`revoke insert, update, delete on strategy_offers from ${role}`);
    // A result is added or deleted, and never put right
    for (const name of ['strategy_results', 'strategy_result_people', 'strategy_result_figures', 'strategy_result_points']) {
      await tx.execute(sql`revoke update on ${sql.identifier(name)} from ${role}`);
    }
    // A view that has its owner's rights is closed unless it is on the list
    const { rows: views } = await tx.execute<{ name: string }>(sql`
      select relname as name from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'v' and not coalesce('security_invoker=true' = any(reloptions), false)`);
    for (const { name } of views) await tx.execute(sql`revoke all on ${sql.identifier(name)} from ${role}`);
    for (const name of INSTANCE_VIEWS) await tx.execute(sql`grant select on ${sql.identifier(name)} to ${role}`);
  });

/**
 * What the system admin's role may do: read its views, and write what is the instance's alone. Through the views of the
 * settings it writes the first household's rows, and no other column of them. Nothing where there is no such role.
 */
export const grantSystemRole = (db: Db): Promise<void> =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('stralgo.grants'))`);
    const { rows } = await tx.execute(sql`select from pg_roles where rolname = ${SYSTEM_ROLE} and pg_has_role(current_user, oid, 'set')`);
    if (!rows.length) return;
    await tx.execute(sql`revoke all on all tables in schema public from ${system}`);
    await tx.execute(sql`grant usage on schema public to ${system}`);
    for (const name of SYSTEM_VIEWS) await tx.execute(sql`grant select on ${sql.identifier(name)} to ${system}`);
    for (const name of INSTANCE_VIEWS) await tx.execute(sql`grant select, insert, update on ${sql.identifier(name)} to ${system}`);
    await tx.execute(sql`grant update (month_usd) on system_households to ${system}`);
    await tx.execute(sql`grant select, insert, update on strategy_offers to ${system}`);
    // Not the household: what it asks for is of none
    await tx.execute(sql`grant insert (job_name, argument) on job_requests to ${system}`);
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
