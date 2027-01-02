// SPEC §8.3 (D83): a household from its invitation to its end. What one tells of another is in `auth/two-households.test.ts`
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { createApp } from './addon/app.js';
import { health } from './addon/health.js';
import type { startSchema } from './api/schema/start.js';
import type { systemPageSchema } from './api/schema/system.js';
import type { welcomeSchema } from './api/schema/welcome.js';
import { isItsName } from './api/leave.js';
import { authSecret, createAccount, createSystemAdmin, password, sessionCookie } from './auth/test-session.js';
import { configSchema } from './config.js';
import { LEFT_OUT } from './db/export.js';
import { householdDb, instanceDb, systemDb } from './db/index.js';
import { removeHousehold } from './db/removal.js';
import * as schema from './db/schema/index.js';
import { loadSettings } from './db/settings.js';
import { addResult } from './db/strategies.js';
import { saveConnection } from './db/stremio-connection.js';
import { useTestDb } from './db/test-db.js';
import { everythingOf, first, householdTables, second, seedEverything, seedShared, SHARED_TITLES } from './db/test-households.js';
import { ensureViewers, slugOf } from './db/viewers.js';
import { leave } from './jobs/leave.js';
import { jobs } from './jobs/registry.js';
import { systemAdmin } from './jobs/system-admin.js';
import { everyClock, startScheduler } from './schedule.js';

useTestDb();
const token = 'a'.repeat(64);
const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB', releaseRegions: ['GB', 'US'], language: 'en-GB', timezone: 'Europe/London' });
const DAY = 86_400_000;

let work: string;
beforeEach(async () => {
  vi.stubEnv('SEVERAL_HOUSEHOLDS', 'true');
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  work = mkdtempSync(join(tmpdir(), 'stralgo-invited-'));
  const path = join(work, 'config.json');
  writeFileSync(path, JSON.stringify(config));
  vi.stubEnv('CONFIG_PATH', path);
  vi.stubEnv('AUTH_SECRET', authSecret);
  vi.stubEnv('ADDON_TOKEN', token);
  vi.stubEnv('LEARNER_REPLIES_DIR', join(work, 'replies'));
  vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 404 })));
  // The tests before gave numbers away, and here the second household is 2
  await instanceDb().execute(sql`alter sequence households_id_seq restart with 2`);
  await ensureViewers(first(), config);
  await createAccount('boss', 'admin');
  await createSystemAdmin();
  on = createApp({ token, config, authSecret });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const said = () => (['log', 'warn', 'error'] as const).flatMap((level) => vi.mocked(console[level]).mock.calls.flat()).join('\n');

