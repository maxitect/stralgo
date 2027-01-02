// SPEC §10.3: what keeps households apart in the database itself
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  first,
  householdTables,
  second,
  SECOND_HOUSEHOLD,
  seedEverything,
  seedShared,
  SHARED_TITLES,
} from './test-households.js';
import { FIRST_HOUSEHOLD, getDb, instanceDb, type Queries } from './index.js';
import { INSTANCE_VIEWS, SYSTEM_VIEWS } from './role.js';
import * as schema from './schema/index.js';
import { useTestDb } from './test-db.js';

const db = useTestDb();

/** The tables that the audit gives to nobody: `docs/research/households.md` §2 is the one list of owners. */
function auditedAs(owner: 'Shared' | 'The instance’s') {
  const audit = /<!-- audit:tables -->([\s\S]*?)<!-- \/audit:tables -->/.exec(readFileSync('docs/research/households.md', 'utf8'))![1]!;
  const rows = audit.split('\n').filter((line) => line.startsWith(`| **${owner.replace('’', "'")}**`));
  return rows.flatMap((line) => [...line.matchAll(/`(\w+)`/g)].map(([, name]) => name!));
}
const SHARED = auditedAs('Shared');
const INSTANCE = auditedAs('The instance’s');

const OWN = `(household_id = (current_setting('stralgo.household'::text))::integer)`;
const OWN_OR_NONE = `((household_id IS NULL) OR (household_id = (NULLIF(current_setting('stralgo.household'::text, true), ''::text))::integer))`;
/** The policies that are not the one all the others have, each with its reason in SPEC §10.3. */
const POLICIES: Record<string, string | RegExp> = {
  // The instance's, and each household adds and deletes its own (SPEC §9.8)
  strategy_results: OWN,
  strategy_result_people: OWN,
  strategy_result_figures: OWN,
  strategy_result_points: OWN,
  households: `(id = (current_setting('stralgo.household'::text))::integer)`,
  sessions: /FROM users\s+WHERE \(users\.id = sessions\.user_id\)/,
  credentials: /FROM users\s+WHERE \(users\.id = credentials\.user_id\)/,
  job_runs: OWN_OR_NONE,
  job_requests: OWN_OR_NONE,
  job_run_counts: /FROM job_runs\s+WHERE \(job_runs\.id = job_run_counts\.job_run_id\)/,
};
/** The references that no composite key can hold: the sign-in library's table has no household, so a trigger looks. */
const BY_TRIGGER = ['push_subscriptions.session_id'];

/** What a unique key names when it holds within a household already, and the keys that hold across the instance. */
const OF_ONE = ['id', 'viewer_id', 'user_id', 'session_id', 'run_id', 'trace_id', 'test_id', 'lookup_id', 'source_id', 'item_id', 'version_run_id', 'result_id'];
const ACROSS = ['users_email_unique', 'users_username_unique', 'invites_code_hash_unique', 'push_subscriptions_endpoint_unique', 'users_one_system_admin'];

/** All that the system admin's role may do (SPEC §10.3). */
const SYSTEM_RIGHTS: Record<string, string[]> = {
  ...Object.fromEntries(SYSTEM_VIEWS.map((name) => [name, ['SELECT']])),
  ...Object.fromEntries(INSTANCE_VIEWS.map((name) => [name, ['SELECT', 'INSERT', 'UPDATE']])),
  system_households: ['SELECT', 'UPDATE'],
  strategy_offers: ['SELECT', 'INSERT', 'UPDATE'],
  job_requests: ['INSERT'],
};

type Table = { name: string; has: boolean; optional: boolean; guarded: boolean; policies: string[] | null; owned: boolean };

