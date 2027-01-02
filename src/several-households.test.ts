// SPEC §10.3 to §10.5 (D83): a second household, made by the command, beside the first. What one route or job tells of the
// other is in `auth/two-households.test.ts`; here is what the two share and what each has of its own
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './addon/app.js';
import { authSecret, createAccount, password, sessionCookie } from './auth/test-session.js';
import { configSchema } from './config.js';
import { addDossierVersion } from './db/dossiers.js';
import { bookCost, householdMoney, settleCost } from './db/costs.js';
import { assertSameCountries, listHouseholds } from './db/households.js';
import { householdDb, type HouseholdDb, instanceDb } from './db/index.js';
import { requestJob } from './db/job-requests.js';
import { writeOpinion } from './db/opinions.js';
import { addPick, readPicked } from './db/picks.js';
import * as schema from './db/schema/index.js';
import { saveChoice } from './db/ai-settings.js';
import { loadSettings } from './db/settings.js';
import { readConnection, saveConnection } from './db/stremio-connection.js';
import { useTestDb } from './db/test-db.js';
import { ensureViewers } from './db/viewers.js';
import { categories } from './jobs/categories.js';
import { dossierRefresh } from './jobs/dossier-refresh.js';
import { embed } from './jobs/embed.js';
import { enrich } from './jobs/enrich.js';
import { expand } from './jobs/expand.js';
import { household } from './jobs/household.js';
import { curatorCompare } from './jobs/curator-compare.js';
import { sweepReplies } from './jobs/learner-replies.js';
import { jobs as registry } from './jobs/registry.js';
import { sync } from './jobs/sync.js';
import { everyClock, holdOver, schedule, startScheduler } from './schedule.js';
import { libraryItemSchema } from './sources/stremio.js';
import { standIn } from './sources/test-category-api.js';

const first = useTestDb();
const token = 'a'.repeat(64);
const config = configSchema.parse({
  viewers: [
    { slug: 'alex', name: 'Alex' },
    { slug: 'sam', name: 'Sam' },
  ],
  region: 'GB',
  releaseRegions: ['GB', 'US'],
  timezone: 'Europe/London',
});

let said: string[];
beforeEach(async () => {
  said = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => void said.push(args.join(' ')));
  }
  const path = join(mkdtempSync(join(tmpdir(), 'stralgo-several-')), 'config.json');
  writeFileSync(path, JSON.stringify(config));
  vi.stubEnv('CONFIG_PATH', path);
  vi.stubEnv('AUTH_SECRET', authSecret);
  vi.stubEnv('ADDON_TOKEN', token);
  vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 404 })));
  await ensureViewers(first, config);
  await createAccount('boss', 'admin');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ADD = ['add', '--name', 'The others', '--viewer', 'alex=Alex', '--timezone', 'Europe/Paris', '--admin', 'others'];
const tokenSaid = () => /\/([0-9a-f]{64})\/manifest\.json/.exec(said.join('\n'))![1]!;

/** The second household, as the command makes it. Its viewer has the slug of one of the first's. */
async function second(...more: string[]): Promise<{ db: HouseholdDb; id: number; token: string }> {
  await household([...ADD, ...more], async () => password);
  const { id } = (await listHouseholds()).at(-1)!;
  // Its admin has seen the page on what is kept
  await instanceDb().update(schema.users).set({ toldAt: new Date() }).where(eq(schema.users.householdId, id));
  return { db: householdDb(id), id, token: tokenSaid() };
}
const households = async () => (await listHouseholds()).length;
const app = () => createApp({ token, config, authSecret });

