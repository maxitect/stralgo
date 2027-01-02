import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_ROLE, createDb, getDb, householdDb, instanceDb, systemDb } from './index.js';
import { assertHouseholdsApart, grantAppRole, grantSystemRole, INSTANCE_VIEWS, makeAppRole, makeSystemRole } from './role.js';
import * as schema from './schema/index.js';
import { useTestDb } from './test-db.js';
import { second } from './test-households.js';

const db = useTestDb();
afterEach(() => grantAppRole(instanceDb()));

const who = sql`select current_user as role, current_setting('stralgo.household', true) as household`;

describe('the connections', () => {
  it('carry the role, and the household of those that have one', async () => {
    expect((await getDb().execute(who)).rows).toEqual([{ role: APP_ROLE, household: null }]);
    expect((await db.execute(who)).rows).toEqual([{ role: APP_ROLE, household: '1' }]);
    expect((await second().execute(who)).rows).toEqual([{ role: APP_ROLE, household: '2' }]);
    await second().transaction(async (tx) => {
      expect((await tx.execute(who)).rows).toEqual([{ role: APP_ROLE, household: '2' }]);
      expect(tx.household).toBe(2);
      await tx.transaction(async (inner) => expect(inner.household).toBe(2));
    });
  });

  it('keep what the address itself asks for', async () => {
    const before = process.env.DATABASE_URL!;
    process.env.DATABASE_URL = `${before}?options=${encodeURIComponent('-c statement_timeout=4321')}`;
    try {
      // A household that no other test opens, so that its pool is made now
      const { rows } = await householdDb(7).execute(sql`select current_user as role, current_setting('statement_timeout') as limit`);
      expect(rows).toEqual([{ role: APP_ROLE, limit: '4321ms' }]);
    } finally {
      process.env.DATABASE_URL = before;
    }
  });

  it('are refused for what is no household', () => {
    for (const none of [undefined, null, NaN, '1 -c role=stralgo']) expect(() => householdDb(none as never)).toThrow('Not a household');
  });
});

describe('the guard at the start', () => {
  it('passes where the policies hold', async () => {
    await expect(assertHouseholdsApart()).resolves.toBeUndefined();
  });

  it('stops where the role is exempt from them, and names it', async () => {
    await expect(assertHouseholdsApart(instanceDb())).rejects.toThrow(/Households are not kept apart: .* the role "stralgo" on \d+ tables/);
  });

  it('stops where one table is without its policy', async () => {
    await instanceDb().execute(sql`alter table impressions disable row level security`);
    try {
      await expect(assertHouseholdsApart()).rejects.toThrow('on 1 tables (impressions');
    } finally {
      await instanceDb().execute(sql`alter table impressions enable row level security`);
    }
  });
});

describe('the rights of the role', () => {
  const rights = async () => {
    const { rows } = await instanceDb().execute<{ name: string; rights: string }>(sql`
      select table_name as name, string_agg(privilege_type, ' ' order by privilege_type) as rights
      from information_schema.role_table_grants where grantee = ${APP_ROLE} and table_schema = 'public' group by 1 order by 1`);
    return new Map(rows.map(({ name, rights: held }) => [name, held]));
  };

  it('are given anew where a restored dump holds none, and never include TRUNCATE', async () => {
    await instanceDb().execute(sql`revoke all on all tables in schema public from stralgo_app`);
    expect((await rights()).size).toBe(0);
    await expect(db.$count(schema.titles)).rejects.toMatchObject({ cause: { code: '42501' } });

    await grantAppRole(instanceDb());
    const given = await rights();
    const wanted = (name: string) => {
      if (INSTANCE_VIEWS.includes(name) || ['households', 'strategy_offers'].includes(name)) return 'SELECT';
      return name.startsWith('strategy_result') ? 'DELETE INSERT SELECT' : 'DELETE INSERT SELECT UPDATE';
    };
    for (const [name, held] of given) expect([name, held]).toEqual([name, wanted(name)]);
    expect(given.has('system_admin_link')).toBe(false);
    expect(given.has('title_opinions')).toBe(true);
    expect(await db.$count(schema.titles)).toBe(0);
  });

  it('are kept from a new view that has its owner’s rights', async () => {
    await instanceDb().execute(sql`create view new_view as select * from viewers`);
    try {
      await grantAppRole(instanceDb());
      await expect(db.execute(sql`select * from new_view`)).rejects.toMatchObject({ cause: { code: '42501' } });
    } finally {
      await instanceDb().execute(sql`drop view new_view`);
    }
  });

  it('let a job load a dataset through a temporary table', async () => {
    await getDb().transaction((tx) => tx.execute(sql`create temporary table loading (id int) on commit drop`));
  });

  it('can be made and given by several processes at once', async () => {
    const one = async () => {
      await makeAppRole(instanceDb());
      await makeSystemRole(instanceDb());
      await grantAppRole(instanceDb());
      await grantSystemRole(instanceDb());
    };
    await Promise.all(Array.from({ length: 4 }, one));
    await expect(assertHouseholdsApart()).resolves.toBeUndefined();
    await expect(systemDb().execute(sql`select * from system_households`)).resolves.toMatchObject({ rowCount: 1 });
  });
});

describe('a database user who may not make a role', () => {
  // A user of this test's own, on a server whose roles are every database's
  const name = `stralgo_test_user_${process.env.VITEST_POOL_ID ?? 0}`;
  const limited = () => {
    const url = new URL(process.env.DATABASE_URL!);
    [url.username, url.password] = [name, name];
    return createDb(url.href, { max: 1 });
  };
  const asUser = async (run: (db: ReturnType<typeof createDb>) => Promise<void>) => {
    // Left by a run that was cut off
    await instanceDb().execute(sql`drop role if exists ${sql.identifier(name)}`);
    await instanceDb().execute(sql`create role ${sql.identifier(name)} login password ${sql.raw(`'${name}'`)}`);
    const own = limited();
    try {
      await run(own);
    } finally {
      await own.$client.end();
      await instanceDb().execute(sql`drop role ${sql.identifier(name)}`);
    }
  };

  it('is told what to run for the system admin’s, and goes on', async () => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await asUser(async (own) => {
      await makeSystemRole(own);
      // It has no such role, so there is nothing to give
      await grantSystemRole(own);
    });
    expect(said.mock.calls.flat().join()).toMatch(/"stralgo_system" could not be made .* GRANT stralgo_system TO "stralgo_test_user_\d+";/);
    said.mockRestore();
  });

  it('is stopped for the app’s, which every connection needs', async () => {
    await asUser(async (own) => expect(makeAppRole(own)).rejects.toThrow(/may not make the role "stralgo_app"/));
  });
});
