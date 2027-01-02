import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { text } from 'node:stream/consumers';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { z } from 'zod';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import type { experimentsPageSchema } from '../api/schema/experiments.js';
import { waitingRequests } from '../db/job-requests.js';
import { findTest, readFigures, readService, readTests, stopTest, updateTest } from '../db/learners.js';
import { jobRuns, learnerChoices, learnerTestFigures, recommendationRuns, versionTitles } from '../db/schema/index.js';
import { saveLearnerChoice } from '../db/settings.js';
import { useTestDb } from '../db/test-db.js';
import { alex, sam, quicklyFitted, seedHousehold } from '../db/test-learners.js';
import { latestVersionRun } from '../db/versions.js';
import type { LearnedOf } from '../engine/learned.js';
import { params } from '../engine/params.js';
import type { Version } from '../engine/scales.js';
import type { LearnerRequest } from '../sources/learner.js';
import { SOURCE_URL } from '../source-url.js';
import { VERSION } from '../version.js';
import { askAbout } from './experiments.js';
import { checkLearner, lookAtLearner, tabpfnVerdict, verdictOf } from './learner-machine.js';
import { testLearner } from './learner-replies.js';
import { rebuild } from './rebuild.js';
import { learnerTest, parseLearnerTestArgs } from './learner-test.js';
import { jobs } from './registry.js';
import { compareVersions } from './versions.js';
import { instanceDb } from '../db/index.js';

const db = useTestDb();
quicklyFitted();
const GB = 2 ** 30;
const never = async () => false;
const date = new Date('2026-03-05T12:00:00Z');
const live = params as { learner_test_max_hours: number };
const MAX_HOURS = params.learner_test_max_hours;

/** A stand-in of the learner service: made-up answers of /machine, and values that rest on the request alone. */
function standIn() {
  const machine = {
    version: 'v1',
    device: 'cpu' as 'cpu' | 'cuda',
    processors: 4,
    memory_bytes: 8 * GB,
    gpu: null as { name: string; free_bytes: number } | null,
    trial: { fit_seconds: 1, block_seconds: 2 } as { fit_seconds: number; block_seconds: number } | null,
    error: null as string | null,
  };
  const state = { machine, asked: [] as string[], breakAfter: Infinity, holdCheck: Promise.resolve(), server: undefined as Server | undefined };
  const value = (titleId: string, rows: number) =>
    createHash('sha256').update(`${titleId}:${rows}`).digest().readUInt32BE(0) / 2 ** 32;
  state.server = createServer((request, response) => {
    void (async () => {
      const path = new URL(request.url!, 'http://x').pathname;
      const reply = (body: unknown) => response.end(JSON.stringify(body));
      if (path === '/health') return reply(state.machine);
      if (path === '/machine') {
        await state.holdCheck;
        return reply(state.machine);
      }
      const body = JSON.parse(await text(request)) as LearnerRequest;
      if (state.asked.length >= state.breakAfter) return request.socket.destroy();
      state.asked.push(createHash('sha256').update(JSON.stringify(body)).digest('hex'));
      reply({ values: body.candidates.map((titleId) => ({ titleId, value: value(titleId, body.rows.length) })) });
    })();
  });
  return state;
}

let service: ReturnType<typeof standIn>;
let replies: string;

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  service = standIn();
  await new Promise<void>((resolve) => service.server!.listen(0, '127.0.0.1', resolve));
  const address = service.server!.address() as { port: number };
  replies = mkdtempSync(join(tmpdir(), 'stralgo-replies-'));
  vi.stubEnv('LEARNER_URL', `http://127.0.0.1:${address.port}`);
  vi.stubEnv('LEARNER_REPLIES_DIR', replies);
});

afterEach(() => {
  live.learner_test_max_hours = MAX_HOURS;
  service.server!.closeAllConnections();
  service.server!.close();
  rmSync(replies, { recursive: true, force: true });
});