let on: ReturnType<typeof createApp>;
async function call(path: string, body?: unknown, cookie = '') {
  const response = await on.request(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { cookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = response.headers.getSetCookie().map((one) => one.split(';', 1)[0]).join('; ');
  return { status: response.status, body: (await response.clone().json().catch(() => null)) as never, response, cookie: set };
}
const root = () => sessionCookie('root', 'system');
const dashboard = async () => (await call('/api/system', undefined, await root())).body as z.infer<typeof systemPageSchema>;
const households = () => instanceDb().$count(schema.households);

async function invite(name = 'Friends', country = 'GB', monthUsd = 10) {
  const made = await call('/api/system/invite', { name, country, monthUsd }, await root());
  return { ...made, code: /\/join#([\w-]{43})$/.exec((made.body as { url?: string } | null)?.url ?? '')?.[1] ?? '' };
}
const join_ = (code: string, username = 'kim') => call('/api/join', { code, username, password });

/** A household from its link on, whose admin has answered the first page. */
async function joined(shares = true) {
  const { cookie } = await join_((await invite()).code);
  const answer = await call('/api/welcome', { shares, viewers: ['Alex', 'Sam'], timezone: 'Europe/Paris' }, cookie);
  expect(answer.status).toBe(204);
  return { cookie, db: second() };
}

describe('an invitation', () => {
  it('makes a household with its country, its limit and its admin, once', async () => {
    const before = await health();
    const { status, code, body } = await invite();
    expect([status, code.length]).toEqual([200, 43]);
    const { rows } = await instanceDb().execute<{ held: string }>(sql`select i::text as held from household_invitations i`);
    expect(rows[0]!.held).not.toContain(code);
    expect((await dashboard()).invitations).toMatchObject([{ name: 'Friends', country: 'GB', limit: 10 }]);

    const made = await join_(code);
    expect(made).toMatchObject({ status: 200, body: { next: '/welcome' } });
    expect(await instanceDb().select().from(schema.households).where(eq(schema.households.id, 2))).toMatchObject([
      { name: 'Friends', monthUsd: 10, tokenHash: null, sharesResults: false, leavingIn: null },
    ]);
    expect(await second().select({ region: schema.releaseRegions.region }).from(schema.releaseRegions).orderBy(schema.releaseRegions.position)).toEqual([{ region: 'GB' }]);
    expect(await second().select({ role: schema.users.role, username: schema.users.username }).from(schema.users)).toEqual([{ role: 'admin', username: 'kim' }]);
    expect(await join_(code, 'another')).toMatchObject({ status: 400, body: { error: expect.stringContaining('has been used or has expired') } });
    expect(await households()).toBe(2);

    // Left here it has no job, and nobody is told of anything
    expect(await health()).toEqual(before);
    expect(await everyClock(config)).toHaveLength(1);
    const scheduler = await startScheduler(config, jobs, new Date(), 60_000, 60_000);
    await scheduler.caughtUp;
    scheduler.stop();
    expect(await second().$count(schema.jobRuns, eq(schema.jobRuns.householdId, 2))).toBe(0);
    const { households: shown, needs, invitations } = await dashboard();
    expect(shown.find(({ id }) => id === 2)).toMatchObject({ name: 'Friends', setUp: false, rows: null, jobs: [], removable: true });
    expect(shown.find(({ id }) => id === 1)).toMatchObject({ setUp: true, removable: false });
    expect(needs.map(({ said: text }) => text).join()).not.toContain('Friends');
    expect(invitations).toEqual([]);
    expect(said()).not.toContain(code);
    expect(JSON.stringify(body)).toContain(code);
  });

  it('gives its household to one of two who open it at once', async () => {
    const { code } = await invite();
    const answers = await Promise.all(['kim', 'kai', 'lee'].map((name) => join_(code, name)));
    expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 400, 400]);
    expect(await households()).toBe(2);
    expect(await instanceDb().$count(schema.users, eq(schema.users.role, 'admin'))).toBe(2);
  });

  it('makes nothing once it is taken back or 7 days old', async () => {
    const { code } = await invite();
    const { id } = (await dashboard()).invitations[0]!;
    expect((await call('/api/system/invite/back', { id }, await root())).status).toBe(204);
    expect((await join_(code)).status).toBe(400);
    expect((await call('/api/system/invite/back', { id }, await root())).status).toBe(409);

    const { code: late } = await invite();
    const [row] = await instanceDb().select().from(schema.householdInvitations);
    expect(Math.abs(row!.expiresAt.getTime() - Date.now() - 7 * DAY)).toBeLessThan(60_000);
    await instanceDb().update(schema.householdInvitations).set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await join_(late)).status).toBe(400);
    expect((await dashboard()).invitations).toEqual([]);
    expect([await households(), await instanceDb().$count(schema.users)]).toEqual([1, 2]);
    // The next one sweeps it away
    await invite();
    expect(await instanceDb().$count(schema.householdInvitations)).toBe(1);
  });

  it('stays where the user name is another’s, is none, or the account cannot be made, and then nothing is', async () => {
    const { code } = await invite();
    expect(await join_(code, 'boss')).toMatchObject({ status: 400, body: { error: 'That user name is taken.' } });
    expect((await join_(code, 'x')).status).toBe(400);
    // The library finds the made-up address in use, half way through the transaction
    await instanceDb().update(schema.users).set({ email: 'kim@stralgo.invalid' }).where(eq(schema.users.username, 'boss'));
    expect((await join_(code)).status).toBe(400);
    for (const table of [schema.householdSettings, schema.releaseRegions]) expect(await instanceDb().$count(table)).toBe(0);
    expect([await households(), await instanceDb().$count(schema.householdInvitations)]).toEqual([1, 1]);
    expect((await join_(code, 'lee')).status).toBe(200);
  });

  it('is taken for another country, which the household has as its own', async () => {
    const { status, code } = await invite('Friends', 'FR');
    expect([status, code.length]).toEqual([200, 43]);
    expect((await dashboard()).invitations).toMatchObject([{ name: 'Friends', country: 'FR' }]);
    // The first household may move meanwhile
    await first().insert(schema.householdSettings).values({ region: 'IE' });
    const { status: made, cookie } = await join_(code);
    expect(made).toBe(200);
    expect(await loadSettings(second())).toMatchObject({ region: 'FR', releaseRegions: ['FR'] });
    const asked = (await call('/api/welcome', undefined, cookie)).body as z.infer<typeof welcomeSchema>;
    expect(asked.ask).toMatchObject({ country: 'France' });
    expect((await call('/api/welcome', { shares: true, viewers: ['Alex'], timezone: 'Europe/Paris' }, cookie)).status).toBe(204);

    // And both may change theirs from then on
    const place = async (given: string) => ((await call('/api/settings', undefined, given)).body as { region: string; releaseRegions: string[] });
    expect((await call('/api/settings', { group: 'place', region: 'BE' }, cookie)).status).toBe(204);
    expect(await place(cookie)).toMatchObject({ region: 'BE', releaseRegions: ['BE'] });
    const boss = await sessionCookie('boss');
    expect((await call('/api/settings', { group: 'place', releaseRegions: ['IE', 'GB'] }, boss)).status).toBe(204);
    expect(await place(boss)).toMatchObject({ region: 'IE', releaseRegions: ['IE', 'GB'] });
    expect(await place(cookie)).toMatchObject({ region: 'BE', releaseRegions: ['BE'] });
  });

  it('keeps the system admin in place while it is open, and there is none without one', async () => {
    const { code } = await invite();
    await expect(systemAdmin(['--remove'])).rejects.toThrow('An invitation is open');
    await instanceDb().update(schema.householdInvitations).set({ expiresAt: new Date(Date.now() - 1000) });
    await systemAdmin(['--remove']);
    expect(await instanceDb().$count(schema.householdInvitations)).toBe(0);
    expect([(await call('/join')).status, (await join_(code)).status]).toEqual([404, 404]);
  });

  it('is waited for by --remove, which then finds the household', async () => {
    const { code } = await invite();
    const [answer, removed] = await Promise.allSettled([join_(code), systemAdmin(['--remove'])]);
    expect(answer).toMatchObject({ value: { status: 200 } });
    expect(removed).toMatchObject({ status: 'rejected' });
    expect(await instanceDb().$count(schema.users, eq(schema.users.role, 'system'))).toBe(1);
  });
});

