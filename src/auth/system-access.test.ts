// SPEC §8.3 and §10.3: the system admin, who sees no title, answer, dossier or viewer's name of any household. Every route
// of theirs is called with two households whose words occur nowhere else, and the database is asked the same
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { systemPageSchema, systemResultsSchema } from '../api/schema/system.js';
import { configSchema } from '../config.js';
import { getDb, instanceDb, systemDb } from '../db/index.js';
import { INSTANCE_VIEWS, SYSTEM_VIEWS } from '../db/role.js';
import * as schema from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { everythingOf, first, second, seedEverything, seedShared, SHARED_TITLES } from '../db/test-households.js';
import { nextFor, rules } from './access.js';
import { authSecret, createAccount, createSystemAdmin, password, sessionCookie } from './test-session.js';

const db = useTestDb();
const token = 'a'.repeat(64);
const MARKS = ['quokkaleaf', 'zebrafern'] as const;
const KEYS = ['TMDB_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY'];

const directory = mkdtempSync(join(tmpdir(), 'stralgo-system-'));
afterAll(() => rmSync(directory, { recursive: true }));

const app = () => createApp({ token, config: configSchema.parse({ viewers: [{ slug: `${MARKS[0]}-0`, name: `${MARKS[0]} 0` }], region: 'GB', language: 'en-GB' }), authSecret });
type App = ReturnType<typeof createApp>;

const send = (on: App, route: string, { cookie, body, path }: { cookie?: string; body?: unknown; path?: string } = {}) =>
  on.request(path ?? route.split(' ')[1]!, {
    method: route.split(' ')[0],
    headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...(cookie && { cookie }) },
    body: route.startsWith('POST') ? JSON.stringify(body ?? {}) : undefined,
  });

const isSystem = (route: string) => / (?:\/api)?\/system(?:\/|$)/.test(route);
const ofSystem = Object.keys(rules).filter(isSystem);