/** Every way in which the schema would let one household reach another's rows. */
async function gaps(on: Queries): Promise<string[]> {
  const { rows: tables } = await on.execute<Table>(sql`
    select c.relname as name, h.attname is not null as has, not coalesce(h.attnotnull, false) as optional, c.relrowsecurity as guarded,
      pg_get_userbyid(c.relowner) = 'stralgo_app' as owned,
      (select array_agg(pg_get_expr(p.polqual, p.polrelid) || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') || p.polcmd::text || p.polroles::text)
        from pg_policy p where p.polrelid = c.oid) as policies
    from pg_class c left join pg_attribute h on h.attrelid = c.oid and h.attname = 'household_id'
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')`);
  const found: string[] = [];
  const none = new Set([...SHARED, ...INSTANCE].filter((name) => !(name in POLICIES)));
  for (const { name, has, optional, guarded, policies, owned } of tables) {
    if (owned) found.push(`${name}: the app owns it, and so goes past its policy`);
    if (none.has(name)) {
      if (has) found.push(`${name}: is nobody's, and has a household`);
      continue;
    }
    const wanted = POLICIES[name] ?? OWN;
    if (!has && !['households', 'sessions', 'credentials', 'job_run_counts'].includes(name)) {
      found.push(`${name}: has no owner`);
      continue;
    }
    // The system admin's account alone has none, by the check below, and no connection of a household sees it
    if (has && optional && wanted !== OWN_OR_NONE && name !== 'users') found.push(`${name}: a row may have no household`);
    // One policy, for every command and every role
    const [policy, ...others] = policies ?? [];
    const fits = typeof wanted === 'string' ? policy === `${wanted}*{0}` : !!policy && wanted.test(policy) && policy.endsWith('*{0}');
    if (!guarded || !fits || others.length) found.push(`${name}: is without its policy`);
  }

  const { rows: references } = await on.execute<{ child: string; parent: string; columns: string[]; nulls: boolean; whole: boolean }>(sql`
    select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent,
      (select array_agg(a.attname::text order by k.n) from unnest(c.conkey) with ordinality k(num, n)
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.num) as columns,
      c.confdeltype = 'n' and coalesce(array_length(c.confdelsetcols, 1), 0) <> 1 as nulls,
      exists (select from unnest(c.conkey, c.confkey) as k(mine, theirs)
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.mine and a.attname = 'household_id'
        join pg_attribute b on b.attrelid = c.confrelid and b.attnum = k.theirs and b.attname = 'household_id') as whole
    from pg_constraint c where c.contype = 'f' and c.connamespace = 'public'::regnamespace`);
  const ofHousehold = new Set(tables.filter(({ has }) => has).map(({ name }) => name));
  for (const name of ['sessions', 'credentials', 'job_run_counts']) ofHousehold.add(name);
  for (const { child, parent, columns, nulls, whole } of references) {
    const name = `${child}.${columns.filter((column) => column !== 'household_id').join(',')}`;
    if (!ofHousehold.has(parent)) continue;
    if (!ofHousehold.has(child)) found.push(`${name}: a shared table points into a household`);
    // These two have no household of their own, and follow the one they point to
    else if (!whole && !['sessions.user_id', 'credentials.user_id', 'job_run_counts.job_run_id', ...BY_TRIGGER].includes(name)) {
      found.push(`${name}: leaves out the household`);
    }
    if (nulls) found.push(`${name}: a removal would empty the household too`);
  }

  const { rows: keys } = await on.execute<{ child: string; name: string; columns: string[] }>(sql`
    select i.indrelid::regclass::text as child, i.indexrelid::regclass::text as name,
      (select array_agg(a.attname::text) from pg_attribute a where a.attrelid = i.indrelid and a.attnum = any(i.indkey)) as columns
    from pg_index i join pg_class c on c.oid = i.indrelid where i.indisunique and c.relnamespace = 'public'::regnamespace`);
  for (const { child, name, columns } of keys) {
    if (!ofHousehold.has(child) || ['sessions', 'credentials', 'job_run_counts'].includes(child) || ACROSS.includes(name)) continue;
    if (!columns?.some((column) => column === 'household_id' || OF_ONE.includes(column))) found.push(`${name}: one household's row would refuse another's`);
  }

  const { rows: views } = await on.execute<{ name: string; invoker: boolean }>(sql`
    select relname as name, coalesce('security_invoker=true' = any(reloptions), false) as invoker
    from pg_class where relnamespace = 'public'::regnamespace and relkind in ('v', 'm')`);
  for (const { name, invoker } of views) {
    if (!invoker && ![...INSTANCE_VIEWS, ...SYSTEM_VIEWS].includes(name)) found.push(`${name}: goes past the policies`);
  }

  const { rows: rights } = await on.execute<{ name: string; right: string }>(sql`
    select c.relname as name, r.name as right from pg_class c, unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as r(name)
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v') and has_table_privilege('stralgo_app', c.oid, r.name)`);
  for (const { name, right } of rights) {
    if (right === 'TRUNCATE') found.push(`${name}: the app may empty it past the policies`);
    if (['households', 'strategy_offers', 'system_admin_link', 'household_invitations', ...INSTANCE_VIEWS, ...SYSTEM_VIEWS].includes(name)) found.push(`${name}: the app may ${right}`);
  }
  // Of the system admin's role any right on any column counts, and of the app's on what is not for it to see
  const { rows: seen } = await on.execute<{ role: string; name: string; rights: string[] }>(sql`
    select r.role, c.relname as name, array_agg(distinct p.name order by p.name) as rights
    from pg_class c, unnest(array['stralgo_system', 'stralgo_app']) as r(role), unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as p(name)
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
      and (has_any_column_privilege(r.role, c.oid, p.name) or has_table_privilege(r.role, c.oid, case p.name when 'REFERENCES' then 'DELETE, TRUNCATE, TRIGGER' else p.name end))
    group by 1, 2`);
  for (const { role, name, rights: held } of seen) {
    const allowed = role === 'stralgo_system' ? (SYSTEM_RIGHTS[name] ?? []) : ['system_admin_link', 'household_invitations', ...SYSTEM_VIEWS].includes(name) ? [] : held;
    for (const right of held) if (!allowed.includes(right)) found.push(`${name}: ${role} may ${right === 'REFERENCES' ? 'do more' : right}`);
  }
  return found.sort();
}