describe('the command', () => {
  it('makes a household with what it needs, whose admin can sign in, and stores the hash of its token alone', async () => {
    const { db, id, token: theirs } = await second();
    expect(await loadSettings(db)).toMatchObject({
      viewers: [{ slug: 'alex', name: 'Alex' }],
      region: 'GB',
      releaseRegions: ['GB', 'US'],
      timezone: 'Europe/Paris',
      curator: { enabled: false },
      dossierRefresh: { enabled: false },
    });
    expect(await db.select().from(schema.households)).toMatchObject([{ id, name: 'The others', monthUsd: 25 }]);
    const { rows } = await instanceDb().execute<{ held: string }>(sql`select h::text as held from households h where id = ${id}`);
    expect(rows[0]!.held).not.toContain(theirs);

    const cookie = await sessionCookie('others');
    const page = await app().request('/api/settings', { headers: { cookie } });
    expect(await page.json()).toMatchObject({ viewers: [{ slug: 'alex' }], limits: null, recheck: null });
  });

  it.each([
    ['another region, and names the ticket it needs', [...ADD, '--region', 'FR'], /T150/],
    ['other release regions', [...ADD, '--release-regions', 'GB,FR'], /T150/],
    ['a time zone that is none', ADD.with(6, 'Mars/Base'), /time zone/],
    ['two viewers of one slug', [...ADD, '--viewer', 'alex=Another'], /duplicate slug/],
    ['the slug of the shared rows', [...ADD, '--viewer', 'us=Us'], /reserved/],
    ['a user name that another household has', ADD.with(8, 'boss'), /taken/],
    ['a word it does not know', ['remove', '2'], /Usage/],
  ])('refuses %s, and makes nothing', async (_case, args, why) => {
    await expect(household(args, async () => password)).rejects.toThrow(why);
    expect(await households()).toBe(1);
    expect(await instanceDb().$count(schema.users)).toBe(1);
  });

  it('makes nothing where the password is too short or the account cannot be made', async () => {
    await expect(household(ADD, async () => 'short')).rejects.toThrow('nothing was made');
    await instanceDb().update(schema.users).set({ email: 'others@stralgo.invalid' });
    await expect(household(ADD, async () => password)).rejects.toThrow('could not be made');
    expect(await households()).toBe(1);
    expect(await instanceDb().$count(schema.viewers)).toBe(2);
  });

  it('waits for the first household’s admin, whose page the first account closes', async () => {
    await instanceDb().delete(schema.users);
    await expect(household(ADD, async () => password)).rejects.toThrow('no admin yet');
    expect(await households()).toBe(1);
  });

  it('stops a server whose config.json has another country than the households have', async () => {
    const abroad = { ...config, region: 'FR', releaseRegions: ['FR'] };
    await expect(assertSameCountries(abroad)).resolves.toBeUndefined();
    await second();
    await expect(assertSameCountries({ ...config, releaseRegions: ['US', 'GB'] })).resolves.toBeUndefined();
    await expect(assertSameCountries(abroad)).rejects.toThrow('region and releaseRegions are now FR; FR, and those of the other households GB; GB, US');
    // What was saved in the app counts, and not the file
    await first.insert(schema.householdSettings).values({ region: 'GB' });
    await first.insert(schema.releaseRegions).values(['GB', 'US'].map((region, position) => ({ region, position })));
    await expect(assertSameCountries(abroad)).resolves.toBeUndefined();
  });

  it('sets a limit and a token for an invited household, and neither for the first', async () => {
    const { db, id, token: old } = await second('--limit', '7.5');
    expect((await householdMoney(db, 'UTC', new Date())).limit).toBe(7.5);
    await household(['limit', String(id), '0']);
    expect((await householdMoney(db, 'UTC', new Date())).limit).toBe(0);
    await expect(household(['limit', '1', '5'])).rejects.toThrow('no limit');
    await expect(household(['limit', '99', '5'])).rejects.toThrow('no household 99');
    await expect(household(['token', '1'])).rejects.toThrow('ADDON_TOKEN');

    said.length = 0;
    await household(['token', String(id)]);
    const now = tokenSaid();
    expect(now).not.toBe(old);
    expect((await app().request(`/${old}/manifest.json`)).status).toBe(404);
    expect((await app().request(`/${now}/manifest.json`)).status).toBe(200);
  });
});

const FILM = (n: number) => `tt99${String(n).padStart(5, '0')}`;
const addFilms = (...numbers: number[]) =>
  instanceDb().insert(schema.titles).values(numbers.map((n) => ({ imdbId: FILM(n), name: `Film ${n}`, type: 'movie' as const, tmdbId: n })));

async function addRow(db: HouseholdDb, titleId: string, rowId: string, createdAt = new Date()) {
  const [run] = await db.insert(schema.recommendationRuns).values({ engine: 'x', outcome: 'succeeded', createdAt }).returning();
  await db.insert(schema.recommendationItems).values({ runId: run!.id, rowId, rank: 1, titleId, reason: `For ${db.household}` });
}

