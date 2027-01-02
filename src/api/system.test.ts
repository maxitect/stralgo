// SPEC §8.3: what the system admin has in the place of the first household's admin while there is such an account
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { createApp } from '../addon/app.js';
import { configSchema } from '../config.js';
import { householdDb, instanceDb } from '../db/index.js';
import { jobRequests, jobRuns, jobTimes, learnerChoices, learnerService, versionRuns } from '../db/schema/index.js';
import { loadSettings } from '../db/settings.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { authSecret, createAccount, createSystemAdmin, password, sessionCookie } from '../auth/test-session.js';
import { jobs } from '../jobs/registry.js';
import { systemAdmin } from '../jobs/system-admin.js';
import type { aiPageSchema } from './schema/ai.js';
import type { experimentsPageSchema } from './schema/experiments.js';
import type { settingsPageSchema } from './schema/settings.js';
import type { statusSchema } from './schema/status.js';
import { systemPageSchema, systemResultsSchema } from './schema/system.js';

const db = useTestDb();
const alex = { slug: 'alex', name: 'Alex' };
const config = configSchema.parse({ viewers: [alex], region: 'GB', language: 'en-GB' });
const directory = mkdtempSync(join(tmpdir(), 'stralgo-system-api-'));
afterAll(() => rmSync(directory, { recursive: true }));