describe('the schema', () => {
  it('leaves no way from one household to another', async () => {
    expect(await gaps(instanceDb())).toEqual([]);
  });

  it.each([
    ['a table with no owner', sql`create table new_things (id int primary key)`, 'new_things: has no owner'],
    [
      'a table without its policy',
      sql`create table new_things (id int primary key, household_id int not null references households (id))`,
      'new_things: is without its policy',
    ],
    ['a policy that is switched off', sql`alter table title_opinions disable row level security`, 'title_opinions: is without its policy'],
    ['a second, wider policy', sql`create policy wider on title_opinions using (true)`, 'title_opinions: is without its policy'],
    [
      'a reference that leaves out the household',
      sql`alter table viewers add column friend_id int references viewers (id)`,
      'viewers.friend_id: leaves out the household',
    ],
    [
      'a shared table that points into a household',
      sql`alter table titles add column found_by int references viewers (id)`,
      'titles.found_by: a shared table points into a household',
    ],
    [
      'a removal that empties the household',
      sql`alter table picked_titles drop constraint picked_titles_added_by_household_fk, add constraint again
        foreign key (household_id, added_by) references users (household_id, id) on delete set null`,
      'picked_titles.added_by: a removal would empty the household too',
    ],
    [
      'a unique key that leaves out the household',
      sql`create unique index dismissals_once on dismissals (title_id)`,
      'dismissals_once: one household\'s row would refuse another\'s',
    ],
    ['a view that goes past the policies', sql`create view new_view as select * from title_opinions`, 'new_view: goes past the policies'],
    ['the right to truncate', sql`grant truncate on impressions to stralgo_app`, 'impressions: the app may empty it past the policies'],
    ['a table that the system admin may read', sql`grant select on title_opinions to stralgo_system`, 'title_opinions: stralgo_system may SELECT'],
    ['one column of it', sql`grant select (error) on job_runs to stralgo_system`, 'job_runs: stralgo_system may SELECT'],
    ['a view of the system admin that the app may read', sql`grant select on system_households to stralgo_app`, 'system_households: stralgo_app may SELECT'],
    ['the link that the app may read', sql`grant select on system_admin_link to stralgo_app`, 'system_admin_link: stralgo_app may SELECT'],
    ['the invitations that the app may read', sql`grant select on household_invitations to stralgo_app`, 'household_invitations: stralgo_app may SELECT'],
    ['a write to the instance’s settings', sql`grant update on instance_settings to stralgo_app`, 'instance_settings: the app may UPDATE'],
  ])('is caught with %s', async (_, change, gap) => {
    const undone = new Error('undone');
    await instanceDb()
      .transaction(async (tx) => {
        await tx.execute(change);
        expect(await gaps(tx)).toEqual([gap]);
        throw undone;
      })
      .catch((error: unknown) => {
        if (error !== undone) throw error;
      });
  });

  it('has each table and view in the audit once', async () => {
    const audit = readFileSync('docs/research/households.md', 'utf8').split('<!-- audit:tables -->')[1]!.split('<!-- /audit:tables -->')[0]!;
    const named = audit
      .split('\n')
      .filter((line) => line.startsWith('| **'))
      .flatMap((line) => [...line.matchAll(/`(\w+)`/g)].map(([, name]) => name!));
    const { rows } = await instanceDb().execute<{ name: string }>(sql`
      select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v')`);
    expect(named.toSorted()).toEqual(rows.map(({ name }) => name).toSorted());
  });
});