describe('the addon', () => {
  it('gives each token its own manifest and rows, and counts what it shows and hears for that household', async () => {
    const { db, token: theirs } = await second();
    await addFilms(1, 2);
    await addRow(first, FILM(1), 'for-alex-movie');
    await addRow(db, FILM(2), 'for-alex-movie');
    await db.update(schema.householdSettings).set({ rowSingle: 'Only mine' });

    const get = async (path: string) => (await app().request(path)).json() as Promise<{ catalogs?: { name: string }[]; metas?: { id: string }[] }>;
    const names = async (of: string) => (await get(`/${of}/manifest.json`)).catalogs!.map(({ name }) => name);
    expect(await names(token)).toContain('For Sam');
    expect(await names(token)).not.toContain('Only mine');
    expect(await names(theirs)).toContain('Only mine');
    expect((await names(theirs)).join()).not.toMatch(/Sam|For Us/);
    const row = async (of: string) => (await get(`/${of}/catalog/movie/for-alex-movie.json`)).metas!.map(({ id }) => id);
    expect(await row(token)).toEqual([FILM(1)]);
    expect(await row(theirs)).toEqual([FILM(2)]);
    expect((await app().request(`/${theirs}/player/movie/${FILM(2)}/action=start&currentTime=1&duration=100.json`)).status).toBe(200);

    await vi.waitFor(async () => expect(await db.$count(schema.playerEventCounts)).toBe(1));
    expect(await first.$count(schema.playerEventCounts)).toBe(0);
    await vi.waitFor(async () => {
      expect(await first.select({ id: schema.impressions.titleId }).from(schema.impressions)).toEqual([{ id: FILM(1) }]);
      expect(await db.select({ id: schema.impressions.titleId }).from(schema.impressions)).toEqual([{ id: FILM(2) }]);
    });
  });

  it('answers a wrong token and that of a household that left alike, with an empty 404', async () => {
    const { id, token: theirs } = await second();
    const answer = async (of: string, path = 'manifest.json') => {
      const reply = await app().request(`/${of}/${path}`);
      return [reply.status, await reply.text(), [...reply.headers]];
    };
    expect((await answer(theirs))[0]).toBe(200);
    for (const table of [schema.credentials, schema.users, schema.viewers, schema.householdSettings, schema.releaseRegions] as const) {
      if (table === schema.credentials) await instanceDb().execute(sql`delete from credentials where user_id in (select id from users where household_id = ${id})`);
      else await instanceDb().delete(table).where(eq((table as typeof schema.users).householdId, id));
    }
    await instanceDb().delete(schema.households).where(eq(schema.households.id, id));
    for (const path of ['manifest.json', 'catalog/movie/picked.json', 'player/movie/tt1/action=start&currentTime=1&duration=2.json']) {
      const gone = await answer(theirs, path);
      expect(gone).toEqual([404, '', expect.any(Array)]);
      for (const wrong of ['b'.repeat(64), theirs.toUpperCase(), 'short']) expect(await answer(wrong, path)).toEqual(gone);
    }
  });

  it('writes no household’s token to the log', async () => {
    const { token: theirs } = await second();
    said.length = 0;
    await app().request(`/${theirs}/manifest.json`);
    await app().request(`/${theirs}/catalog/movie/for-alex-movie.json?x=${theirs}`);
    await app().request(`/${token}/catalog/movie/${theirs}.json`);
    await app().request(`/${theirs}/catalog/movie/${token}.json`);
    await app().request(`/x/${theirs}/manifest.json`);
    await app().request(`/${theirs}/admin/rows`);
    await app().request(`/${theirs.slice(1)}/manifest.json`);
    const log = said.join('\n');
    for (const secret of [token, theirs, theirs.slice(1)]) expect(log).not.toContain(secret);
    expect(log).toContain('GET /<token>/catalog/movie/for-alex-movie.json 200');
    expect(log).toContain('GET /<token>/<omitted>');
    expect(log).toContain('GET <rejected> 404');
  });
});

it('keeps a Stremio key to its household: one put beside another cannot be read', async () => {
  const { db, id } = await second();
  await saveConnection(first, 'first key');
  await saveConnection(db, 'their key');
  expect((await readConnection(first))!.key).toBe('first key');
  expect((await readConnection(db))!.key).toBe('their key');
  await first.delete(schema.stremioConnection);
  await instanceDb().update(schema.stremioConnection).set({ householdId: 1 }).where(eq(schema.stremioConnection.householdId, id));
  expect((await readConnection(first))!.key).toBeNull();
});