describe('the first page', () => {
  it('comes before every other, and nothing is connected or read without it', async () => {
    const { cookie } = await join_((await invite()).code);
    for (const path of ['/', '/start', '/settings', '/about']) {
      expect((await call(path, undefined, cookie)).response.headers.get('location')).toBe(`/welcome?${new URLSearchParams({ next: path })}`);
    }
    for (const [path, body] of [['/api/session'], ['/api/stremio'], ['/api/stremio/connect', { password }], ['/api/start'], ['/api/leave', {}]] as const) {
      expect([path, (await call(path, body, cookie)).status]).toEqual([path, 401]);
    }
    expect((await call('/welcome', undefined, cookie)).status).toBe(200);
    const asked = (await call('/api/welcome', undefined, cookie)).body as z.infer<typeof welcomeSchema>;
    expect(asked).toMatchObject({ told: false, isAdmin: true, ask: { country: 'United Kingdom', language: 'British English' }, sharing: { on: false, mayTurnOn: true } });

    const refused = async (body: unknown) => Object.keys(((await call('/api/welcome', body, cookie)).body as { errors: object }).errors);
    expect(await refused({ shares: true })).toEqual(['viewers']);
    expect(await refused({ shares: true, viewers: ['Alex'] })).toEqual(['timezone']);
    expect(await refused({ shares: true, viewers: ['Alex'], timezone: 'Mars/Base' })).toEqual(['timezone']);
    expect(await refused({ shares: true, viewers: ['Alex', 'alex'], timezone: 'Europe/Paris' })).toEqual(['viewers']);
    expect(await refused({ shares: true, viewers: [''], timezone: 'Europe/Paris' })).toEqual(['viewers.0']);
    expect(await second().$count(schema.viewers)).toBe(0);

    expect((await call('/api/welcome', { shares: true, viewers: ['Alex', 'Zoë Ó'], timezone: 'Europe/Paris' }, cookie)).status).toBe(204);
    expect(await loadSettings(second())).toMatchObject({
      viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'zoe-o', name: 'Zoë Ó' }],
      timezone: 'Europe/Paris',
      region: 'GB',
      releaseRegions: ['GB'],
      curator: { enabled: false },
      dossierRefresh: { enabled: false },
    });
    expect((await call('/', undefined, cookie)).status).toBe(200);
    // The first name is the caller's own
    expect((await call('/api/session', undefined, cookie)).body).toMatchObject({ viewer: 'alex', isAdmin: true, household: expect.stringMatching(/^[0-9a-f]{16}$/) });
    expect((await call('/api/session', undefined, await sessionCookie('boss'))).body).not.toHaveProperty('household');
    // Sent again, the names stand
    expect((await call('/api/welcome', { viewers: ['Another'], timezone: 'UTC' }, cookie)).status).toBe(204);
    expect((await loadSettings(second())).viewers).toHaveLength(2);
  });

  it('names whoever watches once where two tabs send it', async () => {
    const { cookie } = await join_((await invite()).code);
    const send = () => call('/api/welcome', { shares: true, viewers: ['Alex', 'Sam'], timezone: 'Europe/Paris' }, cookie);
    expect((await Promise.all([send(), send()])).map(({ status }) => status)).toEqual([204, 204]);
    expect(await second().$count(schema.viewers)).toBe(2);
  });

  it('is shown to everybody the household’s admin invites too, who can say no and not yes', async () => {
    const { cookie, db } = await joined();
    const link = (await call('/api/accounts/invite', { viewer: 'sam' }, cookie)).body as { url: string };
    const sam = await call('/api/invite', { code: link.url.split('#')[1], username: 'sam', password });
    expect((await call('/', undefined, sam.cookie)).response.headers.get('location')).toBe('/welcome?next=%2F');
    expect((await call('/api/welcome', undefined, sam.cookie)).body).toMatchObject({ isAdmin: false, ask: null, sharing: { on: true, mayTurnOn: false } });
    expect((await call('/api/welcome', { shares: false }, sam.cookie)).status).toBe(204);
    expect(await db.select({ shares: schema.households.sharesResults }).from(schema.households)).toEqual([{ shares: false }]);
    expect((await call('/', undefined, sam.cookie)).status).toBe(200);
    expect((await call('/api/welcome', { shares: true }, sam.cookie)).status).toBe(403);
    expect((await call('/api/sharing', { on: true }, sam.cookie)).status).toBe(403);
    expect((await call('/api/sharing', { on: true }, cookie)).status).toBe(204);
    // A page to look it up again, and none of it is the first household's
    expect((await call('/welcome', undefined, sam.cookie)).status).toBe(200);
    expect((await call('/welcome', undefined, await sessionCookie('boss'))).status).toBe(404);
  });

  it('stores no result for a no said before connecting, and deletes them at one said later', async () => {
    const { cookie, db } = await joined(false);
    const result = { strategy: 'linear', source: 'test', version: '0123456789ab' } as const;
    const found = { people: [{ viewerId: 1, answers: 120, watches: 10, figures: [] }], tooFew: 0, points: [] };
    expect(await addResult(db, result, found, '2099-01-10')).toBe(false);
    expect(await instanceDb().$count(schema.strategyResults)).toBe(0);
    await call('/api/sharing', { on: true }, cookie);
    expect(await addResult(db, result, found, '2099-01-10')).toBe(true);
    await call('/api/sharing', { on: false }, cookie);
    expect(await instanceDb().$count(schema.strategyResults)).toBe(0);
  });
});