let on: ReturnType<typeof createApp>;
beforeEach(async () => {
  vi.unstubAllEnvs();
  vi.stubEnv('SEVERAL_HOUSEHOLDS', 'true');
  vi.restoreAllMocks();
  for (const level of ['log', 'warn'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  const path = join(directory, 'config.json');
  writeFileSync(path, JSON.stringify({ viewers: [alex], region: 'GB', language: 'en-GB' }));
  vi.stubEnv('CONFIG_PATH', path);
  vi.stubEnv('BACKUP_DIR', directory);
  for (const key of ['TMDB_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'TYPESAFE_API_KEY']) vi.stubEnv(key, 'a-key');
  await ensureViewers(db, config);
  await createAccount('boss', 'admin');
  on = createApp({ token: 'a'.repeat(64), config, authSecret });
});

async function as(username: 'boss' | 'alex' | 'root') {
  const cookie = await sessionCookie(username, username === 'root' ? 'system' : 'household');
  const call = async (path: string, body?: unknown) => {
    const response = await on.request(`/api/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json().catch(() => null)) as unknown };
  };
  return {
    status: async (path: string, body?: unknown) => (await call(path, body)).status,
    call,
    read: async <T extends z.ZodType>(path: string) => (await call(path)).body as z.infer<T>,
  };
}

const waiting = async () =>
  (await instanceDb().select({ name: jobRequests.jobName, argument: jobRequests.argument, household: jobRequests.householdId }).from(jobRequests)).map(
    ({ name, argument, household }) => `${name} ${argument} ${household}`.replace('  ', ' '),
  );

/** What holds for the whole server, each as the first household's admin and as the system admin ask for it. */
const moved = {
  language: ['settings', { group: 'place', language: 'en-IE' }, 'system/settings', { group: 'language', language: 'en-IE' }],
  limits: ['settings', { group: 'limits', limits: { maxPerRunUsd: 4 } }, 'system/settings', { group: 'limits', limits: { maxPerRunUsd: 4 } }],
  times: ['settings', { group: 'times', times: { ratings: '04:44' } }, 'system/settings', { group: 'times', times: { ratings: '04:44' } }],
  categories: ['ai', { feature: 'categories', on: true, provider: 'jev', agreed: true }, 'system/categories', { on: true, provider: 'jev', agreed: true }],
  'a shared job': ['status/run', { job: 'backup' }, 'system/run', { job: 'backup' }],
  'the check of the learner': ['experiments/check', { learner: 'tabpfn' }, 'system/learners/check', {}],
  'the backup': ['status/download', { password }, 'system/download', { password }],
} as const;

describe('what moves to the system admin', () => {
  beforeEach(async () => {
    writeFileSync(join(directory, 'stralgo-2026-01-04.sql.gz'), 'a dump');
    await instanceDb().insert(learnerService).values({ learner: 'tabpfn', answering: true });
  });

  it('is refused to the first household’s admin, done by the system admin, and back after --remove with the same values', async () => {
    const boss = await as('boss');
    const held = async () => {
      const { language, categories, schedule } = await loadSettings(db);
      return { language, maxPerRunUsd: categories.maxPerRunUsd, by: categories.runtime, on: categories.enabled, ratings: schedule.ratings };
    };
    const before = await held();
    await createSystemAdmin();
    const root = await as('root');
    for (const [name, [path, body]] of Object.entries(moved)) expect([name, await boss.status(path, body)]).toEqual([name, expect.toBeOneOf([400, 403, 404, 409])]);
    expect(await held()).toEqual(before);
    expect(await waiting()).toEqual([]);

    for (const [name, [, , path, body]] of Object.entries(moved)) expect([name, await root.status(path, body)]).toEqual([name, expect.toBeOneOf([200, 204])]);
    const after = { language: 'en-IE', maxPerRunUsd: 4, by: 'jev', on: true, ratings: '04:44' };
    expect(await held()).toEqual(after);
    expect((await waiting()).toSorted()).toEqual(['backup null', 'learner-check null']);
    const page = systemPageSchema.parse((await root.call('system')).body);
    expect(page).toMatchObject({ language: 'en-IE', limits: { maxPerRunUsd: 4 }, categories: { on: true, provider: 'jev' } });
    expect(page.times.find(({ job }) => job === 'ratings')!.at).toBe('04:44');
    expect(page.jobs.find(({ id }) => id === 'backup')).toMatchObject({ asked: true });

    await systemAdmin(['--remove']);
    expect(await root.status('system')).toBe(404);
    expect(await held()).toEqual(after);
    const settings = await boss.read<typeof settingsPageSchema>('settings');
    expect(settings).toMatchObject({ language: 'en-IE', limits: { maxPerRunUsd: 4 }, forServer: false });
    for (const [name, [path, body]] of Object.entries(moved)) expect([name, await boss.status(path, body)]).toEqual([name, expect.toBeOneOf([200, 204])]);
  });

  it('is no longer on the first household’s pages, which say so and name no key', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', undefined);
    await instanceDb().insert(jobRuns).values({ jobName: 'ratings', householdId: null, outcome: 'failed', finishedAt: new Date(), error: 'x' });
    const boss = await as('boss');
    const pages = async () => {
      const settings = await boss.read<typeof settingsPageSchema>('settings');
      const status = await boss.read<typeof statusSchema>('status');
      const ai = await boss.read<typeof aiPageSchema>('ai');
      return {
        forServer: [settings.forServer, status.forServer, ai.forServer],
        times: settings.times.map(({ job }) => job).filter((job) => ['ratings', 'rebuild'].includes(job)),
        limits: settings.limits !== null,
        backups: status.backups !== null,
        ratings: status.jobs.some(({ id }) => id === 'ratings'),
        features: ai.features.map(({ id }) => id),
        host: ai.features[0]!.providers.some(({ id }) => id === 'host'),
        key: ai.features[0]!.providers[0]!.missing,
        failed: (await boss.read<z.ZodAny>('status/alert') as { failed: string[] }).failed,
      };
    };
    expect(await pages()).toEqual({
      forServer: [false, false, false], times: ['ratings', 'rebuild'], limits: true, backups: true, ratings: true,
      features: ['curator', 'dossier_refresh', 'categories'], host: true, key: 'ANTHROPIC_API_KEY is not set in deploy/.env.', failed: ['Fetch ratings'],
    });
    await createSystemAdmin();
    expect(await pages()).toEqual({
      forServer: [true, true, true], times: ['rebuild'], limits: false, backups: false, ratings: false,
      features: ['curator', 'dossier_refresh'], host: true, key: 'A key it needs is not set on this server.', failed: [],
    });
  });

  it('leaves the household’s own where it was', async () => {
    await createSystemAdmin();
    const boss = await as('boss');
    expect(await boss.status('settings', { group: 'timezone', timezone: 'Europe/Paris' })).toBe(204);
    expect(await boss.status('settings', { group: 'times', times: { rebuild: '05:00' } })).toBe(204);
    expect(await boss.status('settings', { group: 'place', region: 'FR' })).toBe(204);
    expect(await boss.status('ai', { feature: 'curator', on: true, provider: 'api', agreed: true })).toBe(204);
    // The shared jobs run by the first household's clock, and the page tells their times by it
    const page = systemPageSchema.parse((await (await as('root')).call('system')).body);
    const ratings = page.jobs.find(({ id }) => id === 'ratings')!;
    expect(ratings.due).toMatch(/, 05:45$/);
    expect((await instanceDb().select().from(jobTimes)).map(({ job }) => job)).toEqual(['rebuild']);
  });
});

describe('what needs the system admin', () => {
  it('is a missing key that is in use, an old backup, and nothing else of a new server', async () => {
    await createSystemAdmin();
    const root = await as('root');
    const needs = async () => systemPageSchema.parse((await root.call('system')).body).needs.map(({ page, part }) => `${page}#${part}`);
    vi.stubEnv('BACKUP_DIR', join(directory, 'none'));
    expect(await needs()).toEqual(['backups#now']);
    // The scheduler made one where this process does not look
    await instanceDb().insert(jobRuns).values({ jobName: 'backup', householdId: null, outcome: 'succeeded', finishedAt: new Date() });
    expect(await needs()).toEqual([]);
    vi.stubEnv('TYPESAFE_API_KEY', undefined);
    vi.stubEnv('GEMINI_API_KEY', undefined);
    expect(await needs()).toEqual(['settings#key-GEMINI_API_KEY']);
    await instanceDb().execute(`update job_runs set started_at = now() - interval '9 days', finished_at = now() - interval '9 days'`);
    expect(await needs()).toEqual(['settings#key-GEMINI_API_KEY', 'backups#now']);
  });

  it('is a household at its limit, or a job its limit had no room for, and not one that is given none', async () => {
    await createSystemAdmin();
    await instanceDb().execute(`insert into households (id, name, month_usd) values (2, 'The others', 10), (3, 'The third', 0)`);
    const root = await as('root');
    const atLimit = async () => systemPageSchema.parse((await root.call('system')).body).households.filter((one) => one.atLimit).map(({ name }) => name);
    await instanceDb().execute(`insert into household_costs (feature, most_usd, cost_usd, household_id) values ('curator', 12, 4.5, 2), ('curator', 3, null, 2)`);
    expect(await atLimit()).toEqual([]);
    expect(systemPageSchema.parse((await root.call('system')).body).households[1]).toMatchObject({ spent: 7.5, limit: 10 });
    await instanceDb().insert(jobRuns).values({ jobName: 'curator', householdId: 2, outcome: 'left_out', finishedAt: new Date() });
    expect(await atLimit()).toEqual([]);
    const page = systemPageSchema.parse((await root.call('system')).body);
    expect(page.households.map(({ leftOut }) => leftOut)).toEqual([[], ['Pick this week’s titles'], []]);
    expect(page.needs).toContainEqual(expect.objectContaining({ said: 'The others: the limit had no room for “Pick this week’s titles”', page: 'households', part: 'limit-2', link: 'Change the limit' }));
    expect(await root.status('system/limit', { household: 2, monthUsd: 7.5 })).toBe(204);
    expect(await atLimit()).toEqual(['The others']);
  });
});

describe('the figures beside them', () => {
  it('name the month, the next job and the three months before, as far back as anything cost', async () => {
    await createSystemAdmin();
    await instanceDb().execute(`insert into households (id, name, month_usd) values (2, 'The others', 10)`);
    const root = await as('root');
    const read = async () => systemPageSchema.parse((await root.call('system')).body);
    const empty = await read();
    expect(empty).toMatchObject({ earlier: [], backups: { days: expect.toBeOneOf([null, expect.any(Number)]) } });
    expect(empty.next).toEqual({ name: expect.any(String), when: expect.stringMatching(/\d\d:\d\d$/) });
    const book = (months: number, dollars: number) =>
      instanceDb().execute(`insert into household_costs (feature, most_usd, cost_usd, household_id, booked_at)
        values ('curator', 9, ${dollars}, 2, date_trunc('month', now()) + interval '14 days' - interval '${months} months')`);
    // Older than what is shown
    await book(5, 3);
    expect((await read()).earlier).toEqual([]);
    await book(2, 1.5);
    await book(2, 1);
    const { earlier, month } = await read();
    expect(earlier.map(({ spent }) => spent)).toEqual([[], [{ id: 2, usd: 2.5 }]]);
    expect(new Set([month, ...earlier.map((one) => one.month)]).size).toBe(3);
  });
});

describe('which learners are offered', () => {
  it('holds for every household, and ends the asking about one that is not', async () => {
    await createSystemAdmin();
    await instanceDb().execute(`insert into households (id, name, month_usd) values (2, 'The others', 10)`);
    const households = [db, householdDb(2)];
    for (const own of households) {
      await own.insert(learnerChoices).values({ learner: 'linear', asking: true });
      await own.insert(versionRuns).values({ version: 'linear' });
    }
    const [root, boss] = [await as('root'), await as('boss')];
    const learners = async () => (await boss.read<typeof experimentsPageSchema>('experiments')).learners.map(({ id }) => id);
    expect(await learners()).toEqual(['linear', 'tabpfn']);
    expect(await root.status('system/learners/offer', { learner: 'linear', offered: false })).toBe(204);
    expect(await learners()).toEqual(['tabpfn']);
    expect(await boss.status('experiments/asking', { learner: 'linear', asking: true })).toBe(409);
    expect(await boss.status('experiments/test', { learner: 'linear' })).toBe(409);
    expect(await waiting()).toEqual(['learner-for-all stop linear null']);
    await jobs['learner-for-all']!(['stop linear'], db);
    for (const own of households) {
      expect((await own.select().from(learnerChoices))[0]!.asking).toBe(false);
      expect((await own.select().from(versionRuns)).map(({ version }) => version)).toEqual(['linear', 'engine']);
    }
    const shown = systemResultsSchema.parse((await root.call('system/results')).body);
    expect(shown.strategies.map(({ id, learner }) => [id, learner!.offered])).toEqual([['linear', false], ['tabpfn', true]]);

    expect(await root.status('system/learners/offer', { learner: 'linear', offered: true })).toBe(204);
    expect(await learners()).toEqual(['linear', 'tabpfn']);
    // Without the account nobody could show it again
    await root.status('system/learners/offer', { learner: 'linear', offered: false });
    await instanceDb().execute('delete from households where id = 99');
    await instanceDb().execute(`delete from users where role = 'system'`);
    expect(await learners()).toEqual(['linear', 'tabpfn']);
  });
});

describe('the switch to share', () => {
  it('is there for every member once there is a system admin: any may say no, and the admin alone yes', async () => {
    await createAccount('alex', 'user');
    const [boss, member] = [await as('boss'), await as('alex')];
    const page = async () => (await on.request('/settings', { headers: { cookie: await sessionCookie('alex') } })).status;
    expect([await page(), await member.status('sharing'), await boss.status('sharing')]).toEqual([403, 403, 404]);
    expect(await member.read('session')).not.toHaveProperty('sharer');
    await createSystemAdmin();
    expect(await page()).toBe(200);
    expect(await member.read('session')).toMatchObject({ sharer: true });
    // The rest of the page is the admin's
    expect(await member.status('settings')).toBe(403);
    expect((await member.call('sharing')).body).toEqual({ on: true, mayTurnOn: false });
    expect(await member.status('sharing', { on: false })).toBe(204);
    expect((await boss.call('sharing')).body).toEqual({ on: false, mayTurnOn: true });
    expect(await member.status('sharing', { on: true })).toBe(403);
    expect(await boss.status('sharing', { on: true })).toBe(204);
    expect((await member.call('sharing')).body).toEqual({ on: true, mayTurnOn: false });
  });
});