describe('the scheduler', () => {
  const NOW = new Date('2026-12-23T10:00:00Z');
  const LONG_AGO = new Date('2026-01-01T00:00:00Z');
  const OWN = ['sync', 'enrich', 'expand tmdb_related', 'outside', 'embed', 'rebuild'];
  const OF_ALL = ['ratings', 'imdb-genres', 'expand tmdb_discover tmdb_trending people', 'embed', 'backup'];
  let ran: string[];
  beforeEach(() => {
    ran = [];
  });
  const fakes = (fails: (job: string, db: HouseholdDb) => boolean = () => false) =>
    Object.fromEntries(
      Object.keys(registry).map((name) => [
        name,
        async (args: string[], db: HouseholdDb) => {
          ran.push(`${db.household}: ${[name, ...args].join(' ')}`);
          if (fails(name, db)) throw new Error('Session does not exist');
        },
      ]),
    );
  const start = async (jobs = fakes()) => {
    const scheduler = await startScheduler(config, jobs, NOW);
    await scheduler.caughtUp;
    scheduler.stop();
  };
  const of = (household: number) => ran.flatMap((entry) => (entry.startsWith(`${household}: `) ? [entry.slice(`${household}: `.length)] : []));

  it('runs each household’s chains for it, and the instance’s once', async () => {
    const { db, id } = await second();
    await saveConnection(db, 'their key', LONG_AGO);
    await start();
    expect(of(id)).toEqual(OWN);
    expect(of(1).toSorted()).toEqual([...OWN, ...OF_ALL].toSorted());
  });

  it.each([1, 2])('runs the other’s chain to its end where that of household %i is refused its library', async (failing) => {
    const { db, id } = await second();
    await saveConnection(db, 'their key', LONG_AGO);
    const [broken, well] = failing === 1 ? [1, id] : [id, 1];
    await start(fakes((job, { household: whose }) => whose === broken && ['sync', 'rebuild'].includes(job)));
    expect(of(broken)).not.toContain('enrich');
    for (const job of OWN) expect(of(well)).toContain(job);
  });

  it('goes on with the others where the settings of one cannot be read', async () => {
    const { db, id } = await second();
    await saveConnection(db, 'their key', LONG_AGO);
    await db.update(schema.householdSettings).set({ region: null });
    await start();
    expect(of(id)).toEqual([]);
    expect(of(1)).toContain('rebuild');
    expect(said.join('\n')).toContain(`cannot read the settings of household ${id}`);
  });

  it('asks of each household alone whether a chain was missed', async () => {
    const { db, id } = await second();
    await saveConnection(db, 'their key', LONG_AGO);
    for (const jobName of OWN) await first.insert(schema.jobRuns).values({ jobName, startedAt: NOW, finishedAt: NOW, outcome: 'succeeded' });
    await start();
    expect(of(id)).toEqual(OWN);
    expect(of(1)).not.toContain('sync');
  });

  it('has nothing due, missed or failed for one whose Stremio is not connected, and makes up nothing from before it was', async () => {
    const { db, id } = await second();
    await start();
    expect(of(id)).toEqual([]);
    const cookie = await sessionCookie('others');
    const status = await (await app().request('/api/status', { headers: { cookie } })).json();
    expect(status).toMatchObject({ jobs: [], backups: null });
    await saveConnection(db, 'their key', new Date('2026-12-23T09:30:00Z'));
    await start();
    expect(of(id)).toEqual([]);
    expect(await (await app().request('/api/status', { headers: { cookie } })).json()).toMatchObject({
      jobs: expect.arrayContaining([expect.objectContaining({ id: 'sync', due: expect.any(String) })]),
    });
  });

  it('takes up a household that came while it ran, at its own time in its own time zone', async () => {
    const realTimeout = setTimeout;
    const pause = (ms: number) => new Promise((resolve) => realTimeout(resolve, ms));
    // Nothing is missed by the first household, so only the clock starts a chain
    for (const jobName of schedule.flatMap(({ jobs }) => jobs)) {
      await first.insert(schema.jobRuns).values({ jobName, startedAt: new Date('2026-12-23T22:59:57Z'), finishedAt: NOW, outcome: 'succeeded' });
    }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: new Date('2026-12-23T22:59:00Z') });
    const scheduler = await startScheduler({ ...config, schedule: { rebuild: '00:00' } }, fakes(), new Date(), 5_000, 60_000);
    try {
      const { db, id } = await second();
      await saveConnection(db, 'their key');
      await db.insert(schema.jobTimes).values({ job: 'rebuild', at: '00:00' });
      await vi.advanceTimersByTimeAsync(6_000);
      await pause(300);
      // Midnight in Paris, and 23:00 in London
      await vi.advanceTimersByTimeAsync(60_000);
      await pause(300);
      expect(ran).toEqual([`${id}: rebuild`]);
      await vi.advanceTimersByTimeAsync(3_600_000);
      await pause(300);
      expect(of(1)).toEqual(['rebuild']);
    } finally {
      scheduler.stop();
    }
  });

  it('holds what a page asked for back before the chains of each', async () => {
    const { db } = await second();
    // 05:10 in London, 06:10 in Paris
    const at = new Date('2026-12-23T04:20:00Z');
    expect(holdOver(await everyClock(config), at)).toBe('none');
    await saveConnection(db, 'their key');
    await db.insert(schema.jobTimes).values({ job: 'sync', at: '05:45' });
    expect(holdOver(await everyClock(config), at)).toBe('all');
  });

  it('runs what a page of each asked for, for that household', async () => {
    const { db, id } = await second();
    await requestJob(db, 'dossier-draft', 'alex');
    await requestJob(first, 'dossier-draft', 'sam');
    const scheduler = await startScheduler(config, fakes(), NOW, 5);
    await vi.waitFor(() => expect(ran).toEqual(expect.arrayContaining([`${id}: dossier-draft alex`, '1: dossier-draft sam'])), { timeout: 10_000 });
    scheduler.stop();
  });
});