describe('an invited household in the app', () => {
  it('adds people and takes them out, whose answers wait for them', async () => {
    const { cookie, db } = await joined();
    const change = (body: unknown, as = cookie) => call('/api/viewers', body, as);
    expect((await change({ change: 'add', name: 'Kim' })).status).toBe(204);
    expect((await change({ change: 'add', name: 'kim' })).status).toBe(409);
    expect((await change({ change: 'add', name: '' })).body).toEqual({ error: 'The name must not be empty.' });
    const ids = async () => (await db.select().from(schema.viewers).orderBy(schema.viewers.id)).map(({ id, slug, active }) => [id, slug, active]);
    const [, , [kim]] = (await ids()) as [unknown, unknown, [number]];
    await call('/api/accounts/invite', { viewer: 'kim' }, cookie);
    expect((await change({ change: 'remove', slug: 'kim' })).status).toBe(204);
    expect(await db.$count(schema.invites)).toBe(0);
    expect((await loadSettings(db)).viewers.map(({ slug }) => slug)).toEqual(['alex', 'sam']);
    expect((await change({ change: 'add', name: 'Kim' })).status).toBe(204);
    expect((await ids()).at(-1)).toEqual([kim, 'kim', true]);
    for (const slug of ['kim', 'sam']) await change({ change: 'remove', slug });
    expect((await change({ change: 'remove', slug: 'alex' })).body).toMatchObject({ error: expect.stringContaining('Somebody has to stay') });
    for (let n = 0; n < 7; n += 1) await change({ change: 'add', name: `Person ${n}` });
    expect((await change({ change: 'add', name: 'One more' })).body).toEqual({ error: 'There can be 8 people at most.' });
    // The file names the first household's
    expect((await change({ change: 'add', name: 'Kim' }, await sessionCookie('boss'))).status).toBe(409);
    expect(await first().$count(schema.viewers)).toBe(1);
  });

  it.each([
    ['Alex', [], 'alex'],
    ['Alex', ['alex'], 'alex-2'],
    ['Us', [], 'viewer'],
    ['Élodie & Co.', [], 'elodie-co'],
    ['さくら', ['viewer'], 'viewer-2'],
  ])('gives %s, beside %j, the slug %s', (name, taken, slug) => {
    expect(slugOf(name, new Set(taken))).toBe(slug);
  });

  it('shows the address of its addon once, which serves it, and a new one replaces it', async () => {
    const { cookie } = await joined();
    const start = async () => (await call('/api/start', undefined, cookie)).body as z.infer<typeof startSchema>;
    expect((await start()).addon).toEqual({ made: false });
    const both = await Promise.all([1, 2].map(() => call('/api/start/addon', { again: false }, cookie)));
    expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409]);
    const { url } = both.find(({ status }) => status === 200)!.body as { url: string };
    expect((await start()).addon).toEqual({ made: true });
    const path = new URL(url).pathname;
    expect(path).toMatch(/^\/[0-9a-f]{64}\/manifest\.json$/);
    expect(await (await call(path)).response.text()).toContain('For Sam');
    const { rows } = await instanceDb().execute<{ held: string }>(sql`select h::text as held from households h where id = 2`);
    expect(rows[0]!.held).not.toContain(path.split('/')[1]);

    const next = (await call('/api/start/addon', { again: true }, cookie)).body as { url: string };
    expect([(await call(path)).status, (await call(new URL(next.url).pathname)).status]).toEqual([404, 200]);
    expect(said()).not.toContain(path.split('/')[1]);
    expect((await call('/api/start', undefined, await sessionCookie('boss'))).body).toMatchObject({ addon: null });
  });

  it('never tells its admin or the system admin the address of the first household’s', async () => {
    const { cookie } = await joined();
    for (const again of [false, false, true]) {
      const { response } = await call('/api/start/addon', { again }, cookie);
      expect(await response.text()).not.toContain(token);
    }
    const refused = await call('/api/start/addon', { again: false }, await root());
    expect([refused.status, await refused.response.text()]).toEqual([401, '']);
    expect((await call('/api/start/addon', { again: true }, await sessionCookie('boss'))).body).toEqual({ url: `http://localhost/${token}/manifest.json` });
    expect(said()).not.toContain(token);
  });

  it('makes no rows before Stremio is connected, and says so', async () => {
    const { cookie, db } = await joined();
    expect((await call('/api/start/apply', {}, cookie)).status).toBe(409);
    await jobs.rebuild!([], db);
    expect(await db.$count(schema.recommendationRuns)).toBe(0);
    expect(await db.$count(schema.jobRuns, eq(schema.jobRuns.householdId, 2))).toBe(0);
    await saveConnection(db, 'a key');
    expect((await call('/api/start/apply', {}, cookie)).status).toBe(204);
  });
});