const passes = async () => {
  await lookAtLearner(db);
  await checkLearner();
};
const create = () => ({ command: 'new' as const, learner: 'tabpfn' as const, kind: 'test' as const, asOf: date });
const last = async () => (await readTests(db))[0]!;
const figuresOf = async (testId: number) => (await readFigures(db, [testId])).map((one) => ({ ...one, testId: 0 }));
const kept = () => readdirSync(replies, { recursive: true }).map(String);

describe('the check of the machine', () => {
  const found = (changes: Record<string, unknown> = {}) => ({
    learner: 'tabpfn' as const,
    answering: true,
    seenAt: date,
    checkedAt: date,
    version: 'v1',
    device: 'cpu' as const,
    processors: 4,
    memoryBytes: 8 * GB,
    gpuName: null,
    gpuFreeBytes: null,
    fitSeconds: 20,
    blockSeconds: 15,
    checkError: null,
    ...changes,
  });

  it.each([
    ['a processor that is enough', found(), 'can run', 'on the processor'],
    ['a graphics card', found({ device: 'cuda', memoryBytes: 2 * GB, gpuName: 'x', gpuFreeBytes: GB }), 'can run', 'untried'],
    ['a processor that takes 19 minutes', found({ fitSeconds: 34, blockSeconds: 42 }), 'can run', 'on the processor'],
    ['a slow processor', found({ blockSeconds: 60 }), 'too slow', 'about 27 minutes, and the limit is 25'],
    ['too little memory', found({ memoryBytes: 4 * GB, fitSeconds: null, blockSeconds: null }), 'too little memory', '4.0 GB and needs 7 GB'],
    ['a card that ran out', found({ device: 'cuda', fitSeconds: null, blockSeconds: null, checkError: 'out of memory' }), 'too little memory', 'graphics card'],
    ['a trial that failed', found({ fitSeconds: null, blockSeconds: null, checkError: 'ValueError' }), 'failed', 'ValueError'],
    ['a service that is away', found({ answering: false }), 'down', 'does not answer'],
    ['no check yet', found({ checkedAt: null }), 'unchecked', 'not checked'],
    ['no service', undefined, 'not run', 'deploy/README.md'],
  ])('says of %s what it is', (_, row, state, said) => {
    const verdict = verdictOf(row, 27 * 1024);
    expect(verdict.state).toBe(state);
    expect(verdict.said).toContain(said);
  });

  it('gives a longer call to a larger pool', () => {
    const at = (pool: number) => verdictOf(found(), pool) as { callSeconds: number };
    expect(at(1024).callSeconds).toBe(35);
    expect(at(10 * 1024).callSeconds).toBe(170);
  });

  it('asks for a check when the service first answers and when its machine changes, and not otherwise', async () => {
    await lookAtLearner(db);
    expect(await waitingRequests(db, 'learner-check')).toHaveLength(1);
    await db.execute(sql`delete from job_requests`);
    await checkLearner();
    await lookAtLearner(db);
    expect(await waitingRequests(db, 'learner-check')).toHaveLength(0);
    service.machine.processors = 1;
    await lookAtLearner(db);
    expect(await waitingRequests(db, 'learner-check')).toHaveLength(1);
  });

  it('switches the asking off where the machine no longer passes, and forgets a service that is gone', async () => {
    await seedHousehold();
    await passes();
    await saveLearnerChoice(db, 'tabpfn', true);
    await compareVersions(db, 'tabpfn', { now: date, timezone: 'UTC', releaseRegions: ['GB'], curator: { enabled: false, runtime: 'api' } });
    expect((await latestVersionRun(db))?.version).toBe('tabpfn');
    service.machine.memory_bytes = 4 * GB;
    service.machine.trial = null;
    await checkLearner();
    expect((await db.select().from(learnerChoices))[0]).toMatchObject({ asking: false });
    expect((await latestVersionRun(db))?.version).toBe('engine');

    // An instance that no longer runs the service has nothing left to ask, and its page no switch to say so
    await saveLearnerChoice(db, 'tabpfn', true);
    vi.stubEnv('LEARNER_URL', undefined);
    await lookAtLearner(db);
    expect(await readService('tabpfn')).toBeUndefined();
    expect((await db.select().from(learnerChoices))[0]).toMatchObject({ asking: false });
  });

  it('leaves the asking on where the service is away or its trial broke off', async () => {
    await passes();
    await saveLearnerChoice(db, 'tabpfn', true);
    service.machine.trial = null;
    service.machine.error = 'RuntimeError';
    await checkLearner();
    expect((await tabpfnVerdict()).state).toBe('failed');
    vi.stubEnv('LEARNER_URL', 'http://127.0.0.1:1');
    await expect(checkLearner()).rejects.toThrow('did not answer');
    expect((await tabpfnVerdict()).state).toBe('down');
    expect((await db.select().from(learnerChoices))[0]).toMatchObject({ asking: true });
  });

  it('asks for no second check while one runs, and gives up for a day where each breaks off', async () => {
    service.machine.trial = { fit_seconds: 1, block_seconds: 2 };
    let answer = () => {};
    service.holdCheck = new Promise<void>((resolve) => (answer = resolve));
    const running = checkLearner();
    await lookAtLearner(db);
    expect(await waitingRequests(db, 'learner-check')).toHaveLength(0);
    answer();
    await running;

    await instanceDb().execute(sql`truncate learner_service`);
    await db.insert(jobRuns).values(Array.from({ length: 3 }, () => ({ jobName: 'learner-check', outcome: 'failed' as const, finishedAt: new Date(), error: 'x' })));
    await lookAtLearner(db);
    expect(await waitingRequests(db, 'learner-check')).toHaveLength(0);
    await db.execute(sql`update job_runs set started_at = now() - interval '25 hours'`);
    await lookAtLearner(db);
    expect(await waitingRequests(db, 'learner-check')).toHaveLength(1);
  });
});