describe('the money', () => {
  const NOW = new Date('2026-12-20T05:00:00Z');
  const book = (db: HouseholdDb, mostUsd: number, now = NOW) => bookCost(db, { feature: 'curator', mostUsd }, 'Europe/Paris', now);

  it('counts a run at its most until its cost is known, and lets none start that could pass the limit', async () => {
    const { db } = await second();
    const one = await book(db, 12.21);
    expect(await book(db, 12.8)).toBeUndefined();
    const two = await book(db, 12.79);
    expect(await book(db, 0.01)).toBeUndefined();
    await settleCost(db, one!, 1.65);
    // Ended without saying
    await settleCost(db, two!, null);
    expect(await householdMoney(db, 'Europe/Paris', NOW)).toEqual({ limit: 25, spent: expect.closeTo(14.44, 9) });
    expect(await book(db, 10.56)).toBeDefined();
    // The first household has no limit, and pays for none of this
    expect(await book(first, 1000)).toBeDefined();
    expect((await householdMoney(first, 'Europe/London', NOW)).spent).toBe(1000);
  });

  it('gives the same room to one of several that ask at once', async () => {
    const { db } = await second();
    const booked = await Promise.all(Array.from({ length: 5 }, () => book(db, 12.21)));
    expect(booked.filter((id) => id !== undefined)).toHaveLength(2);
  });

  it('starts anew with the month of the household’s own clock', async () => {
    const { db } = await second();
    await book(db, 25, new Date('2026-12-31T22:59:00Z'));
    expect(await book(db, 1, new Date('2026-12-31T22:59:30Z'))).toBeUndefined();
    // 2027 in Paris
    expect(await book(db, 1, new Date('2026-12-31T23:00:30Z'))).toBeDefined();
  });

  it('has a household at its limit make no paid call, and the other still does', async () => {
    for (const key of ['ANTHROPIC_API_KEY', 'TMDB_API_KEY', 'GEMINI_API_KEY']) vi.stubEnv(key, 'a-key');
    const { db } = await second('--limit', '0');
    await addFilms(1);
    const paid: string[] = [];
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const { hostname } = new URL(input instanceof Request ? input.url : input);
      if (hostname === 'api.anthropic.com') paid.push(hostname);
      return new Response('{"type":"error","error":{"type":"authentication_error","message":"no"}}', { status: 401 });
    });
    for (const on of [db, first]) {
      for (const feature of ['curator', 'dossier_refresh'] as const) await saveChoice(on, { feature, enabled: true, provider: 'api' });
      for (const { id } of await on.select().from(schema.viewers)) {
        await writeOpinion(on, { titleId: FILM(1), viewerId: id, opinion: 'liked', updatedAt: new Date() });
        await addDossierVersion(on, { viewerId: id, body: 'Likes films.', note: 'Drafted', source: 'draft' });
      }
    }
    const last = async (on: HouseholdDb) =>
      Object.fromEntries((await on.select().from(schema.jobRuns)).map(({ jobName, outcome, error }) => [jobName, [outcome, error]]));

    await registry.curator!([], db);
    await registry['dossier-refresh']!(['alex'], db);
    expect(paid).toEqual([]);
    expect(await last(db)).toMatchObject({ curator: ['left_out', null], 'dossier-refresh': ['left_out', null] });
    expect(await db.$count(schema.householdCosts)).toBe(0);
    expect(await db.$count(schema.dossierRefreshes)).toBe(0);
    const cookie = await sessionCookie('others');
    const page = async (path: string) => JSON.stringify(await (await app().request(path, { headers: { cookie } })).json());
    expect(await page('/api/ai')).toContain('This month’s limit has no room for another run');
    expect(await page('/api/ai')).not.toContain('Claude Code');
    const asked = await app().request('/api/dossier/refresh', {
      method: 'POST', headers: { cookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }, body: '{"viewer":"alex"}',
    });
    expect([asked.status, await asked.json()]).toEqual([409, { error: expect.stringContaining('no room') }]);

    await expect(registry.curator!([], first)).rejects.toThrow('401');
    expect(paid.length).toBeGreaterThan(0);
    const before = paid.length;
    await expect(registry['dossier-refresh']!(['alex'], first)).rejects.toThrow('401');
    expect(paid.length).toBeGreaterThan(before);
    expect(await last(first)).toMatchObject({ curator: ['failed', expect.any(String)] });
    // What the API refuses is not billed
    expect((await householdMoney(first, 'Europe/London', new Date())).spent).toBe(0);
  });

  it('compares no prompts for an invited household, whose limit would not count them', async () => {
    const { db } = await second();
    const agentFor = vi.fn();
    await expect(curatorCompare(db, { prompt: ['a', 'b'], brief: [], runs: 1, limit: 99, out: 'none' }, agentFor)).rejects.toThrow('first household alone');
    expect(agentFor).not.toHaveBeenCalled();
  });

  it('writes the dossiers that fit, and leaves the others out', async () => {
    const { db } = await second('--viewer', 'sam=Sam', '--limit', '1');
    await addFilms(1);
    for (const { id } of await db.select().from(schema.viewers)) {
      await writeOpinion(db, { titleId: FILM(1), viewerId: id, opinion: 'liked', updatedAt: new Date() });
    }
    const agent = vi.fn(async (_input: string, _signal: AbortSignal, used: { usd?: number | null }) => {
      used.usd = 0.2;
      return JSON.stringify({ basis: 'One answer.', works: [], fails: [], exceptions: [], guesses: [], change: 'Written.' });
    });
    // The most one can cost is $0.91
    await dossierRefresh(db, 'alex', { agent, now: NOW }).catch(() => {});
    expect(await dossierRefresh(db, 'sam', { agent, now: NOW })).toMatchObject({ rowsWritten: 0, leftOut: true });
    expect(agent).toHaveBeenCalledOnce();
    expect((await householdMoney(db, 'Europe/Paris', NOW)).spent).toBe(0.2);
  });
});