beforeEach(() => {
  vi.stubEnv('SEVERAL_HOUSEHOLDS', 'true');
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubEnv('BACKUP_DIR', directory);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Each route of the system admin's with what makes it act, and the status it then gets. */
const calls: [route: string, body: unknown, status: number][] = [
  ['GET /system/sign-in', undefined, 303],
  ['GET /system/join', undefined, 200],
  ['GET /system', undefined, 200],
  ['GET /system/households', undefined, 200],
  ['GET /system/results', undefined, 200],
  ['GET /system/jobs', undefined, 200],
  ['GET /system/backups', undefined, 200],
  ['GET /system/settings', undefined, 200],
  ['GET /api/system', undefined, 200],
  ['GET /api/system/results', undefined, 200],
  ['POST /api/system/limit', { household: 2, monthUsd: 7 }, 204],
  ['POST /api/system/limit', { household: 1, monthUsd: 7 }, 404],
  ['POST /api/system/limit', { household: 3, monthUsd: 7 }, 404],
  ['POST /api/system/limit', { household: 2, monthUsd: -1 }, 400],
  ['POST /api/system/settings', { group: 'language', language: 'en-IE' }, 204],
  ['POST /api/system/settings', { group: 'language', language: '' }, 400],
  ['POST /api/system/settings', { group: 'limits', limits: { maxPerRunUsd: 3 } }, 204],
  ['POST /api/system/settings', { group: 'times', times: { ratings: '04:44' } }, 204],
  ['POST /api/system/settings', { group: 'times', times: { rebuild: '04:44' } }, 400],
  ['POST /api/system/categories', { on: true, provider: 'api' }, 409],
  ['POST /api/system/categories', { on: true, provider: 'api', agreed: true }, 204],
  ['POST /api/system/run', { job: 'backup' }, 204],
  ['POST /api/system/run', { job: 'ratings' }, 204],
  ['POST /api/system/run', { job: 'sync' }, 404],
  ['POST /api/system/download', { password: 'not the password' }, 403],
  ['POST /api/system/learners/check', {}, 409],
  ['POST /api/system/learners/test', { learner: 'linear' }, 204],
  ['POST /api/system/learners/test', { learner: 'tabpfn' }, 409],
  ['POST /api/system/learners/offer', { learner: 'linear', offered: false }, 204],
  ['POST /api/system/invite', { name: 'Friends', country: 'GB', monthUsd: 10 }, 200],
  ['POST /api/system/invite', { name: 'Friends', country: 'FR', monthUsd: 10 }, 200],
  ['POST /api/system/invite', { name: '', country: 'GB', monthUsd: 10 }, 400],
  ['POST /api/system/invite', { name: 'Friends', country: 'GB', monthUsd: -1 }, 400],
  ['GET /api/system', undefined, 200],
  ['POST /api/system/invite/back', { id: 1 }, 204],
  ['POST /api/system/invite/back', { id: 1 }, 409],
  ['POST /api/system/remove', { household: 1, name: 'House one', password }, 404],
  ['POST /api/system/remove', { household: 2, name: 'House one', password }, 409],
  ['POST /api/system/remove', { household: 2, name: 'Second household', password: 'not the password' }, 403],
  ['POST /api/system/remove', { household: 2, name: 'Second household', password }, 204],
  ['POST /api/system/remove', { household: 2, name: 'Second household', password }, 404],
  ['POST /api/system/join', { code: 'x', username: 'another', password }, 400],
  ['GET /api/system', undefined, 200],
  ['POST /api/system/sign-out', {}, 200],
  ['GET /api/system', undefined, 404],
];

async function twoHouseholds() {
  await seedShared();
  const seeded = [await seedEverything(first(), MARKS[0], 2), await seedEverything(second(), MARKS[1], 1)] as const;
  const now = new Date();
  // What the log alone may say: errors that name a title, of a household's job and of a shared one
  await instanceDb().insert(schema.jobRuns).values([
    { jobName: 'rebuild', householdId: 2, outcome: 'failed', startedAt: now, finishedAt: now, error: `${MARKS[1]} error`, rowsRead: 987_654 },
    { jobName: 'ratings', householdId: null, outcome: 'failed', startedAt: now, finishedAt: now, error: `${MARKS[0]} error`, rowsRead: 987_654 },
    { jobName: 'sync', householdId: 1, outcome: 'running', startedAt: now },
    { jobName: 'push right after', householdId: 1, outcome: 'succeeded', startedAt: now, finishedAt: now },
  ]);
  await first().execute(sql`update households set name = 'House one'`);
  return seeded;
}

describe('the system admin’s routes', () => {
  it('hold no word of a household’s, whatever is asked of them', async () => {
    for (const key of KEYS) vi.stubEnv(key, 'a-key-that-is-no-key');
    writeFileSync(join(directory, 'stralgo-2026-01-04.sql.gz'), gzipSync('the whole database'));
    await twoHouseholds();
    await createSystemAdmin();
    const on = app();
    const cookie = await sessionCookie('root', 'system');
    expect([...new Set(calls.map(([route]) => route))].toSorted()).toEqual(ofSystem.toSorted());

    const wrong: unknown[] = [];
    const told = [...MARKS, ...SHARED_TITLES, 'Shared 0', 'Shared Person', 'Own of', '987654', 'a-key-that-is-no-key'];
    for (const [route, body, status] of calls) {
      const response = await send(on, route, { cookie, body });
      const reply = `${[...response.headers].join()} ${await response.text()}`;
      if (response.status !== status) wrong.push([route, body, status, response.status, reply.slice(0, 300)]);
      for (const word of told) if (reply.includes(word)) wrong.push([route, `tells "${word}"`]);
    }
    expect(wrong).toEqual([]);
    const said = (['log', 'warn', 'error'] as const).flatMap((level) => vi.mocked(console[level]).mock.calls.flat()).join('\n');
    expect(said).not.toMatch(new RegExp(MARKS.join('|')));
  });

  it('tell the last outcome of a household’s job and its day, and not that one is under way or ran after a viewing', async () => {
    await twoHouseholds();
    await createSystemAdmin();
    const cookie = await sessionCookie('root', 'system');
    const page = systemPageSchema.parse(await (await send(app(), 'GET /api/system', { cookie })).json());
    expect(page.households.map(({ name }) => name)).toEqual(['House one', 'Second household']);
    const [one, two] = page.households;
    // The `sync` that is running is not told, and the one that failed months ago counts for nothing today
    expect(one!.jobs).toEqual([{ name: 'Read the watch history', outcome: 'failed', day: '6 Jan 2026', failed: false }]);
    expect(two!.jobs.find(({ name }) => name === 'Make the rows')).toMatchObject({ outcome: 'failed', failed: true });
    expect(page.needs.map(({ said }) => said).join('\n')).toMatch(/^“Fetch ratings” failed\nSecond household: “Make the rows” failed/);
    // No time of day beside a household: a day has none of the colons of one
    expect(JSON.stringify([page.households, page.needs.filter((need) => need.page === 'households')])).not.toMatch(/\d:\d\d/);
  });

  it('download the backup with the password again', async () => {
    writeFileSync(join(directory, 'stralgo-2026-01-04.sql.gz'), 'a dump');
    await createSystemAdmin();
    const cookie = await sessionCookie('root', 'system');
    const response = await send(app(), 'POST /api/system/download', { cookie, body: { password } });
    expect([response.status, await response.text()]).toEqual([200, 'a dump']);
  });
});

describe('who may call them', { timeout: 60_000 }, () => {
  const statuses = async (on: App, routes: string[], cookie?: string) => {
    const found = [];
    // Reads first: a write may end a session
    for (const route of routes.toSorted()) found.push([route, (await send(on, route, { cookie, path: route.split(' ')[1]!.replace(':viewer', 'sam').replace('*', 'none') })).status]);
    return found;
  };

  it('is nobody while there is no such account, and its link’s page alone while there is a link', async () => {
    await createAccount('boss', 'admin');
    const on = app();
    for (const cookie of [undefined, await sessionCookie('boss')]) {
      expect(await statuses(on, ofSystem, cookie)).toEqual(ofSystem.toSorted().map((route) => [route, 404]));
    }
    await instanceDb().insert(schema.systemAdminLink).values({ codeHash: 'x', expiresAt: new Date(Date.now() + 60_000) });
    expect((await send(on, 'GET /system/join')).status).toBe(200);
    expect((await send(on, 'GET /system/sign-in')).status).toBe(404);
    await instanceDb().execute(sql`update system_admin_link set expires_at = now() - interval '1 second'`);
    expect((await send(on, 'GET /system/join')).status).toBe(404);
  });

  it('is the system admin alone: 404 to an admin, a member and nobody, by either cookie', async () => {
    await createSystemAdmin();
    await createAccount('boss', 'admin');
    await createAccount('member', 'user');
    const on = app();
    const open = ['GET /system/sign-in', 'GET /system/join', 'POST /api/system/join'];
    const closed = ofSystem.filter((route) => !open.includes(route));
    const boss = await sessionCookie('boss');
    // A household's session, put under the name of the other cookie
    const renamed = boss.replace('stralgo.', 'stralgo-system.');
    expect(renamed).not.toBe(boss);
    for (const cookie of [boss, renamed, await sessionCookie('member')]) {
      expect(await statuses(on, closed, cookie)).toEqual(closed.toSorted().map((route) => [route, 404]));
    }
    // With no session at all a page leads to sign in, and the data is not there
    for (const route of closed) {
      const response = await send(on, route);
      const page = route.startsWith('GET /system');
      expect([route, response.status, response.headers.get('location')]).toEqual([
        route, ...(page ? [303, `/sign-in?${new URLSearchParams({ next: route.split(' ')[1]! })}`] : [404, null]),
      ]);
    }
    expect((await send(on, 'GET /system/join')).status).toBe(200);
    const old = await send(on, 'GET /system/sign-in');
    expect([old.status, old.headers.get('location')]).toEqual([303, '/sign-in']);
  });

  it('and the system admin gets 404 on every address of a household', async () => {
    await createSystemAdmin();
    await createAccount('boss', 'admin');
    const on = app();
    const theirs = Object.keys(rules).filter((route) => !isSystem(route) && !['public', 'joining'].includes(rules[route]!.access));
    const own = await sessionCookie('root', 'system');
    const renamed = own.replace('stralgo-system.', 'stralgo.');
    expect(await statuses(on, theirs, renamed)).toEqual(theirs.toSorted().map((route) => [route, 404]));
    // Under its own name the cookie is not read there: that is a request of nobody
    expect((await send(on, 'GET /api/session', { cookie: own })).status).toBe(401);
    const home = await send(on, 'GET /', { cookie: own });
    expect([home.status, home.headers.get('location')]).toEqual([303, '/sign-in?next=%2F']);
  });
});

describe('one sign-in for two sessions in one browser', () => {
  const signIn = async (on: App, username: string, given = password, next?: string) => {
    const response = await send(on, 'POST /api/sign-in', { body: { username, password: given, next } });
    return { status: response.status, text: await response.text(), cookies: response.headers.getSetCookie() };
  };
  const jar = (...sets: string[][]) => sets.flat().map((cookie) => cookie.split(';', 1)[0]).join('; ');

  it('stand beside each other, and signing out of one leaves the other', async () => {
    await createSystemAdmin();
    await createAccount('boss', 'admin');
    const on = app();
    const [house, system] = [await signIn(on, 'boss'), await signIn(on, 'ROOT')];
    const both = jar(house.cookies, system.cookies);
    const open = async (cookie: string) => [(await send(on, 'GET /api/session', { cookie })).status, (await send(on, 'GET /api/system', { cookie })).status];
    expect(await open(both)).toEqual([200, 200]);
    expect([house.text, system.text]).toEqual(['{"next":"/"}', '{"next":"/system"}']);
    // Each sets its own and no other: 30 days, and a household's 90
    for (const cookie of house.cookies) expect(cookie).toMatch(/^stralgo\./);
    for (const cookie of system.cookies) expect(cookie).toMatch(/^stralgo-system\./);
    expect(system.cookies.join()).toMatch(/stralgo-system\.session_token=.*Max-Age=2592000/);
    expect(house.cookies.join()).toMatch(/stralgo\.session_token=.*Max-Age=7776000/);

    const out = await send(on, 'POST /api/system/sign-out', { cookie: both });
    expect(await out.json()).toEqual({ next: '/sign-in' });
    expect(out.headers.getSetCookie().join()).not.toContain('stralgo.');
    expect(await open(both)).toEqual([200, 404]);

    const again = jar(house.cookies, (await signIn(on, 'root')).cookies);
    expect((await send(on, 'POST /api/sign-out-everywhere', { cookie: again })).status).toBe(200);
    expect(await open(again)).toEqual([401, 200]);
  });

  it('tells nobody whose name it is, and counts one try once', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 120_000 });
    await createSystemAdmin();
    await createAccount('member', 'user');
    const on = app();
    const refused = { status: 401, text: '{"error":"Wrong user name or password."}', cookies: [] };
    for (const name of ['member', 'root', 'nobody']) expect(await signIn(on, name, 'wrong password')).toEqual(refused);
    expect(await instanceDb().$count(schema.sessions)).toBe(0);
    // Every kind is counted together: a fifth attempt is taken, and a sixth is not
    expect((await signIn(on, 'root')).status).toBe(200);
    expect((await signIn(on, 'member')).status).toBe(200);
    expect([(await signIn(on, 'root')).status, (await signIn(on, 'member')).status]).toEqual([429, 429]);
  });

  it('goes on to a page of the account’s own kind alone', async () => {
    const theirs = ['/rate/alex', '/settings', '/more?x=1'];
    const ofTheSystem = ['/system', '/system/jobs', '/system/settings?x=1'];
    for (const next of theirs) expect([nextFor('household', next), nextFor('system', next)]).toEqual([next, '/system']);
    for (const next of ofTheSystem) expect([nextFor('household', next), nextFor('system', next)]).toEqual(['/', next]);
    for (const next of ['/system/', '/%73ystem', '/a/../system/jobs', '/./system', '/api/system', '/%zz', '/system/join', '/system/sign-in', '/sign-in', '/sign-in?next=/sign-in']) expect([next, nextFor('household', next)]).toEqual([next, '/']);
    for (const next of ['/api/system', '/system/join', '/system/sign-in', '/sign-in', '/%73ystem/jobs', '/system/nowhere', '//evil.example', undefined]) expect([next, nextFor('system', next)]).toEqual([next, '/system']);
    // Where there is no system admin to be, nothing is told apart
    vi.stubEnv('SEVERAL_HOUSEHOLDS', undefined);
    expect(nextFor('household', '/system')).toBe('/system');
  });

  it('refuses the system admin where several households are off, as before', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 240_000 });
    await createSystemAdmin();
    vi.stubEnv('SEVERAL_HOUSEHOLDS', undefined);
    expect(await signIn(app(), 'root')).toEqual({ status: 401, text: '{"error":"Wrong user name or password."}', cookies: [] });
  });
});