describe.each([[[alex]], [[alex, sam]]])('a test of TabPFN for %j', { timeout: 120_000 }, (household) => {
  beforeEach(async () => {
    await seedHousehold(household);
    await passes();
  });

  it('asks each call once, stores the figures and keeps no reply', async () => {
    await learnerTest(db, create(), { due: never });
    const test = await last();
    expect(test).toMatchObject({ state: 'done', device: 'cpu', serviceVersion: 'v1', fetched: service.asked.length });
    expect(new Set(service.asked).size).toBe(service.asked.length);
    expect((await figuresOf(test.id)).length).toBeGreaterThan(0);
    expect(kept()).toEqual([]);
  });
});

describe('a test of TabPFN', { timeout: 120_000 }, () => {
  beforeEach(async () => {
    await seedHousehold();
    await passes();
  });

  const inOneGo = async () => {
    await learnerTest(db, create(), { due: never });
    const found = { figures: await figuresOf((await last()).id), asked: service.asked };
    await instanceDb().execute(sql`truncate learner_tests cascade`);
    await instanceDb().execute(sql`truncate learner_read_answers`);
    service.asked = [];
    return found;
  };

  const sameAs = async (whole: Awaited<ReturnType<typeof inOneGo>>) => {
    expect((await last()).state).toBe('done');
    expect(await figuresOf((await last()).id)).toEqual(whole.figures);
    // No reply asked for twice, and none that a test in one go does not ask for
    expect(service.asked.toSorted()).toEqual(whole.asked.toSorted());
    expect(kept()).toEqual([]);
  };

  it('goes on where it was after giving way to a chain and after a restart', async () => {
    const whole = await inOneGo();
    let steps = 0;
    await learnerTest(db, create(), { due: async () => ++steps === 40 });
    const test = await last();
    expect(test.state).toBe('paused');
    expect(service.asked.length).toBeGreaterThan(0);
    expect(kept().length).toBeGreaterThan(0);
    // As a killed process leaves it
    await updateTest(db, test.id, { state: 'running' });
    await learnerTest(db, { command: 'run', id: test.id }, { due: never });
    await sameAs(whole);
  });

  it('begins no call that could hold up a chain, the notifications of the morning among them', async () => {
    vi.stubEnv('CONFIG_PATH', join(replies, 'config.json'));
    writeFileSync(process.env.CONFIG_PATH!, JSON.stringify({ viewers: [alex, sam], region: 'GB', timezone: 'UTC' }));
    vi.useFakeTimers({ toFake: ['Date'], now: new Date().setUTCHours(8, 10, 0, 0) });
    onTestFinished(() => void vi.useRealTimers());
    await learnerTest(db, create());
    expect((await last()).state).toBe('paused');
    expect(service.asked).toEqual([]);
    const [waiting] = await waitingRequests(db, 'learner-test');
    expect(waiting!.notBefore!.getTime()).toBeGreaterThanOrEqual(new Date().setUTCHours(8, 40, 0, 0));
  });

  it('waits where the service goes away, and goes on where it was', async () => {
    const whole = await inOneGo();
    service.breakAfter = 3;
    await learnerTest(db, create(), { due: never });
    const test = await last();
    expect(test).toMatchObject({ state: 'paused', fetched: 3 });
    expect((await readService('tabpfn'))!.answering).toBe(false);
    expect((await waitingRequests(db, 'learner-test'))[0]!.notBefore!.getTime()).toBeGreaterThan(Date.now());
    service.breakAfter = Infinity;
    await lookAtLearner(db);
    await learnerTest(db, { command: 'run', id: test.id }, { due: never });
    await sameAs(whole);
  });

  it('keeps no reply of a test that is stopped', async () => {
    let steps = 0;
    await learnerTest(db, create(), {
      due: async () => {
        if (++steps === 40) await stopTest(db, 'tabpfn');
        return false;
      },
    });
    expect((await last()).state).toBe('stopped');
    expect(service.asked.length).toBeGreaterThan(0);
    expect(kept()).toEqual([]);
    expect(await db.select().from(learnerTestFigures)).toEqual([]);
  });

  it('stops at its first call where the whole would take longer than the limit, and says why', async () => {
    live.learner_test_max_hours = 1e-9;
    await expect(learnerTest(db, create(), { due: never })).rejects.toThrow(/A test would take about .* more than the limit/);
    expect(await last()).toMatchObject({ state: 'failed', error: expect.stringContaining('more than the limit') });
    expect(service.asked).toHaveLength(1);
    expect(await db.select().from(learnerTestFigures)).toEqual([]);
    expect(kept()).toEqual([]);
  });

  it('mixes no two devices, neither in one test nor in a kept reply', async () => {
    let steps = 0;
    await learnerTest(db, create(), { due: async () => ++steps === 40 });
    const test = await last();
    const dir = join(replies, `test-${test.id}`);
    expect(existsSync(dir)).toBe(true);
    service.machine.device = 'cuda';
    service.machine.gpu = { name: 'x', free_bytes: 8 * GB };
    await passes();
    await expect(learnerTest(db, { command: 'run', id: test.id }, { due: never })).rejects.toThrow('changed since the test began');
    expect(await findTest(db, test.id)).toMatchObject({ state: 'failed', device: 'cpu' });

    await learnerTest(db, create(), { due: never });
    expect(await last()).toMatchObject({ state: 'done', device: 'cuda' });
  });

  it('takes no reply worked out on another device from the kept ones', async () => {
    const titles = Array.from({ length: 24 }, (_, i) => `tt00000${String(i).padStart(2, '0')}`);
    const vectors = new Map(titles.map((titleId, i) => [titleId, [Math.cos(i), Math.sin(i)]]));
    const entries = (from: number) => titles.slice(from, from + 10).map((titleId) => ({ titleId, weight: 1 }));
    const profile = { exemplars: entries(0), antiExemplars: entries(10) } as unknown as Parameters<LearnedOf>[0];
    const on = (device: 'cpu' | 'cuda') => testLearner(999, { version: 'v1', device }, vectors);
    const ask = (version: Version) => version.learned!(profile, vectors, titles.slice(20));

    const onProcessor = on('cpu');
    ask(onProcessor.recording);
    await onProcessor.fetch();
    expect(ask(onProcessor.reading).size).toBe(4);
    expect(() => ask(on('cuda').reading)).toThrow('no answer');
  });

  it('refuses a test by hand that the last check does not allow', async () => {
    service.machine.memory_bytes = 4 * GB;
    await checkLearner();
    await expect(learnerTest(db, parseLearnerTestArgs(['tabpfn']), { due: never })).rejects.toThrow('needs 7 GB');
    expect(await readTests(db)).toEqual([]);
  });
});