describe('with a row of two households in every table', () => {
  let one: Awaited<ReturnType<typeof seedEverything>>;
  let two: Awaited<ReturnType<typeof seedEverything>>;
  beforeEach(async () => {
    await seedShared();
    one = await seedEverything(first(), 'alpha', 2);
    two = await seedEverything(second(), 'omega', 1);
  });

  it('has a row of each in every table, but for the TVs', async () => {
    for (const name of await householdTables()) {
      const { rows } = await instanceDb().execute<{ id: number }>(
        sql`select distinct household_id as id from ${sql.identifier(name)} where household_id is not null order by 1`,
      );
      expect([name, rows.map(({ id }) => id)]).toEqual([name, name === 'tvs' ? [FIRST_HOUSEHOLD] : [FIRST_HOUSEHOLD, SECOND_HOUSEHOLD]]);
    }
  });

  it('gives a query with no `where` its own household’s rows, in tables and views', async () => {
    const all = await householdTables();
    for (const [connection, household] of [[first(), 1], [second(), 2]] as const) {
      for (const name of all) {
        const { rows } = await connection.execute<{ id: number | null }>(sql`select distinct household_id as id from ${sql.identifier(name)}`);
        expect([name, rows.map(({ id }) => id).filter((id) => id !== null)]).toEqual([name, name === 'tvs' && household === 2 ? [] : [household]]);
      }
      const { rows } = await connection.execute<{ sessions: string; accounts: string; library: number; loved: number; houses: number; counts: number }>(sql`
        select (select string_agg(distinct user_id, ' ') from sessions) as sessions, (select string_agg(distinct user_id, ' ') from credentials) as accounts,
          (select count(*)::int from library_items) as library, (select count(*)::int from favourite_people) as loved,
          (select min(id) from households) as houses, (select sum(value)::int from job_run_counts) as counts`);
      const own = household === 1 ? one : two;
      expect(rows[0]!.sessions).toBe(own.memberId);
      expect(rows[0]!.accounts.split(' ').toSorted()).toEqual([own.userId, own.memberId].toSorted());
      // The view of the loved leaves out an all-time favourite, which is what each has
      expect(rows[0]).toMatchObject({ library: 3, loved: 0, houses: household, counts: household });
    }
  });

  it('changes and deletes only its own household’s with no `where`', async () => {
    await second().update(schema.titleOpinions).set({ opinion: 'disliked' });
    await second().delete(schema.pickedTitles);
    expect(await first().select({ opinion: schema.titleOpinions.opinion }).from(schema.titleOpinions)).toEqual([{ opinion: 'loved' }]);
    expect(await first().$count(schema.pickedTitles)).toBe(1);
    expect(await second().$count(schema.pickedTitles)).toBe(0);
  });

  it('refuses a row written for the other household, or moved to it', async () => {
    const refused = { cause: { code: '42501' } };
    await expect(second().insert(schema.dismissals).values({ titleId: SHARED_TITLES[0], householdId: 1 })).rejects.toMatchObject(refused);
    await expect(second().update(schema.titleOpinions).set({ householdId: 1 })).rejects.toMatchObject(refused);
    await second().insert(schema.dismissals).values({ titleId: SHARED_TITLES[0] });
  });

  it('fails with no household set, on every table that has one', async () => {
    for (const name of await householdTables()) {
      const read = getDb().execute(sql`select * from ${sql.identifier(name)}`);
      // The work of nobody has no household to ask for, and no other row is shown
      if (['job_runs', 'job_requests'].includes(name)) expect((await read).rows).toEqual([]);
      else await expect(read, name).rejects.toMatchObject({ cause: { message: expect.stringContaining('stralgo.household') } });
    }
    await expect(getDb().insert(schema.viewers).values({ slug: 'x', name: 'X', position: 9 })).rejects.toThrow();
    // What is shared needs none
    expect(await getDb().$count(schema.titles)).toBeGreaterThan(0);
  });

  it('refuses by each composite key a row that mixes the two, and takes one that does not', async () => {
    const { rows: keys } = await instanceDb().execute<{ name: string; child: string; columns: string[]; parent: string; theirs: string[] }>(sql`
      select c.conname as name, c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent,
        (select array_agg(a.attname::text order by k.n) from unnest(c.conkey) with ordinality k(num, n)
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.num) as columns,
        (select array_agg(a.attname::text order by k.n) from unnest(c.confkey) with ordinality k(num, n)
          join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.num) as theirs
      from pg_constraint c where c.contype = 'f' and c.connamespace = 'public'::regnamespace and array_length(c.conkey, 1) > 1`);
    const composite = keys.filter(({ columns }) => columns[0] === 'household_id');
    expect(composite.length).toBeGreaterThan(75);
    const undone = new Error('undone');
    for (const { name, child, columns, parent, theirs } of composite) {
      const mine = columns.slice(1).map((column) => sql.identifier(column));
      const [table, of] = [sql.identifier(child), sql.identifier(parent)];
      const named = sql.join(mine.map((column) => sql`${column} is not null`), sql` and `);
      const attempt = (household: number) =>
        instanceDb().transaction(async (tx) => {
          // The append-only tables take no change. The first household's row of the table goes, so that no unique key of a
          // viewer's or a run's answers in the place of the reference
          await tx.execute(sql`alter table ${table} disable trigger user`);
          await tx.execute(sql`set local session_replication_role = replica`);
          await tx.execute(sql`delete from ${table} where household_id = 1`);
          await tx.execute(sql`set local session_replication_role = origin`);
          // An item may not replace itself, which is another rule
          await tx.execute(sql`alter table ${table} drop constraint if exists outside_replaced_opinions_from_check`);
          const { rowCount } = await tx.execute(sql`
            update ${table} set (${sql.join(mine, sql`, `)}) = (
              select ${sql.join(theirs.slice(1).map((column) => sql.identifier(column)), sql`, `)} from ${of} where household_id = ${household} limit 1)
            where ctid = (select ctid from ${table} where household_id = 2 and ${named} limit 1)`);
          expect([name, rowCount]).toEqual([name, 1]);
          await tx.execute(sql`set constraints all immediate`);
          throw undone;
        });
      const code = (error: unknown) => (error === undone ? 'taken' : (error as { cause?: { code?: string } }).cause?.code);
      expect([name, await attempt(2).catch(code)]).toEqual([name, 'taken']);
      // A title's audience has the same title in both, so that what differs is the household alone
      if (parent !== 'title_audiences') expect([name, await attempt(1).catch(code)]).toEqual([name, '23503']);
    }
  });

  it('holds an audience and its viewers to one household, also past the policies', async () => {
    const viewer = { titleId: SHARED_TITLES[3], viewerId: two.viewerId, householdId: 2 };
    // Household 1 has named somebody for the title, and household 2 nobody
    await instanceDb().transaction(async (tx) => {
      await tx.insert(schema.titleAudiences).values({ titleId: SHARED_TITLES[3], source: 'auto', householdId: 1 });
      await tx.insert(schema.titleAudienceViewers).values({ ...viewer, viewerId: one.viewerId, householdId: 1 });
    });
    const audience = { titleId: SHARED_TITLES[3], source: 'auto' as const, householdId: 2 };
    await expect(instanceDb().insert(schema.titleAudiences).values(audience)).rejects.toMatchObject({ cause: { code: '23514' } });
    await expect(instanceDb().insert(schema.titleAudienceViewers).values(viewer)).rejects.toMatchObject({ cause: { code: '23503' } });
    await instanceDb().transaction(async (tx) => {
      await tx.insert(schema.titleAudiences).values(audience);
      await tx.insert(schema.titleAudienceViewers).values(viewer);
    });
    // And one may say of a title that nobody watched it while the other names who did
    await second().delete(schema.titleAudiences);
    await second().insert(schema.titleAudiences).values({ titleId: SHARED_TITLES[3], source: 'manual', nobody: true });
    expect(await first().$count(schema.titleAudienceViewers)).toBe(2);
  });

  it('holds a device to the household of its session', async () => {
    const values = { endpoint: 'https://push.invalid/other', p256dh: 'x', auth: 'x', sessionId: 'another' };
    await instanceDb().insert(schema.sessions).values({ id: 'another', token: 'another', userId: one.userId, expiresAt: new Date('2099-01-01') });
    await expect(instanceDb().insert(schema.pushSubscriptions).values({ ...values, householdId: 2 })).rejects.toMatchObject({ cause: { code: '23503' } });
    await expect(second().insert(schema.pushSubscriptions).values(values)).rejects.toMatchObject({ cause: { code: '23503' } });
    await first().insert(schema.pushSubscriptions).values(values);
  });

  it('empties the account alone of what a removed one added', async () => {
    await instanceDb().execute(sql`delete from category_corrections where household_id = 2`);
    await second().insert(schema.pickedTitles).values({ titleId: SHARED_TITLES[2], addedBy: two.memberId });
    await instanceDb().delete(schema.users).where(sql`id = ${two.memberId}`);
    expect(await second().select().from(schema.pickedTitles).where(sql`title_id = ${SHARED_TITLES[2]}`)).toMatchObject([
      { addedBy: null, householdId: 2 },
    ]);
  });
});