describe('the catalogue', () => {
  const watched = (...numbers: number[]) =>
    async () =>
      numbers.map((n) =>
        libraryItemSchema.parse({
          _id: FILM(n), name: `Film ${n}`, type: 'movie', removed: false, temp: false, _ctime: null, _mtime: '2026-12-20T00:00:00Z',
          state: { lastWatched: '2026-12-20T00:00:00Z', timeWatched: 900, timeOffset: 900, overallTimeWatched: 900, timesWatched: 1, flaggedWatched: 1, duration: 1000, video_id: FILM(n), watched: null },
        }),
      );

  it('is read, embedded and judged once for a title that two households have, and both hold it', async () => {
    for (const key of ['TMDB_API_KEY', 'GEMINI_API_KEY']) vi.stubEnv(key, 'a-key');
    const path = process.env.CONFIG_PATH!;
    writeFileSync(path, JSON.stringify({ ...config, categories: { enabled: true, maxPerRunUsd: 50, maxPerMonthUsd: 50 } }));
    const now = new Date('2026-12-27T05:55:00Z');
    const numbers = [1, 2, 3, 4, 5];
    const claude = standIn();
    const judge = (command: 'daily' | 'next' | 'all', at: number) =>
      categories(first, { command }, { client: claude.client, now: new Date(now.getTime() + at * 60_000), retryMs: [] });
    const embedder = vi.fn(async (documents: string[]) => ({
      vectors: documents.map(() => Array.from({ length: schema.currentModel.dimension }, (_, i) => (i ? 0 : 1))),
      tokens: documents.length,
    }));

    for (const on of [first]) await saveConnection(on, 'first key');
    await sync(first, watched(...numbers));
    await instanceDb().execute(sql`update titles set enriched_at = now(), expanded_at = now() - interval '1 day', tmdb_id = right(imdb_id, 5)::int, overview = name`);
    await instanceDb().insert(schema.imdbRatings).values(numbers.map((n) => ({ imdbId: FILM(n), averageRating: 8, voteCount: 90_000 })));
    await embed(embedder);
    await judge('all', -20);
    claude.end();
    await judge('next', -10);
    expect(await instanceDb().$count(schema.titleJudgements)).toBe(numbers.length);
    const before = await instanceDb().select().from(schema.categoryCalls);
    claude.calls.length = 0;
    embedder.mockClear();

    const { db } = await second();
    await saveConnection(db, 'their key');
    await sync(db, watched(...numbers));
    const silent = new Proxy({}, { get: (_, name) => async () => { throw new Error(`asked TMDB: ${String(name)}`); } });
    await enrich(db, silent as Parameters<typeof enrich>[1]);
    await expand(db, ['tmdb_related'], silent as Parameters<typeof expand>[2]);
    await embed(embedder);
    await judge('daily', 0);
    expect(said.filter((line) => line.includes('asked TMDB'))).toEqual([]);
    expect(embedder).not.toHaveBeenCalled();
    expect(claude.calls).toEqual([]);
    expect(await instanceDb().select().from(schema.categoryCalls)).toEqual(before);

    for (const on of [first, db]) {
      const [viewer] = await on.select().from(schema.viewers);
      await writeOpinion(on, { titleId: FILM(1), viewerId: viewer!.id, opinion: 'loved', updatedAt: now });
      const [account] = await on.select().from(schema.users);
      await addPick(on, FILM(1), account!.id);
      expect(await on.$count(schema.libraryItems)).toBe(numbers.length);
      expect(await readPicked(on)).toMatchObject([{ titleId: FILM(1) }]);
      expect(await on.$count(schema.titleOpinions)).toBe(1);
    }
    expect(await instanceDb().$count(schema.titles)).toBe(numbers.length);
  });

  /** Reads the catalogue for the household, and tells whether any of it was read again. */
  async function catalogueReader() {
    vi.stubEnv('TMDB_API_KEY', 'a-key');
    await addFilms(...Array.from({ length: 40 }, (_, i) => i + 1));
    let asked = 0;
    vi.stubGlobal('fetch', async () => ((asked += 1), Response.json({ page: 1, total_pages: 1, total_results: 0, results: [] })));
    return async (on: HouseholdDb, job: 'enrich' | 'expand') => {
      await instanceDb().execute(sql`update titles set enriched_at = now() - interval '149 days', expanded_at = now() - interval '149 days'`);
      const before = asked;
      await registry[job]!(job === 'expand' ? ['tmdb_related'] : [], on).catch(() => {});
      await instanceDb().update(schema.jobRuns).set({ outcome: 'succeeded', error: null });
      return asked > before;
    };
  }
  const pass = (hours: number) =>
    instanceDb().execute(sql`update job_runs set started_at = started_at - make_interval(hours => ${hours}), finished_at = finished_at - make_interval(hours => ${hours})`);

  it.each(['enrich', 'expand'] as const)('is read again by the first household’s %s, and by another’s only where that did not run', async (job) => {
    const { db } = await second();
    const read = await catalogueReader();
    expect(await read(db, job)).toBe(true);
    expect(await read(first, job)).toBe(true);
    expect(await read(db, job)).toBe(false);
    await pass(24);
    expect(await read(db, job)).toBe(false);
    await pass(24);
    expect(await read(db, job)).toBe(true);
  }, 30_000);

  it('is read again every day, however the chains of several lie in the day', async () => {
    const { db } = await second();
    await household([...ADD.with(8, 'third')], async () => password);
    const third = householdDb((await listHouseholds()).at(-1)!.id);
    const read = await catalogueReader();
    for (let day = 0; day < 3; day += 1) {
      let reads = 0;
      for (const on of [first, db, third]) {
        if (await read(on, 'enrich')) reads += 1;
        await pass(8);
      }
      expect(reads).toBe(1);
    }
  }, 30_000);
});