describe('asking about the picks of TabPFN', { timeout: 120_000 }, () => {
  // Enough titles that the rows cannot hold them all, so that two versions differ
  beforeEach(async () => {
    await seedHousehold([alex, sam], 300);
    await passes();
  });

  it('makes no call while a chain is close, and is asked for again', async () => {
    await saveLearnerChoice(db, 'tabpfn', true);
    const settings = { now: date, timezone: 'UTC', releaseRegions: ['GB'], curator: { enabled: false, runtime: 'api' as const } };
    await askAbout(db, 'tabpfn', { ...settings, due: async () => true });
    expect(service.asked).toEqual([]);
    expect(await latestVersionRun(db)).toBeUndefined();
    expect(await waitingRequests(db, 'experiments')).toHaveLength(1);
    expect(kept()).toEqual([]);
  });

  it('switches the asking off where the catalogue outgrew the machine', async () => {
    await saveLearnerChoice(db, 'tabpfn', true);
    await db.execute(sql`update learner_service set block_seconds = 2000`);
    const settings = { now: date, timezone: 'UTC', releaseRegions: ['GB'], curator: { enabled: false, runtime: 'api' as const } };
    await expect(askAbout(db, 'tabpfn', settings)).rejects.toThrow('Too slow');
    expect((await db.select().from(learnerChoices))[0]).toMatchObject({ asking: false });
  });

  it('asks about its picks, and a service that is away fails neither the job nor what follows', async () => {
    vi.stubEnv('CONFIG_PATH', join(replies, '..', `${basename(replies)}.json`));
    writeFileSync(process.env.CONFIG_PATH!, JSON.stringify({ viewers: [alex, sam], region: 'GB', timezone: 'UTC' }));
    // No chain is close to noon, whenever this runs
    vi.useFakeTimers({ toFake: ['Date'], now: new Date().setUTCHours(12, 0, 0, 0) });
    onTestFinished(() => void vi.useRealTimers());
    await saveLearnerChoice(db, 'tabpfn', true);
    await rebuild(db, { timezone: 'UTC', releaseRegions: ['GB'], now: date, curator: { enabled: false, runtime: 'api' } });
    const runs = await db.select().from(recommendationRuns);
    await jobs.experiments!([], db);
    expect((await latestVersionRun(db))?.version).toBe('tabpfn');
    expect((await db.select().from(versionTitles)).length).toBeGreaterThan(0);
    expect(params.w_learned).toBe(0);
    expect(kept()).toEqual([]);
    expect(new Set((await db.select().from(versionTitles)).map((one) => one.side))).toEqual(new Set(['present', 'version']));
    expect(await db.select().from(recommendationRuns)).toEqual(runs);

    // The cards say nothing of whose pick a title is, and switching the learner off ends the asking at once
    const config = configSchema.parse({ viewers: [alex, sam], region: 'GB', timezone: 'UTC' });
    const app = signedInApp({ token: 'e'.repeat(64), config });
    const reply = await (await app.request('/api/verdicts/alex/questions')).text();
    expect(reply).not.toMatch(/present|tabpfn|"version"|"side"/);
    expect((JSON.parse(reply) as { questions: unknown[] }).questions.length).toBeGreaterThan(0);

    service.breakAfter = 0;
    await expect(jobs.experiments!([], db)).resolves.toBeUndefined();
    const recorded = await db.select().from(jobRuns);
    expect(recorded.at(-1)).toMatchObject({ jobName: 'experiments', outcome: 'failed' });
    expect(kept()).toEqual([]);
    expect(verdictOf(await readService('tabpfn'), 1).state).toBe('can run');

    const off = await app.request('/api/experiments/asking', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ learner: 'tabpfn', asking: false }),
    });
    expect(off.status).toBe(204);
    expect((await latestVersionRun(db))?.version).toBe('engine');
  });
});