describe('the households themselves', () => {
  it('keep the first, and let another go', async () => {
    await seedShared();
    const refused = { cause: { code: '23001' } };
    await expect(instanceDb().execute(sql`delete from households where id = 1`)).rejects.toMatchObject(refused);
    await expect(instanceDb().execute(sql`update households set id = 3 where id = 1`)).rejects.toMatchObject(refused);
    await instanceDb().execute(sql`delete from households where id = 2`);
    expect(await instanceDb().$count(schema.households)).toBe(1);
  });

  it('are seen by themselves alone, and change their name and nothing else', async () => {
    await seedShared();
    await second().update(schema.households).set({ name: 'Ours' });
    expect(await instanceDb().select({ id: schema.households.id, name: schema.households.name }).from(schema.households).orderBy(schema.households.id)).toEqual([
      { id: 1, name: 'First household' },
      { id: 2, name: 'Ours' },
    ]);
    const refused = { cause: { code: '42501' } };
    await expect(second().update(schema.households).set({ createdAt: new Date() })).rejects.toMatchObject(refused);
    await expect(second().insert(schema.households).values({ id: 3, name: 'Third' })).rejects.toMatchObject(refused);
    await expect(second().delete(schema.households)).rejects.toMatchObject(refused);
  });
});

it('reads the instance’s settings from the first household’s, and no other setting', async () => {
  await seedShared();
  await first().insert(schema.householdSettings).values({ language: 'de-DE', rowShared: 'Secret row', categoryRunUsd: 2 });
  await first().insert(schema.aiChoices).values([
    { feature: 'categories', enabled: true, provider: 'jev' },
    { feature: 'curator', enabled: true, provider: 'api' },
  ]);
  await first().insert(schema.jobTimes).values([
    { job: 'ratings', at: '04:00' },
    { job: 'rebuild', at: '05:00' },
  ]);
  const read = async (connection: Queries) => [
    await connection.select().from(schema.instanceSettings),
    await connection.select({ feature: schema.instanceAiChoices.feature }).from(schema.instanceAiChoices),
    await connection.select({ job: schema.instanceJobTimes.job }).from(schema.instanceJobTimes),
  ];
  const expected = [[{ language: 'de-DE', categoryRunUsd: 2, categoryMonthUsd: null }], [{ feature: 'categories' }], [{ job: 'ratings' }]];
  expect(await read(second())).toEqual(expected);
  expect(await read(getDb())).toEqual(expected);
  expect(await second().$count(schema.householdSettings)).toBe(0);
  await expect(second().execute(sql`update instance_settings set language = 'fr-FR'`)).rejects.toMatchObject({ cause: { code: '42501' } });
});

it('gives the app no right to empty a table', async () => {
  await expect(db.execute(sql`truncate impressions`)).rejects.toMatchObject({ cause: { code: '42501' } });
});