it('keeps what a paused test of one household has of the learner service, when one of another ends', async () => {
  const { db } = await second();
  const replies = mkdtempSync(join(tmpdir(), 'stralgo-replies-'));
  vi.stubEnv('LEARNER_REPLIES_DIR', replies);
  const ids = [];
  for (const on of [first, db]) {
    const [test] = await on.insert(schema.learnerTests).values({ learner: 'tabpfn', kind: 'test', state: 'paused' }).returning();
    ids.push(test!.id);
    mkdirSync(join(replies, `test-${test!.id}`));
  }
  await db.update(schema.learnerTests).set({ state: 'stopped', finishedAt: new Date() });
  await sweepReplies();
  expect(readdirSync(replies)).toEqual([`test-${ids[0]}`]);
});

describe('the weekly look for people', () => {
  it('reads those of every household, each person once, and goes on where one household’s cannot be read', async () => {
    vi.stubEnv('TMDB_API_KEY', 'a-key');
    const { db } = await second();
    await instanceDb().insert(schema.people).values([1, 2, 3].map((id) => ({ id, name: `Person ${id}` })));
    for (const [on, ids] of [[first, [1, 2]], [db, [2, 3]]] as const) {
      const [viewer] = await on.select().from(schema.viewers);
      await on.insert(schema.personTastes).values(ids.map((personId) => ({ viewerId: viewer!.id, personId, answer: 'love' as const })));
    }
    const fetchPersonCredits = vi.fn<(id: number) => Promise<object>>(async () => ({ cast: [], crew: [] }));
    const look = (readers: HouseholdDb[]) =>
      expand(first, ['people'], { fetchPersonCredits } as unknown as Parameters<typeof expand>[2], new Date(), undefined, readers);
    await look([first, db]);
    expect(fetchPersonCredits.mock.calls.map(([id]) => id).toSorted()).toEqual([1, 2, 3]);
    fetchPersonCredits.mockClear();
    await look([first, householdDb(987_654)]);
    expect(fetchPersonCredits.mock.calls.map(([id]) => id).toSorted()).toEqual([1, 2]);
  });
});