describe('the page for TabPFN', { timeout: 120_000 }, () => {
  const token = 'e'.repeat(64);

  async function setUp() {
    await seedHousehold();
    const app = signedInApp({ token, config: configSchema.parse({ viewers: [alex, sam], region: 'GB', timezone: 'UTC' }) });
    const post = (path: string, body: unknown) =>
      app.request(`/api/experiments/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const tabpfn = async () =>
      ((await (await app.request('/api/experiments')).json()) as z.infer<typeof experimentsPageSchema>).learners[1]!;
    const about = async () => (await app.request('/api/about')).json();
    return { post, tabpfn, about };
  }

  it('can be switched on and tested where the machine is good enough, with the time it takes', async () => {
    const { post, tabpfn, about } = await setUp();
    expect(await about()).toEqual({ tabpfn: false, source: SOURCE_URL, version: VERSION });
    await passes();
    expect(await about()).toEqual({ tabpfn: true, source: SOURCE_URL, version: VERSION });
    expect(await tabpfn()).toMatchObject({ unavailable: null, machine: { said: 'It can run here, on the processor.', checkable: true } });
    expect((await post('asking', { learner: 'tabpfn', asking: true })).status).toBe(204);
    expect((await post('test', { learner: 'tabpfn' })).status).toBe(204);
    expect((await tabpfn()).current).toMatchObject({ state: 'waiting', lost: false, minutesLeft: expect.any(Number) });
    expect((await post('stop', { learner: 'tabpfn' })).status).toBe(204);
    expect((await tabpfn()).ended).toContain('stopped');
    expect((await post('check', { learner: 'tabpfn' })).status).toBe(204);
    expect(await waitingRequests(db, 'learner-check')).toHaveLength(1);
  });

  it('says of a finished test which device it ran on', async () => {
    const { tabpfn } = await setUp();
    service.machine.device = 'cuda';
    service.machine.gpu = { name: 'x', free_bytes: 8 * GB };
    await passes();
    expect((await tabpfn()).machine!.said).toContain('untried');
    await learnerTest(db, create(), { due: never });
    expect((await tabpfn()).results[0]!.said).toContain('It ran on the graphics card.');
  });

  it.each([
    ['too slow', { trial: { fit_seconds: 1, block_seconds: 2000 } }, /^Too slow/],
    ['too little memory', { memory_bytes: 4 * GB, trial: null }, /^Too little memory/],
  ])('keeps both off where it is %s', async (_, changes, said) => {
    const { post, tabpfn } = await setUp();
    Object.assign(service.machine, changes);
    await passes();
    expect((await tabpfn()).unavailable).toMatch(said);
    for (const response of [await post('asking', { learner: 'tabpfn', asking: true }), await post('test', { learner: 'tabpfn' })]) {
      expect(response.status).toBe(409);
      expect(((await response.json()) as { error: string }).error).toMatch(said);
    }
    expect(await readTests(db)).toEqual([]);
    expect((await tabpfnVerdict()).state).not.toBe('can run');
  });
});