/** Every file of a ZIP, read by its index, with its checksum checked. */
function unzip(file: Buffer): Map<string, string> {
  const end = file.length - 22;
  expect(file.readUInt32LE(end)).toBe(0x06054b50);
  const files = new Map<string, string>();
  let at = file.readUInt32LE(end + 16);
  for (let left = file.readUInt16LE(end + 10); left > 0; left -= 1) {
    expect(file.readUInt32LE(at)).toBe(0x02014b50);
    const [crc, packed, size, name] = [file.readUInt32LE(at + 16), file.readUInt32LE(at + 20), file.readUInt32LE(at + 24), file.readUInt16LE(at + 28)];
    const local = file.readUInt32LE(at + 42);
    expect(file.readUInt32LE(local)).toBe(0x04034b50);
    const from = local + 30 + file.readUInt16LE(local + 26);
    const data = inflateRawSync(file.subarray(from, from + packed));
    expect([data.length, crc32(data)]).toEqual([size, crc]);
    files.set(file.subarray(at + 46, at + 46 + name).toString(), data.toString());
    at += 46 + name;
  }
  return files;
}

describe('with two households that have a row in every table', () => {
  let ours: Awaited<ReturnType<typeof seedEverything>>;
  let cookie: string;
  let minutes = 0;
  beforeEach(async () => {
    // The limit on passwords counts over every test: two minutes pass between two
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + (minutes += 2) * 60_000 });
    await instanceDb().delete(schema.users).where(eq(schema.users.username, 'boss'));
    await instanceDb().delete(schema.viewers);
    await seedShared();
    await seedEverything(first(), 'quokkaleaf', 2);
    ours = await seedEverything(second(), 'zebrafern', 1);
    cookie = await sessionCookie(ours.admin);
  });

  /** All that is nobody's or everybody's, by how much there is of it. */
  async function shared() {
    const mine = new Set([...(await householdTables()), 'households', 'sessions', 'credentials', 'job_run_counts']);
    const { rows } = await instanceDb().execute<{ name: string }>(sql`select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1`);
    const counts: Record<string, number> = {};
    for (const { name } of rows) {
      if (mine.has(name)) continue;
      counts[name] = Number((await instanceDb().execute<{ count: string }>(sql`select count(*) as count from ${sql.identifier(name)}`)).rows[0]!.count);
    }
    return counts;
  }

  it('leaves nothing of the one that goes, and the other, the titles and what is shared as they were', async () => {
    const replies = join(work, 'replies');
    for (const id of [ours.testId, 99]) mkdirSync(join(replies, `test-${id}`), { recursive: true });
    await instanceDb().insert(schema.titleEmbeddings).values(
      SHARED_TITLES.map((titleId) => ({ titleId, modelId: schema.currentModel.id, documentHash: titleId, embedding: Array.from({ length: schema.currentModel.dimension }, () => 1) })),
    );
    await instanceDb().insert(schema.jobRuns).values({ jobName: 'ratings', householdId: null, outcome: 'succeeded', finishedAt: new Date() });
    await instanceDb().execute(sql`update households set token_hash = encode(sha256(${'b'.repeat(64)}::bytea), 'hex') where id = 2`);
    expect((await call(`/${'b'.repeat(64)}/manifest.json`)).status).toBe(200);
    const [before, others] = [await shared(), await everythingOf(1)];
    const nobodys = () => instanceDb().$count(schema.jobRuns, sql`household_id is null`);
    const own = await nobodys();

    expect((await call('/api/leave', { name: 'First household', password }, cookie)).status).toBe(409);
    expect((await call('/api/leave', { name: 'Second household', password: 'not the password' }, cookie)).status).toBe(403);
    expect(Object.keys(await everythingOf(2)).length).toBeGreaterThan(80);
    const gone = await call('/api/leave', { name: ' Second household ', password }, cookie);
    expect(gone).toMatchObject({ status: 200, body: { next: '/sign-in?left' } });
    expect(gone.response.headers.getSetCookie().join()).toMatch(/session_token=;/);

    expect(await everythingOf(2)).toEqual({});
    expect(await instanceDb().$count(schema.households, eq(schema.households.id, 2))).toBe(0);
    for (const table of [schema.sessions, schema.credentials]) {
      expect(await instanceDb().$count(table, sql`user_id in (${ours.userId}, ${ours.memberId})`)).toBe(0);
    }
    expect(await instanceDb().$count(schema.jobRunCounts)).toBe(1);
    expect(await everythingOf(1)).toEqual(others);
    expect(await shared()).toEqual(before);
    expect(await nobodys()).toBe(own);
    expect(readdirSync(replies)).toEqual([]);
    expect((await call(`/${'b'.repeat(64)}/manifest.json`)).status).toBe(404);
    expect((await call('/api/session', undefined, cookie)).status).toBe(401);
    expect(said()).not.toContain('zebrafern');
    expect(await removeHousehold(2)).toBe('none');
  });

  it('can be removed by the system admin too, who types its name and sees nothing', async () => {
    const remove = async (body: object) => call('/api/system/remove', { household: 2, name: 'Second household', password, ...body }, await root());
    expect((await remove({ household: 1, name: 'First household' })).status).toBe(404);
    expect((await remove({ name: 'second' })).status).toBe(409);
    expect((await remove({ password: 'x' })).status).toBe(403);
    expect((await remove({})).status).toBe(204);
    expect(await everythingOf(2)).toEqual({});
  });

  it.each([
    ['The others’ home', "The others' home", true],
    ['“Ours”', '"Ours"', true],
    [' Kim  and Lee ', 'Kim and  Lee', true],
    ['ours', 'Ours', false],
    ['', 'Ours', false],
  ])('takes %j for the name %j: %s', (typed, name, same) => {
    expect(isItsName(typed, name)).toBe(same);
  });

  it('never removes the first', async () => {
    await expect(leave(1)).rejects.toThrow('The first household cannot be removed');
    expect((await call('/api/leave', { name: 'First household', password }, await sessionCookie('quokkaleaf_admin'))).status).toBe(404);
    await expect(instanceDb().execute(sql`update households set leaving_in = pg_current_xact_id() where id = 1`)).rejects.toMatchObject({ cause: { code: '23514' } });
  });

  const GUARDED = ['library_snapshots', 'impressions', 'curator_trace_results', 'verdicts', 'version_verdicts', 'stremio_rewrites', 'learner_read_answers', 'taste_dossiers'];

  it('lets a guarded row go in the transaction that removes its household, and in no other', async () => {
    const refused = { cause: { code: expect.stringMatching(/^(23001|P0001)$/) } };
    for (const name of GUARDED) {
      const table = sql.identifier(name);
      for (const db of [first(), second(), instanceDb()]) await expect(db.execute(sql`delete from ${table}`), name).rejects.toMatchObject(refused);
      // While one leaves, the other's rows stay guarded, and no row may be changed
      const undone = new Error('undone');
      const attempt = (statement: ReturnType<typeof sql>) =>
        instanceDb().transaction(async (tx) => {
          await tx.execute(sql`update households set leaving_in = pg_current_xact_id() where id = 2`);
          await tx.execute(statement);
          throw undone;
        });
      await expect(attempt(sql`delete from ${table} where household_id = 1`), name).rejects.toMatchObject(refused);
      await expect(attempt(sql`update ${table} set household_id = household_id where household_id = 2`), name).rejects.toMatchObject(refused);
      await expect(attempt(sql`delete from ${table} where household_id = 2`), name).rejects.toBe(undone);
    }
    // A mark that is not followed by the removal undoes the whole
    await expect(
      instanceDb().transaction(async (tx) => {
        await tx.execute(sql`update households set leaving_in = pg_current_xact_id() where id = 2`);
        await tx.execute(sql`delete from verdicts where household_id = 2`);
      }),
    ).rejects.toMatchObject({ cause: { code: '23001' } });
    // Nor does taking the mark off again keep what went under it
    await expect(
      instanceDb().transaction(async (tx) => {
        await tx.execute(sql`update households set leaving_in = pg_current_xact_id() where id = 2`);
        await tx.execute(sql`delete from verdicts where household_id = 2`);
        await tx.execute(sql`update households set leaving_in = null where id = 2`);
      }),
    ).rejects.toMatchObject({ cause: { code: '23001' } });
    // Nor does that of another transaction serve
    await expect(instanceDb().execute(sql`update households set leaving_in = '1'::xid8 where id = 2`)).rejects.toMatchObject({ cause: { code: '23001' } });
    expect(await second().$count(schema.verdicts)).toBe(1);
  });

  it('gives no household’s role a way to say that it leaves', async () => {
    const denied = { cause: { code: '42501' } };
    for (const db of [first(), second()]) {
      for (const statement of [
        sql`update households set leaving_in = pg_current_xact_id()`,
        sql`insert into households (id, name, month_usd, leaving_in) values (7, 'x', 1, pg_current_xact_id())`,
        sql`delete from households`,
        sql`alter table verdicts disable trigger user`,
        sql`set session_replication_role = replica`,
        sql`create or replace function public.is_leaving(household integer) returns boolean language sql as 'select true'`,
      ]) {
        await expect(db.execute(statement)).rejects.toMatchObject(denied);
      }
    }
    await expect(systemDb().execute(sql`update system_households set leaving_in = pg_current_xact_id()`)).rejects.toThrow();
  });

  it('waits for what is being written, and lets nothing in after it', async () => {
    const begun = Promise.withResolvers<void>();
    const goOn = Promise.withResolvers<void>();
    // A job in the middle of its transaction
    const writing = second().transaction(async (tx) => {
      await tx.insert(schema.pickedTitles).values({ titleId: SHARED_TITLES[3] });
      begun.resolve();
      await goOn.promise;
    });
    await begun.promise;
    const removing = removeHousehold(2);
    // One that comes while it waits goes with the rest
    await new Promise((resolve) => setTimeout(resolve, 200));
    await instanceDb().insert(schema.dismissals).values({ titleId: SHARED_TITLES[0], householdId: 2 });
    expect(await instanceDb().$count(schema.households)).toBe(2);
    goOn.resolve();
    await writing;
    expect(await removing).toBe('removed');
    await expect(instanceDb().insert(schema.dismissals).values({ titleId: SHARED_TITLES[0], householdId: 2 })).rejects.toMatchObject({ cause: { code: '23503' } });
    expect(await everythingOf(2)).toEqual({});
  });

  it('goes through where a run of its jobs ends meanwhile', async () => {
    const runs = second();
    const [run] = await runs.insert(schema.jobRuns).values({ jobName: 'sync', householdId: 2 }).returning({ id: schema.jobRuns.id });
    const held = Promise.withResolvers<void>();
    const goOn = Promise.withResolvers<void>();
    // Holds the removal up between the counts of the runs and the runs
    const holding = instanceDb().transaction(async (tx) => {
      await tx.select().from(schema.homeRows).where(eq(schema.homeRows.householdId, 2)).for('update');
      held.resolve();
      await goOn.promise;
    });
    await held.promise;
    const removing = removeHousehold(2);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const ending = runs.insert(schema.jobRunCounts).values({ jobRunId: run!.id, counter: schema.jobRunCounter.enumValues[0], value: 1 }).catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 200));
    goOn.resolve();
    await holding;
    expect(await removing).toBe('removed');
    expect(await ending).toMatchObject({ cause: { code: '23503' } });
    expect(await everythingOf(2)).toEqual({});
  });

  it('gives up where that takes too long, with nothing changed', { timeout: 20_000 }, async () => {
    const before = await everythingOf(2);
    const goOn = Promise.withResolvers<void>();
    const writing = second()
      .transaction(async (tx) => {
        await tx.insert(schema.pickedTitles).values({ titleId: SHARED_TITLES[3] });
        await goOn.promise;
        throw new Error('undone');
      })
      .catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await call('/api/leave', { name: 'Second household', password }, cookie)).toMatchObject({ status: 409, body: { error: expect.stringContaining('Try again in a minute') } });
    goOn.resolve();
    await writing;
    const after = await everythingOf(2);
    // The password check renews the session
    for (const held of [before, after]) delete held.sessions;
    expect(after).toEqual(before);
  });

  it('ends a job that runs for it with nothing stored, and the scheduler lets go of it', async () => {
    const reached = Promise.withResolvers<void>();
    const goOn = Promise.withResolvers<void>();
    const scheduler = await startScheduler(
      config,
      {
        ...Object.fromEntries(Object.keys(jobs).map((name) => [name, async () => {}])),
        // As the curator does: booked, then a call that is out, then its cost and what it brought
        bring: async (_args, db) => {
          reached.resolve();
          await goOn.promise;
          await db.insert(schema.curatorRuns).values({ startedAt: new Date(), finishedAt: new Date(), status: 'succeeded', raw: 'paid for' });
        },
      },
      new Date(),
      50,
      50,
    );
    await second().update(schema.jobRequests).set({ notBefore: null });
    await reached.promise;
    expect(await leave(2)).toBe('removed');
    goOn.resolve();
    await vi.waitFor(() => expect(said()).toContain("a page's job failed"));
    scheduler.stop();
    expect(await everythingOf(2)).toEqual({});
    expect(said()).not.toContain('paid for');
    // A removed household's connection can be asked for again, and finds no household
    expect(await householdDb(2).$count(schema.households)).toBe(0);
  });

  it('gives its admin a copy of everything, with nothing of the other and nothing that opens a door', async () => {
    const ask = (as: string, secret = password) => call('/api/leave/export', { password: secret }, as);
    expect((await ask(cookie, 'not the password')).status).toBe(403);
    expect((await ask(await sessionCookie('zebrafern_member'))).status).toBe(403);
    const { response } = await ask(cookie);
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="stralgo-\d{4}-\d{2}-\d{2}\.zip"$/);
    const files = unzip(Buffer.from(await response.arrayBuffer()));

    const wanted = (await householdTables()).filter((name) => !LEFT_OUT.includes(name)).map((name) => `${name}.csv`);
    expect([...files.keys()].toSorted()).toEqual(
      ['READ ME.txt', 'household.csv', 'job_run_counts.csv', ...wanted, ...['companies', 'keywords', 'networks', 'people', 'titles'].map((name) => `names/${name}.csv`)].toSorted(),
    );
    const all = [...files.values()].join('\n');
    expect(all).not.toMatch(/quokkaleaf|First household|Own of 1/);
    expect(files.get('title_opinions.csv')).toMatch(/^title_id,viewer_id,[\s\S]*tt8800001,\d+,loved/);
    expect(files.get('taste_dossiers.csv')).toContain('zebrafern dossier');
    expect(files.get('library_snapshots.csv')!.trim().split('\r\n')).toHaveLength(4);
    expect(files.get('household_settings.csv')).toContain('zebrafern row');
    expect(files.get('concept_tastes.csv')).toContain('horror');
    expect(files.get('names/titles.csv')).toContain('tt8800001,Shared 0,movie');
    expect(files.get('household.csv')).toMatch(/^name,created_at,month_usd,shares_results\r\nSecond household,/);
    // What is in the tables that are left out
    for (const secret of ['zebrafern-invite', 'zebrafern-token', 'push.invalid', '\\x']) expect(all).not.toContain(secret);
  });

  it('has no column in a copy that could hold a secret, whatever a later table adds', async () => {
    const { rows } = await instanceDb().execute<{ name: string; kind: string }>(sql`
      select c.relname || '.' || a.attname as name, format_type(a.atttypid, null) as kind from pg_class c
      join pg_attribute h on h.attrelid = c.oid and h.attname = 'household_id' join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'`);
    const doubtful = rows
      .filter(({ name }) => !LEFT_OUT.includes(name.split('.')[0]!))
      .filter(({ name, kind }) => kind === 'bytea' || /hash|secret|cipher|nonce|password|endpoint|credential|_token\b|\.token|auth|(^|_)code/.test(name));
    expect(doubtful).toEqual([]);
  });
});