describe('/health', () => {
  const read = async () => (await (await app().request('/health')).json()) as { latestRunAgeSeconds: number | null; jobs: { name: string; outcome: string }[] };
  const ran = (db: HouseholdDb, jobName: string, outcome: 'succeeded' | 'failed') =>
    db.insert(schema.jobRuns).values({ jobName, outcome, finishedAt: new Date(), error: outcome === 'failed' ? 'x' : null });

  it('gives the worst last outcome of each job and the oldest latest rows, and leaves out one without rows', async () => {
    const { db } = await second();
    await addFilms(1);
    await addRow(first, FILM(1), 'for-us-movie', new Date(Date.now() - 60_000));
    await ran(first, 'sync', 'succeeded');
    await ran(first, 'rebuild', 'failed');
    await ran(db, 'sync', 'failed');
    await ran(db, 'rebuild', 'succeeded');
    await ran(db, 'dossier-draft', 'succeeded');
    const alone = await read();
    expect(alone.jobs.map(({ name, outcome }) => [name, outcome])).toEqual([['rebuild', 'failed'], ['sync', 'succeeded']]);
    expect(alone.latestRunAgeSeconds).toBeLessThan(3600);

    await addRow(db, FILM(1), 'for-alex-movie', new Date(Date.now() - 7_200_000));
    const both = await read();
    expect(both.jobs.map(({ name, outcome }) => [name, outcome])).toEqual([['dossier-draft', 'succeeded'], ['rebuild', 'failed'], ['sync', 'failed']]);
    expect(both.latestRunAgeSeconds).toBeGreaterThanOrEqual(7200);
    expect(JSON.stringify(both)).not.toMatch(/others|household|tt99/i);
  });
});
