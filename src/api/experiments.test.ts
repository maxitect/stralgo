import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { waitingRequests } from '../db/job-requests.js';
import { addTest, updateTest } from '../db/learners.js';
import {
  jobRuns,
  learnerChoices,
  learnerTestFigures,
  learnerTests,
  recommendationRuns,
  versionRuns,
  versionTitles,
  versionVerdicts,
  titleOpinions,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { alex, sam, quicklyFitted, seedHousehold } from '../db/test-learners.js';
import { params } from '../engine/params.js';
import { jobs } from '../jobs/registry.js';
import { learnerTest } from '../jobs/learner-test.js';
import { rebuild } from '../jobs/rebuild.js';
import { compareVersions } from '../jobs/versions.js';
import { SOURCE_URL } from '../source-url.js';
import { VERSION } from '../version.js';
import type { z } from 'zod';
import type { experimentsPageSchema } from './schema/experiments.js';
import { instanceDb } from '../db/index.js';

const db = useTestDb();
quicklyFitted();
const live = params as { confirm_min_pairs: number };
const token = 'e'.repeat(64);
const never = async () => false;
const options = { timezone: 'UTC', releaseRegions: ['GB'], now: new Date('2026-03-05T12:00:00Z'), curator: { enabled: false, runtime: 'api' as const } };

type Page = z.infer<typeof experimentsPageSchema>;

beforeEach(() => void vi.spyOn(console, 'log').mockImplementation(() => {}));

async function setUp(household: (typeof alex)[], size?: number) {
  await seedHousehold(household, size);
  const app = signedInApp({ token, config: configSchema.parse({ viewers: household, region: 'GB', timezone: 'UTC' }) });
  const post = (path: string, body: unknown) =>
    app.request(`/api/experiments/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  return {
    app,
    post,
    linear: async () => ((await (await app.request('/api/experiments')).json()) as Page).learners[0]!,
    page: async () => (await (await app.request('/api/experiments')).json()) as Page,
  };
}

const passEveryPoint = async () => {
  await instanceDb().execute(sql`alter table learner_test_points disable trigger all`);
  await db.execute(sql`update learner_test_points set passed = true`);
  await instanceDb().execute(sql`alter table learner_test_points enable trigger all`);
};

it('tells the About page where the source is', async () => {
  const { app } = await setUp([alex]);
  expect(await (await app.request('/api/about')).json()).toEqual({ tabpfn: false, source: SOURCE_URL, version: VERSION });
});

describe.each([[[alex]], [[alex, sam]]])('the experiments page for %j', { timeout: 120_000 }, (household) => {
  it('asks for a test once, shows it waiting, and its result by viewer', async () => {
    const { post, linear, page } = await setUp(household);
    expect((await page()).learners.map((one) => [one.id, one.unavailable])).toEqual([
      ['linear', null],
      ['tabpfn', 'This server does not run it. To add it, see “TabPFN” in deploy/README.md.'],
    ]);
    expect(await linear()).toMatchObject({ asking: false, current: null, results: [], confirmation: null, minutes: 20 });

    expect((await post('test', { learner: 'linear' })).status).toBe(204);
    expect((await post('test', { learner: 'linear' })).status).toBe(204);
    expect(await db.select().from(learnerTests)).toHaveLength(1);
    const [asked] = await waitingRequests(db, 'learner-test');
    expect((await linear()).current).toMatchObject({ state: 'waiting', done: 0, of: 3 * household.length + 4 });

    await learnerTest(db, { command: 'run', id: Number(asked!.argument) }, { due: never });
    const after = await linear();
    expect(after.current).toBeNull();
    expect(after.results).toHaveLength(1);
    expect(after.results[0]!.viewers.map((one) => one.name)).toEqual(household.map((one) => one.name));
    expect(after.results[0]!.said).toBeTruthy();
    expect(after.newAnswers).toHaveLength(household.length);
    expect(after.newAnswers[0]!.answers).toBeGreaterThan(0);
    // Nothing new since: the button says so and the route refuses
    expect(after.same).toBe(true);
    expect((await post('test', { learner: 'linear' })).status).toBe(409);
  });

  it('stops a test that waits, and keeps no figure', async () => {
    const { post, linear } = await setUp(household);
    await post('test', { learner: 'linear' });
    expect((await post('stop', { learner: 'linear' })).status).toBe(204);
    expect(await linear()).toMatchObject({ current: null, results: [], ended: expect.stringContaining('stopped') });
    expect(await db.select().from(learnerTestFigures)).toEqual([]);
  });

  it('stops a test whose run is gone', async () => {
    const { post, linear } = await setUp(household);
    const { id } = (await addTest(db, 'linear', 'test'))!;
    await updateTest(db, id, { state: 'running' });
    await post('stop', { learner: 'linear' });
    expect((await linear()).current).toMatchObject({ stopping: true });
    const [asked] = await waitingRequests(db, 'learner-test');
    await learnerTest(db, { command: 'run', id: Number(asked!.argument) }, { due: never });
    expect(await linear()).toMatchObject({ current: null, results: [] });
  });

  it('asks about the picks without saying whose they are, and stops asking at once', async () => {
    const { app, post, linear } = await setUp(household, 300);
    await rebuild(db, options);
    const runs = await db.select().from(recommendationRuns);
    expect((await post('asking', { learner: 'linear', asking: true })).status).toBe(204);
    expect(await waitingRequests(db, 'experiments')).toHaveLength(1);
    expect((await linear()).asking).toBe(true);

    await compareVersions(db, 'linear', options);
    expect(params.w_learned).toBe(0);
    const asked = await db.select().from(versionTitles);
    expect(new Set(asked.map((one) => one.side))).toEqual(new Set(['present', 'version']));
    expect(await db.select().from(recommendationRuns)).toEqual(runs);

    const reply = await (await app.request(`/api/verdicts/alex/questions`)).text();
    expect(reply).not.toMatch(/present|linear|"version"|"side"/);
    const cards = (JSON.parse(reply) as { questions: { id: string }[] }).questions;
    expect(cards.length).toBeGreaterThan(0);
    // The comparison's cards come first, under ids of one form for both sides, and hold titles of both
    const compared = cards.filter((card) => card.id.startsWith('v'));
    expect(compared).toEqual(cards.slice(0, compared.length));
    const sides = compared.map((card) => asked.find((one) => card.id.endsWith(`:${one.titleId}`))!.side);
    expect(new Set(sides)).toEqual(new Set(['present', 'version']));

    const [card] = cards;
    const viewed = await app.request('/api/verdicts/alex', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ card: card!.id, verdict: 'yes', at: Date.now() }),
    });
    expect(viewed.status).toBe(200);
    expect((await linear()).verdicts).toBe(1);

    // One they had seen is no answer about either side
    const seen = await app.request('/api/verdicts/alex', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ card: compared[1]!.id, verdict: 'seen', level: 'liked', at: Date.now() }),
    });
    expect(await seen.text()).toMatch(/^\{"answered":\d+\}$/);
    expect((await linear()).verdicts).toBe(1);

    await post('asking', { learner: 'linear', asking: false });
    const latest = (await db.select().from(versionRuns)).at(-1)!;
    expect(latest.version).toBe('engine');
    expect(await db.select().from(versionVerdicts)).toHaveLength(2);
  });

  it('offers a confirmation only after a test that passed, for the viewers with enough pairs', async () => {
    const { post, linear } = await setUp(household);
    await learnerTest(db, { command: 'new', learner: 'linear', kind: 'test' }, { due: never });
    expect((await linear()).confirmation).toBeNull();
    expect((await post('test', { learner: 'linear', kind: 'confirmation' })).status).toBe(409);
    await passEveryPoint();
    const [, second] = household;
    if (second) {
      // Nothing the second viewer said gives a pair
      const [{ id: viewerId } = { id: 0 }] = await db.select().from(viewers).where(eq(viewers.slug, second.slug));
      await db.update(titleOpinions).set({ opinion: 'fine' }).where(eq(titleOpinions.viewerId, viewerId));
    }
    // Not enough new pairs for anybody
    expect((await linear()).confirmation).toBeNull();

    const min = params.confirm_min_pairs;
    live.confirm_min_pairs = 100;
    try {
      expect((await linear()).confirmation).toBe(1);
      expect((await post('test', { learner: 'linear', kind: 'confirmation' })).status).toBe(204);
      const [asked] = await waitingRequests(db, 'learner-test');
      await learnerTest(db, { command: 'run', id: Number(asked!.argument) }, { due: never });
      const after = await linear();
      expect(after.results.map((one) => [one.kind, one.number])).toEqual([
        ['confirmation', 1],
        ['test', 1],
      ]);
      const [{ said, viewers: scored } = { said: '', viewers: [] }] = after.results;
      expect(scored.map((one) => one.name)).toEqual([household[0]!.name]);
      expect(said.includes(`Not tested, without enough new answers: ${second?.name}.`)).toBe(!!second);
      expect(after.confirmation).toBeNull();
    } finally {
      live.confirm_min_pairs = min;
    }
  });

  it('does nothing with every switch off', async () => {
    await setUp(household);
    const count = async () => [
      (await db.select().from(versionRuns)).length,
      (await db.select().from(versionTitles)).length,
      (await db.select().from(jobRuns)).length,
      (await db.select().from(learnerChoices)).length,
    ];
    const before = await count();
    await jobs.experiments!([], db);
    expect(await count()).toEqual(before);
  });
});

it('takes no test or switch for a learner that is not here', async () => {
  const { post } = await setUp([alex]);
  // A server that runs no service for it refuses
  expect((await post('test', { learner: 'tabpfn' })).status).toBe(409);
  expect((await post('asking', { learner: 'tabpfn', asking: true })).status).toBe(409);
  expect(await addTest(db, 'linear', 'test')).toBeDefined();
});