describe('the database, as the system admin’s role', () => {
  it('refuses every table of a household, a viewer or an account, and the jobs’ own', async () => {
    await twoHouseholds();
    const { rows } = await instanceDb().execute<{ name: string }>(sql`
      select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v') order by 1`);
    const answers: string[] = [];
    for (const { name } of rows) {
      // With a household named, which is all that a policy asks for: it is the right that is missing
      const answer = await systemDb()
        .transaction(async (tx) => {
          await tx.execute(sql`select set_config('stralgo.household', '1', true)`);
          await tx.execute(sql`select * from ${sql.identifier(name)}`);
        })
        .then(() => 'answers', (error: { cause: { message: string } }) => error.cause.message);
      if (answer === 'answers') answers.push(name);
      else expect(answer).toBe(`permission denied for ${INSTANCE_VIEWS.includes(name) || name === 'library_items' || name === 'favourite_people' ? 'view' : 'table'} ${name}`);
    }
    expect(answers).toEqual(['strategy_offers', ...INSTANCE_VIEWS, ...SYSTEM_VIEWS].toSorted());
  });

  it('lets it ask for a job of nobody, and read or change no request', async () => {
    const refused = { cause: { code: '42501' } };
    await systemDb().execute(sql`insert into job_requests (job_name) values ('backup')`);
    expect(await instanceDb().select({ household: schema.jobRequests.householdId }).from(schema.jobRequests)).toEqual([{ household: null }]);
    for (const query of [sql`select * from job_requests`, sql`insert into job_requests (job_name, household_id) values ('sync', 1)`, sql`update job_requests set job_name = 'sync'`, sql`delete from job_requests`]) {
      await expect(systemDb().execute(query)).rejects.toMatchObject(refused);
    }
  });

  it('writes through the views of the settings what they show, and nothing else of the first household', async () => {
    const write = (query: ReturnType<typeof sql>) =>
      systemDb().transaction(async (tx) => {
        await tx.execute(sql`select set_config('stralgo.household', '1', true)`);
        await tx.execute(query);
      });
    await write(sql`insert into instance_ai_choices (feature, enabled, provider) values ('categories', true, 'api')`);
    await expect(write(sql`insert into instance_ai_choices (feature, enabled, provider) values ('curator', true, 'api')`)).rejects.toMatchObject({ cause: { code: '44000' } });
    await expect(write(sql`insert into instance_job_times (job, at) values ('rebuild', '04:00')`)).rejects.toMatchObject({ cause: { code: '44000' } });
    expect(await db.select({ feature: schema.aiChoices.feature }).from(schema.aiChoices)).toEqual([{ feature: 'categories' }]);
  });

  it('keeps its views from the app', async () => {
    for (const name of [...SYSTEM_VIEWS, 'system_admin_link']) {
      for (const connection of [db, getDb()]) {
        await expect(connection.execute(sql`select * from ${sql.identifier(name)}`), name).rejects.toMatchObject({ cause: { code: '42501' } });
      }
    }
  });
});

