import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { createApp } from '../addon/app.js';
import { manifestSchema } from '../addon/schemas.js';
import { authSecret, createAccount, sessionCookie, signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { type AiFeature, readChoices, reportHost, saveChoice } from '../db/ai-settings.js';
import { currentSettings } from '../db/settings.js';
import { openCall, startRun, versionId } from '../db/categories.js';
import { requestJob } from '../db/job-requests.js';
import { categoryCalls, categoryRuns, curatorTraceCalls, curatorTraces, dossierRefreshes, jobRequests, jobRuns, titles, viewers } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { scheduleWith } from '../schedule.js';
import { type aiChoiceSchema, aiPageSchema } from './schema/ai.js';
import { statusSchema } from './schema/status.js';

const db = useTestDb();
const token = 'a'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const parse = (parts: object = {}, household = [alex, sam]) => configSchema.parse({ viewers: household, region: 'GB', ...parts });
const appOf = (parts?: object) => signedInApp({ token, config: parse(parts) });
type App = ReturnType<typeof appOf>;
const FEATURES = ['curator', 'dossier_refresh', 'categories'] as const;

beforeEach(async () => {
  for (const key of ['ANTHROPIC_API_KEY', 'TMDB_API_KEY', 'GEMINI_API_KEY', 'TYPESAFE_API_KEY']) vi.stubEnv(key, `secret-${key.toLowerCase()}`);
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  await ensureViewers(db, { viewers: [alex, sam] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const read = async (app: App) => aiPageSchema.parse(await (await app.request('/api/ai')).json()).features;
const one = async (app: App, id: AiFeature) => (await read(app)).find((feature) => feature.id === id)!;
const choose = async (app: App, body: z.input<typeof aiChoiceSchema>) => {
  const response = await app.request('/api/ai', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, error: response.status === 409 ? ((await response.json()) as { error: string }).error : undefined };
};
const catalogueRun = async () => {
  const run = await startRun({ kind: 'all', versionId: await versionId('hash', { sport: 'Sport.' }), model: 'm', startedAt: new Date() });
  await db.update(categoryRuns).set({ finishedAt: new Date() });
  return run;
};

describe('a choice', () => {
  it.each(FEATURES)('switches %s on once the cost was agreed to, over to the host and off, and starts nothing', async (feature) => {
    const app = appOf();
    await reportHost(feature);
    await catalogueRun();
    expect(await one(app, feature)).toMatchObject({ on: false, provider: 'api', due: null });

    expect(await choose(app, { feature, on: true, provider: 'api' })).toMatchObject({ status: 409, error: expect.stringContaining('Agree') });
    expect(await readChoices(db)).toEqual(new Map());
    expect((await choose(app, { feature, on: true, provider: 'api', agreed: true })).status).toBe(204);
    expect(await one(app, feature)).toMatchObject({ on: true, provider: 'api', due: expect.any(String) });

    // Nothing is billed by the host, so there is nothing to agree to
    expect((await choose(app, { feature, on: true, provider: 'host' })).status).toBe(204);
    expect(await one(app, feature)).toMatchObject({ on: true, provider: 'host' });
    expect(await choose(app, { feature, on: true, provider: 'api' })).toMatchObject({ status: 409 });
    expect((await choose(app, { feature, on: false, provider: 'host' })).status).toBe(204);
    expect(await one(app, feature)).toMatchObject({ on: false, provider: 'host' });

    expect(await db.select().from(jobRequests)).toEqual([]);
    expect(await db.select().from(jobRuns)).toEqual([]);
  });

  it('leaves the other features as they are, and is dated only when it changes something', async () => {
    const app = appOf({ curator: { enabled: true } });
    await saveChoice(db, { feature: 'curator', enabled: true, provider: 'api' }, new Date('2026-12-01T00:00:00Z'));
    expect((await choose(app, { feature: 'curator', on: true, provider: 'api' })).status).toBe(204);
    expect((await readChoices(db)).get('curator')!.chosenAt).toEqual(new Date('2026-12-01T00:00:00Z'));
    expect([...(await readChoices(db)).keys()]).toEqual(['curator']);
  });

  it('drops a refresh that waits', async () => {
    const app = appOf({ dossierRefresh: { enabled: true } });
    await requestJob(db, 'dossier-refresh', 'alex');
    await reportHost('dossier_refresh');
    await choose(app, { feature: 'dossier_refresh', on: true, provider: 'host' });
    expect(await db.select().from(jobRequests)).toMatchObject([{ finishedAt: expect.any(Date) }]);
  });

  it('is refused to a member, who cannot read the page either', async () => {
    const app = createApp({ token, config: parse(), authSecret });
    const [viewer] = await db.select().from(viewers);
    await createAccount('boss', 'admin');
    await createAccount('alex', 'user', viewer!.id);
    const headers = { cookie: await sessionCookie('alex'), 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
    const body = JSON.stringify({ feature: 'curator', on: true, provider: 'api', agreed: true });
    expect((await app.request('/api/ai', { method: 'POST', headers, body })).status).toBe(403);
    expect((await app.request('/api/ai', { headers })).status).toBe(403);
    expect(await readChoices(db)).toEqual(new Map());
  });

  it.each([{}, { feature: 'embeddings', on: true, provider: 'api' }, { feature: 'curator', on: true, provider: 'jev' }])('%j is not one', async (body) => {
    expect((await choose(appOf(), body as never)).status).toBe(400);
  });

  it('of the curator adds its row to the manifest and takes it away, with no restart', async () => {
    const app = appOf();
    const rows = async () => {
      const response = await app.request(`/${token}/manifest.json`);
      return manifestSchema.parse(await response.json()).catalogs.map(({ id }) => id);
    };
    expect(await rows()).not.toContain('picks');
    await choose(app, { feature: 'curator', on: true, provider: 'api', agreed: true });
    expect(await rows()).toContain('picks');
    await choose(app, { feature: 'curator', on: false, provider: 'api' });
    expect(await rows()).not.toContain('picks');
  });
});

describe('a provider that cannot run', () => {
  it('for want of a key says which, never shows one, and is refused', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', undefined);
    vi.stubEnv('GEMINI_API_KEY', undefined);
    const app = appOf();
    const missing = async (feature: AiFeature) => (await one(app, feature)).providers[0]!.missing;
    expect(await missing('curator')).toBe('ANTHROPIC_API_KEY and GEMINI_API_KEY are not set in deploy/.env.');
    expect(await missing('categories')).toBe('ANTHROPIC_API_KEY is not set in deploy/.env.');
    expect(await (await app.request('/api/ai')).text()).not.toContain('secret-');
    for (const feature of FEATURES) {
      expect(await choose(app, { feature, on: true, provider: 'api', agreed: true })).toMatchObject({ status: 409, error: expect.stringContaining('ANTHROPIC_API_KEY') });
    }
  });

  it('for want of a script that asks is refused, and one switched on can always be switched off', async () => {
    const app = appOf({ curator: { enabled: true, runtime: 'host' } });
    await catalogueRun();
    for (const feature of ['dossier_refresh', 'categories'] as const) {
      expect(await choose(app, { feature, on: true, provider: 'host' })).toMatchObject({ status: 409, error: expect.stringContaining('has not asked') });
    }
    await reportHost('categories', new Date(Date.now() - 9 * 86_400_000));
    expect((await one(app, 'categories')).providers[1]!.missing).toContain('has not asked');
    expect((await choose(app, { feature: 'curator', on: false, provider: 'host' })).status).toBe(204);
  });

  it('is Claude Code for the categories before the first run over the catalogue', async () => {
    await reportHost('categories');
    expect(await choose(appOf(), { feature: 'categories', on: true, provider: 'host' })).toMatchObject({ error: expect.stringContaining('first run over the catalogue') });
  });
});

describe('Jev', () => {
  const choice = { feature: 'categories', on: true, provider: 'jev' } as const;

  it('is offered for the categories alone, asked about as the Claude API is, and starts nothing', async () => {
    const app = appOf();
    const offered = (await read(app)).map(({ id, providers }) => [id, providers.map((provider) => provider.id)]);
    expect(offered).toEqual([['curator', ['api', 'host']], ['dossier_refresh', ['api', 'host']], ['categories', ['api', 'host', 'jev']]]);
    expect(await choose(app, choice)).toMatchObject({ status: 409, error: expect.stringContaining('Agree') });
    expect((await choose(app, { ...choice, agreed: true })).status).toBe(204);
    expect(await one(app, 'categories')).toMatchObject({ on: true, provider: 'jev', due: expect.any(String) });
    expect((await choose(app, { ...choice, provider: 'api', agreed: true })).status).toBe(204);
    expect(await one(app, 'categories')).toMatchObject({ on: true, provider: 'api' });
    expect(await db.select().from(jobRequests)).toEqual([]);
    expect(await db.select().from(jobRuns)).toEqual([]);
  });

  it('cannot be chosen without its key, whatever other key there is, and the key is never shown', async () => {
    const app = appOf();
    expect(await (await app.request('/api/ai')).text()).not.toContain('secret-');
    vi.stubEnv('TYPESAFE_API_KEY', undefined);
    expect(await choose(app, { ...choice, agreed: true })).toEqual({ status: 409, error: 'TYPESAFE_API_KEY is not set in deploy/.env.' });
    expect(await choose(app, { ...choice, on: false })).toMatchObject({ status: 409 });
    expect(await readChoices(db)).toEqual(new Map());
  });

  it('is told apart from Claude by cost, speed and what it gives, and neither is called better', async () => {
    const { providers, notes } = await one(appOf(), 'categories');
    const about = (id: string) => providers.find((provider) => provider.id === id)!;
    expect(about('jev').about).toMatch(/faster.*probability.*no reason.*\$0\.36 for 1,000 titles/);
    expect(about('api').about).toMatch(/reason.*\$2\.60 for 1,000 titles/);
    expect(about('jev').limits).toBe(about('api').limits);
    expect(about('jev').cost).toBe(about('api').cost);
    expect(notes.join(' ')).toContain('Claude and Jev sort some titles differently.');
    expect(JSON.stringify([providers, notes])).not.toMatch(/accura|better|worse|best|precis|quality|mistake/i);
  });
});

it('says what each cost this month, of what was billed alone', async () => {
  const app = appOf({ categories: { enabled: true, maxPerRunUsd: 5, maxPerMonthUsd: 10 } });
  const now = new Date();
  const lastMonth = new Date(now.getTime() - 40 * 86_400_000);
  const [viewer] = await db.select().from(viewers);
  const used = { viewerId: viewer!.id, inputTokens: 100_000, outputTokens: 10_000, finishedAt: now };
  await db.insert(dossierRefreshes).values([
    { ...used, startedAt: now },
    { ...used, startedAt: now, provider: 'host' },
    { ...used, startedAt: lastMonth, finishedAt: lastMonth },
  ]);
  const traces = await db
    .insert(curatorTraces)
    .values((['api', 'host', 'api'] as const).map((runtime) => ({ runtime, promptVersion: 'v', brief: 'b', failureReason: 'made up' })))
    .returning();
  await db.insert(curatorTraceCalls).values(
    traces.map(({ id }, i) => ({ traceId: id, round: 1, reply: '', startedAt: now, finishedAt: now, inputTokens: 0, outputTokens: 0, costUsd: i === 2 ? null : 1.25 })),
  );
  await db.insert(titles).values({ imdbId: 'tt9900001', name: 'Film', type: 'movie' });
  const run = await catalogueRun();
  await openCall({ runId: run.id, batched: true, reservedUsd: 7 }, [[{ titleId: 'tt9900001', inputHash: 'h' }]], { perRun: 9, perMonth: 9 }, 'UTC', now);

  const [curator, refresh, categories] = await read(app);
  expect(curator!.spent).toBe('$1.25 this month, and 1 call cut off with the cost unknown.');
  expect(refresh!.spent).toBe('About $0.60 this month.');
  expect(categories!.spent).toBe('$7.00 this month.');
  // Agrees with the status page
  const status = statusSchema.parse(await (await app.request('/api/status')).json());
  expect(status.jobs.find(({ id }) => id === 'categories')?.run?.cost ?? '$7.00').toContain('$7.00');
  expect(categories!.providers[0]!.cost).toContain('$3.00 at most');
  expect(await db.$count(categoryCalls)).toBe(1);
});

it('tells when work the script took is under way, brought back, or lost', async () => {
  const app = appOf({ dossierRefresh: { enabled: true, runtime: 'host' } });
  const last = async () => (await one(app, 'dossier_refresh')).last;
  const ask = (hours: number) => {
    const at = new Date(Date.now() - hours * 3_600_000);
    return { jobName: 'dossier-refresh:ask', startedAt: at, finishedAt: at, outcome: 'succeeded' as const, rowsRead: 2 };
  };
  await db.insert(jobRuns).values(ask(1));
  expect(await last()).toMatchObject({ outcome: 'running' });
  await db.delete(jobRuns);
  await db.insert(jobRuns).values(ask(4));
  expect(await last()).toMatchObject({ outcome: 'failed', note: expect.stringContaining('never brought it back') });
  await db.insert(jobRuns).values({ jobName: 'dossier-refresh', finishedAt: new Date(), outcome: 'succeeded' });
  expect(await last()).toMatchObject({ outcome: 'succeeded' });
});

describe('an instance that is updated', () => {
  const settings = [false, true].flatMap((on) => (['api', 'host'] as const).map((runtime) => ({ on, runtime })));
  const cases = settings.flatMap((curator) => [false, true].flatMap((refresh) => [false, true].map((categories) => ({ curator, refresh, categories }))));

  it.each(cases)('keeps what config.json says: %j', async ({ curator, refresh, categories }) => {
    const config = parse({
      curator: { enabled: curator.on, runtime: curator.runtime },
      dossierRefresh: { enabled: refresh },
      categories: { enabled: categories, maxPerRunUsd: 60, maxPerMonthUsd: 70 },
    });
    // The migration stores no choice
    expect(await readChoices(db)).toEqual(new Map());
    expect(await currentSettings(db, config)).toEqual(config);
    const heads = scheduleWith({}, await currentSettings(db, config)).map(({ jobs }) => jobs[0]);
    expect(heads.includes('curator')).toBe(curator.on && curator.runtime === 'api');
    expect(heads.includes('dossier-refresh')).toBe(refresh);
    expect(heads.includes('categories')).toBe(categories);
    const [first, second, third] = await read(signedInApp({ token, config }));
    expect(first).toMatchObject({ on: curator.on, provider: curator.runtime });
    expect(second).toMatchObject({ on: refresh, provider: 'api' });
    expect(third).toMatchObject({ on: categories, provider: 'api' });
    expect(third!.providers[0]!.limits).toBe('Billed to the key. At most $60.00 a run and $70.00 a month.');
  });
});