describe('the account in the database', () => {
  it('is one at most, of no household, and no other is without one', async () => {
    await seedShared();
    await createSystemAdmin();
    await expect(createSystemAdmin('second_root')).rejects.toMatchObject({ cause: { code: '23505' } });
    await createAccount('boss', 'admin');
    const check = { cause: { code: '23514' } };
    await expect(instanceDb().execute(sql`update users set household_id = null where username = 'boss'`)).rejects.toMatchObject(check);
    await expect(instanceDb().execute(sql`update users set household_id = 1 where username = 'root'`)).rejects.toMatchObject(check);
    await db.insert(schema.viewers).values({ slug: 'alex', name: 'Alex', position: 0 });
    await expect(instanceDb().execute(sql`update users set viewer_id = (select id from viewers) where username = 'root'`)).rejects.toMatchObject(check);
  });

  it('is seen by no household, with its sessions', async () => {
    await createSystemAdmin();
    await sessionCookie('root', 'system');
    for (const table of [schema.users, schema.sessions, schema.credentials]) {
      expect(await db.$count(table)).toBe(0);
      expect(await instanceDb().$count(table)).toBe(1);
    }
  });
});

it('takes the results of a household’s tests with their figures, in each measure’s own sense', async () => {
  await twoHouseholds();
  const resultId = (await second().select().from(schema.strategyResults))[0]!.id;
  await second().insert(schema.strategyResultFigures).values([
    { resultId, person: 1, measure: 'log_rank_5', engine: 9, strategy: 8, low: -1.5, high: -0.5 },
    { resultId, person: 1, measure: 'rows_refused', rowGroup: 'own', titleType: 'movie', engine: 1, strategy: 2, low: 0.5, high: 1.5 },
    { resultId, person: 1, measure: 'recall_5', engine: 0.2, strategy: 0.25, low: -0.1, high: 0.2 },
  ]);
  await createSystemAdmin();
  const before = await everythingOf(2);
  const cookie = await sessionCookie('root', 'system');
  const page = systemResultsSchema.parse(await (await send(app(), 'GET /api/system/results', { cookie })).json());
  const linear = page.strategies.find(({ id }) => id === 'linear')!;
  expect(linear.versions).toHaveLength(1);
  const [one, two] = linear.versions[0]!.households;
  expect(one).toMatchObject({ name: 'House one', results: [{ source: 'test', tooFew: 1, day: '6 Jan 2026', said: 'It passed what a test can settle.' }] });
  expect(two!.results[0]!.people[0]!.figures.map(({ name, verdict, lower, low, high }) => [name, verdict, ...(name.startsWith('Liked') ? [] : [lower, low, high])])).toEqual([
    ['Liked above disliked', 'better'],
    ['Next 5 watches found in the first 100', 'no clear difference', false, -0.1, 0.2],
    ['Place of the next 5 watches (log 2, lower is better)', 'better', true, -1.5, -0.5],
    ['Refused titles in 20 places (lower is better): own rows, films', 'worse', true, 0.5, 1.5],
  ]);
  expect(page).toMatchObject({ people: 3, sharing: 1 });
  expect(await everythingOf(2)).toEqual(before);
});
