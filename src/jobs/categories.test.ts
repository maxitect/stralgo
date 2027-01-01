import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc, eq, isNull } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeCorrection } from '../db/categories.js';
import { claimRequest, hasWaitingRequest } from '../db/job-requests.js';
import {
  categoryCalls,
  categoryCallTitles,
  categoryRunChanges,
  categoryRuns,
  genres,
  imdbRatings,
  jobRequests,
  jobRuns,
  titleCategories,
  titleGenres,
  titleImdbGenres,
  titleJudgements,
  titleKeywords,
  keywords,
  titles,
  titleSources,
} from '../db/schema/index.js';
import { readListedTitles } from '../db/tastes.js';
import { useTestDb } from '../db/test-db.js';
import { namedCases } from '../engine/categories.js';
import { listed } from '../engine/concepts.js';
import { params } from '../engine/params.js';
import { standIn } from '../sources/test-category-api.js';
import { categories, categoriesStatus, judgeSoon, NEXT_JOB, parseCategoryArgs } from './categories.js';
import { jobs } from './registry.js';

const db = useTestDb();
const settings = params as unknown as Record<string, number>;
const NOW = new Date('2026-12-27T05:55:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const id = (n: number) => `tt99${String(n).padStart(5, '0')}`;

/** A configuration with the categories switched on, unless `parts` say otherwise. */
function configure(parts: object = {}) {
  const path = join(mkdtempSync(join(tmpdir(), 'stralgo-t077-')), 'config.json');
  const categories = { enabled: true, maxPerRunUsd: 50, maxPerMonthUsd: 50, ...parts };
  writeFileSync(path, JSON.stringify({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB', categories }));
  vi.stubEnv('CONFIG_PATH', path);
}

/** Invented films `from` to `to`, well rated and well voted, so that a row could hold them. */
async function films(from: number, to: number, seen = new Date('2026-12-01T00:00:00Z')) {
  const numbers = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  await db.insert(titles).values(
    numbers.map((n) => ({ imdbId: id(n), name: `Film ${n}`, type: 'movie' as const, overview: `About ${n}.`, enrichedAt: seen })),
  );
  await db.insert(imdbRatings).values(numbers.map((n) => ({ imdbId: id(n), averageRating: 8, voteCount: 100_000 - n })));
  await db.insert(titleSources).values(numbers.map((n) => ({ titleId: id(n), source: 'tmdb_discover' as const, firstSeenAt: seen })));
}

const sport = () => [{ category: 'sport' }];
const run = (command: 'daily' | 'next' | 'all', api: ReturnType<typeof standIn>, now = NOW) =>
  categories(db, { command }, { client: api.client, now, retryMs: [] });
const judged = async () => (await db.select().from(titleJudgements).orderBy(asc(titleJudgements.titleId))).map((one) => one.titleId);
const calls = () => db.select().from(categoryCalls).orderBy(asc(categoryCalls.id));
const membersOf = async (slug: string) => [...(await readListedTitles(db, listed.filter((one) => one.slug === slug))).get(slug)!].sort();
/** A catalogue already judged, as every day after the first run finds it. */
async function afterFirstRun(api: ReturnType<typeof standIn>) {
  await run('all', api, later(-1440));
  api.end();
  await run('next', api, later(-1430));
  api.calls.length = api.titles.length = 0;
}

let printed: string[];
beforeEach(() => {
  printed = [];
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => void printed.push(args.join(' ')));
  }
  // Whatever slips past the stand-in must not reach the network
  vi.stubGlobal('fetch', () => Promise.reject(new Error('A test reached for the network')));
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
  configure();
});
const kept = { ...params };
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  Object.assign(settings, kept);
});

describe('nothing is paid by accident', () => {
  it.each(['', '--all'])('is off by default: "categories %s" sends and records nothing', async (flag) => {
    configure({ enabled: undefined });
    await films(1, 3);
    await jobs.categories!(flag ? [flag] : [], db);
    await jobs[NEXT_JOB]!([], db);
    expect(await db.$count(categoryRuns)).toBe(0);
    expect(await db.$count(jobRuns)).toBe(0);
    expect(await db.$count(jobRequests)).toBe(0);
    expect(printed.join()).toContain('switched off');
  });

  it('sends nothing without a key', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', undefined);
    await jobs.categories!(['--all'], db);
    expect(await db.$count(categoryRuns)).toBe(0);
    expect(printed.join()).toContain('ANTHROPIC_API_KEY is not set');
  });

  it('waits for the first run to be started by hand', async () => {
    const api = standIn(sport);
    await films(1, 3);
    await run('daily', api);
    expect(api.calls).toEqual([]);
    expect(printed.join()).toContain('no run over the catalogue yet');
  });

  it('judges each title once: a second run makes no call', async () => {
    const api = standIn(sport);
    await films(1, 25);
    await run('all', api);
    expect(api.calls).toEqual(['batch']);
    api.end();
    await run('next', api, later(10));
    expect(await judged()).toHaveLength(25);
    api.calls.length = 0;
    for (const command of ['all', 'daily', 'next'] as const) await run(command, api, later(20));
    expect(api.calls).toEqual([]);
    expect(await calls()).toHaveLength(1);
  });

  it('books the most a batch can cost, and the real cost once it is known', async () => {
    const api = standIn(sport);
    await films(1, 20);
    await run('all', api);
    const [open] = await calls();
    // Two requests of 12,000 output tokens at $5 a million, and their input
    expect(open!.reservedUsd).toBeGreaterThan(0.12);
    expect(open!.costUsd).toBeNull();
    api.end();
    await run('next', api, later(10));
    // 2 × (10,000 × $1 + 3,000 × $5) / 1,000,000
    expect((await calls())[0]!.costUsd).toBeCloseTo(0.05, 6);
  });

  it('keeps a run under its limit, whatever the replies cost, and says what waits', async () => {
    // Room for one request at its most, not for two
    configure({ maxPerRunUsd: 0.1 });
    const api = standIn(sport);
    await films(1, 30);
    await run('all', api);
    expect((await calls()).map((call) => call.reservedUsd < 0.1)).toEqual([true]);
    expect(api.titles).toHaveLength(10);
    api.end();
    await run('next', api, later(10));
    api.end();
    await run('next', api, later(20));
    // After one request of $0.025 the next at its most still fits, after two no more
    expect(await db.$count(categoryRuns, isNull(categoryRuns.finishedAt))).toBe(0);
    const paid = (await calls()).reduce((sum, call) => sum + call.costUsd!, 0);
    expect(paid).toBeLessThanOrEqual(0.1);
    expect(printed.join()).toMatch(/stopped at a limit .*titles wait/);
  });

  it('keeps a month under its limit over all its runs, and starts afresh in the next', async () => {
    configure({ maxPerMonthUsd: 0.1 });
    const api = standIn(sport);
    await films(1, 100);
    for (let i = 0; i < 6; i++) {
      await run('all', api, later(i * 20));
      api.end();
      await run('next', api, later(i * 20 + 10));
      api.end();
    }
    await run('next', api, later(300));
    const paid = (await calls()).reduce((sum, call) => sum + (call.costUsd ?? call.reservedUsd), 0);
    expect(paid).toBeLessThanOrEqual(0.1);
    const sent = api.titles.length;
    await run('all', api, new Date('2027-01-02T05:55:00Z'));
    expect(api.titles.length).toBeGreaterThan(sent);
  });

  it('counts a request that may have been paid for at its most, also when the process died', async () => {
    const api = standIn(sport);
    await films(1, 3);
    await afterFirstRun(api);
    await films(4, 5, NOW);
    api.trouble.push({ path: 'message', kind: 'lost', times: 1 });
    await expect(run('daily', api)).rejects.toThrow('no connection');
    const last = (await calls()).at(-1)!;
    expect(last.costUsd).toBe(last.reservedUsd);

    // As a killed process leaves it
    await db.update(categoryCalls).set({ closedAt: null, costUsd: null }).where(eq(categoryCalls.id, last.id));
    await db.update(categoryCallTitles).set({ outcome: null }).where(eq(categoryCallTitles.callId, last.id));
    await run('next', api, later(10));
    expect((await calls()).find((call) => call.id === last.id)!.costUsd).toBe(last.reservedUsd);
    expect(await judged()).toHaveLength(5);
  });

  it('does not run twice at once', async () => {
    const api = standIn(sport);
    await films(1, 3);
    const results = await Promise.allSettled([run('all', api), run('all', api)]);
    expect(results.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(api.calls).toEqual(['batch']);
  });
});

describe('a batch', () => {
  it('is handed over and left, and taken in by a later run, however long it takes', async () => {
    const api = standIn(sport);
    await films(1, 12);
    await run('all', api);
    expect(await judged()).toEqual([]);
    expect(await db.select().from(jobRequests)).toMatchObject([{ jobName: NEXT_JOB, notBefore: later(params.category_poll_minutes) }]);
    await run('next', api, later(10));
    expect(api.calls).toEqual(['batch', 'look']);
    api.end();
    await run('daily', api, later(1440));
    expect(await judged()).toHaveLength(12);
    expect(await membersOf('sport')).toHaveLength(12);
  });

  it('is followed by the next until the catalogue is judged', async () => {
    settings.category_batch_requests = 1;
    const api = standIn(sport);
    await films(1, 25);
    await run('all', api);
    for (let i = 1; i <= 4; i++) {
      api.end();
      await run('next', api, later(i * 10));
    }
    expect(api.batches.size).toBe(3);
    expect(await judged()).toHaveLength(25);
    expect(await db.$count(categoryRuns, isNull(categoryRuns.finishedAt))).toBe(0);
    // Most voted first
    expect(api.titles.slice(0, 2)).toEqual(['Film 1', 'Film 2']);
  });

  it('whose reply was lost is found again and not sent twice', async () => {
    const api = standIn(sport);
    api.clock = () => NOW;
    await films(1, 5);
    api.trouble.push({ path: 'batch', kind: 'lost', times: 1 });
    await expect(run('all', api)).rejects.toThrow('no connection');
    expect((await calls())[0]!.batchId).toBeNull();
    await run('next', api, later(30));
    api.end();
    await run('next', api, later(40));
    expect(api.batches.size).toBe(1);
    expect(await judged()).toHaveLength(5);
  });

  it('that never reached the API costs nothing and is sent again', async () => {
    const api = standIn(sport);
    await films(1, 5);
    api.trouble.push({ path: 'batch', kind: 'broken', times: 1 });
    await expect(run('all', api)).rejects.toThrow('no connection');
    // Too early to be sure
    await run('next', api, later(5));
    expect(api.batches.size).toBe(0);
    await run('next', api, later(11));
    expect((await calls())[0]!.costUsd).toBe(0);
    expect(api.batches.size).toBe(1);
  });

  it('of another program on the same key is left alone', async () => {
    const api = standIn(sport);
    api.clock = () => NOW;
    await films(1, 2);
    api.trouble.push({ path: 'batch', kind: 'broken', times: 1 });
    await expect(run('all', api)).rejects.toThrow();
    api.batches.set('msgbatch_other', { created: later(1).toISOString(), ended: true, requests: [{ custom_id: 'mine-1', params: { system: '', model: '', max_tokens: 1, messages: [{ content: '[]' }] } }] });
    await run('next', api, later(20));
    expect((await calls()).map((call) => call.batchId)).toEqual([null, 'msgbatch_2']);
  });

  it('that found no network costs nothing and is sent at the next look', async () => {
    const api = standIn(sport);
    await films(1, 5);
    api.trouble.push({ path: 'batch', kind: 'down', times: 1 });
    await expect(run('all', api)).rejects.toThrow('no connection');
    expect((await calls())[0]!.costUsd).toBe(0);
    await run('next', api, later(5));
    expect(api.batches.size).toBe(1);
  });

  it('is found again also when the two clocks are hours apart', async () => {
    const api = standIn(sport);
    api.clock = () => later(-300);
    await films(1, 5);
    api.trouble.push({ path: 'batch', kind: 'lost', times: 1 });
    await expect(run('all', api)).rejects.toThrow('no connection');
    api.end();
    await run('next', api, later(30));
    expect(api.batches.size).toBe(1);
    expect(await judged()).toHaveLength(5);
  });

  it('the API does not know, as with another key, stays booked, and only a person sends its titles again', async () => {
    settings.category_new_per_run = 3;
    const api = standIn(sport);
    await films(1, 5);
    await run('all', api);
    api.trouble.push({ path: 'any', kind: 404, times: 1 });
    await expect(run('all', api, later(10))).rejects.toThrow('was the key changed?');
    await run('next', api, later(20));
    await run('daily', api, later(30));
    expect(api.titles).toHaveLength(5);
    const [call] = await calls();
    expect(call!.costUsd).toBe(call!.reservedUsd);
    await run('all', api, later(40));
    expect(api.titles).toHaveLength(10);
  });

  it('is looked at again though the process died before it could ask for that', async () => {
    const api = standIn(sport);
    await films(1, 2);
    await run('all', api);
    await db.delete(jobRequests);
    let waiting: boolean | undefined;
    const ended = api.client.ended;
    api.client.ended = async (batchId) => {
      waiting = await hasWaitingRequest(later(20));
      return ended(batchId);
    };
    await run('next', api, later(10));
    expect(waiting).toBe(true);
  });

  it('refused for good ends the run, and refused for now does not', async () => {
    const api = standIn(sport);
    await films(1, 2);
    api.trouble.push({ path: 'batch', kind: 529, times: 1 });
    await expect(run('all', api)).rejects.toThrow('529');
    expect(await db.$count(categoryRuns, isNull(categoryRuns.finishedAt))).toBe(1);
    api.trouble.push({ path: 'batch', kind: 401, times: 1 });
    await expect(run('next', api, later(10))).rejects.toThrow('401');
    expect(await db.$count(categoryRuns, isNull(categoryRuns.finishedAt))).toBe(0);
    expect((await calls()).map((call) => call.costUsd)).toEqual([0, 0]);
  });

  it('that cannot be read for now is read later, and paid for once', async () => {
    const api = standIn(sport);
    await films(1, 2);
    await run('all', api);
    api.end();
    api.trouble.push({ path: 'any', kind: 401, times: 1 });
    await expect(run('next', api, later(10))).rejects.toThrow('401');
    await run('next', api, later(20));
    expect(await judged()).toHaveLength(2);
    expect(api.batches.size).toBe(1);
  });

  it('is still taken in once the feature is switched off, and nothing more is sent', async () => {
    settings.category_batch_requests = 1;
    const api = standIn(sport);
    await films(1, 15);
    await run('all', api);
    api.end();
    configure({ enabled: false });
    await run('next', api, later(10));
    expect(await judged()).toHaveLength(10);
    expect(api.batches.size).toBe(1);
    expect(await db.$count(categoryRuns, isNull(categoryRuns.finishedAt))).toBe(0);
  });
});

describe('an answer that is no use', () => {
  const refusal = () => ({ stop_reason: 'refusal', content: [] });
  it.each([
    ['a refusal', refusal],
    ['one cut off', () => ({ stop_reason: 'max_tokens' })],
    ['one that broke the schema', () => ({ stop_reason: 'schema_enforcement_failed', content: [] })],
    ['no JSON', () => ({ content: [{ type: 'text', text: 'Sorry' }] })],
    ['a category nobody asked about', () => ({ content: [{ type: 'text', text: '{"titles":[{"number":1,"categories":[{"category":"golf","reason":"","verdict":"about"}]}]}' }] })],
    ['titles put in no category', () => ({ content: [{ type: 'text', text: '{"titles":[{"number":1,"categories":[]},{"number":2,"categories":[]},{"number":3,"categories":[]}]}' }] })],
    ['nothing it is sure of', () => ({ content: [{ type: 'text', text: '{"titles":[{"number":1,"categories":[{"category":"sport","reason":"","verdict":"unsure"}]}]}' }] })],
    ['a number nobody asked about', () => ({ content: [{ type: 'text', text: '{"titles":[{"number":7,"categories":[]}]}' }] })],
  ])('leaves the titles their rules: %s', async (_case, reply) => {
    const api = standIn(sport);
    await films(1, 3);
    await db.insert(genres).values({ id: 35, name: 'Comedy' });
    await db.insert(titleGenres).values({ titleId: id(1), genreId: 35 });
    api.reply = reply;
    await run('all', api);
    api.end();
    await run('next', api, later(10));
    expect(await judged()).toEqual([]);
    expect(await membersOf('comedy')).toEqual([id(1)]);
    // It was paid for, and is booked
    expect((await calls())[0]!.costUsd).toBeGreaterThan(0);
  });

  it('is asked for again alone, and no more than three times', async () => {
    const api = standIn(sport);
    await films(1, 3);
    api.reply = refusal;
    for (let i = 0; i < 6; i++) {
      await run('all', api, later(i * 20));
      api.end();
      await run('next', api, later(i * 20 + 10));
      api.end();
    }
    expect([...api.batches.values()].map((batch) => batch.requests.length)).toEqual([1, 3]);
    const tries = await db.select().from(categoryCallTitles).where(eq(categoryCallTitles.titleId, id(1)));
    expect(tries.map((one) => one.outcome)).toEqual(['failed', 'failed', 'failed']);
    api.calls.length = 0;
    await run('all', api, later(300));
    expect(api.calls).toEqual([]);
  });

  it('for one title does not cost the others theirs', async () => {
    const api = standIn(sport);
    await films(1, 2);
    api.reply = () => ({ content: [{ type: 'text', text: '{"titles":[{"number":2,"categories":[{"category":"sport","reason":"","verdict":"about"}]}]}' }] });
    await run('all', api);
    api.end();
    await run('next', api, later(10));
    expect(await judged()).toEqual([id(2)]);
  });
});

describe('new titles', () => {
  it('have their categories before the next rebuild, also after an outage the day before', async () => {
    const api = standIn((title) => [{ category: title.name === 'Film 5' ? 'sport' : 'drama' }]);
    await films(1, 3);
    await afterFirstRun(api);
    await films(4, 5, NOW);
    api.trouble.push({ path: 'any', kind: 'down', times: 1 });
    await expect(run('daily', api)).rejects.toThrow('no connection');
    // The rules hold meanwhile
    expect(await judged()).toHaveLength(3);
    await run('daily', api, later(1440));
    expect(await judged()).toHaveLength(5);
    expect(await membersOf('sport')).toEqual([id(5)]);
    expect(api.batches.size).toBe(1);
  });

  it('that no row can hold are not paid for, unless someone chose them', async () => {
    const api = standIn();
    await films(1, 1);
    await afterFirstRun(api);
    await films(2, 4, NOW);
    await db.update(imdbRatings).set({ voteCount: 10 }).where(eq(imdbRatings.imdbId, id(2)));
    await db.update(imdbRatings).set({ averageRating: 2 }).where(eq(imdbRatings.imdbId, id(3)));
    await db.update(imdbRatings).set({ voteCount: 10 }).where(eq(imdbRatings.imdbId, id(4)));
    await db.insert(titleSources).values({ titleId: id(4), source: 'added' });
    await run('daily', api);
    expect(api.titles).toEqual(['Film 4']);
  });

  it('are taken newest first when more wait than a day may judge, and the rest is left to a full run', async () => {
    settings.category_new_per_run = 3;
    const api = standIn();
    await films(1, 1);
    await afterFirstRun(api);
    await films(2, 9);
    await films(10, 12, later(-60));
    await run('daily', api);
    expect(api.titles.sort()).toEqual(['Film 10', 'Film 11', 'Film 12']);
    expect(printed.join()).toContain('8 titles wait for "categories --all"');
  });

  it('are judged while the first run is still on its way, and its own titles are not paid for twice', async () => {
    settings.category_batch_requests = 1;
    const api = standIn();
    await films(1, 15);
    await run('all', api);
    await films(20, 20, later(60));
    await run('daily', api, later(1440));
    expect(api.titles.slice(10)).toEqual(['Film 20']);
  });

  it('whose reply is lost each time are not paid for more than three times', async () => {
    const api = standIn(sport);
    await films(1, 1);
    await afterFirstRun(api);
    await films(2, 2, NOW);
    api.trouble.push({ path: 'message', kind: 'lost', times: 9 });
    for (let day = 0; day < 6; day++) await run('daily', api, later(day * 10)).catch(() => {});
    expect(api.titles).toEqual(['Film 2', 'Film 2', 'Film 2']);
    const late = (await calls()).slice(1);
    expect(late.map((call) => call.costUsd === call.reservedUsd)).toEqual([true, true, true]);
  });

  it('are asked about however many days there was no network, which costs nothing', async () => {
    const api = standIn(sport);
    await films(1, 1);
    await afterFirstRun(api);
    await films(2, 2, NOW);
    api.trouble.push({ path: 'message', kind: 'down', times: 5 });
    for (let day = 0; day < 5; day++) await expect(run('daily', api, later(day * 10))).rejects.toThrow('no connection');
    await run('daily', api, later(60));
    expect(await judged()).toHaveLength(2);
    expect((await calls()).slice(1, 6).map((call) => call.costUsd)).toEqual([0, 0, 0, 0, 0]);
  });

  it('are asked about again after a busy answer, which costs nothing', async () => {
    const api = standIn(sport);
    await films(1, 1);
    await afterFirstRun(api);
    await films(2, 2, NOW);
    api.trouble.push({ path: 'message', kind: 529, times: 1 });
    await categories(db, { command: 'daily' }, { client: api.client, now: NOW, retryMs: [0] });
    expect(await judged()).toHaveLength(2);
    expect(await calls()).toHaveLength(2);
  });
});

describe('a title is judged again', () => {
  const setup = async () => {
    const api = standIn(sport);
    await films(1, 2);
    await db.insert(genres).values({ id: 35, name: 'Comedy' });
    await db.insert(keywords).values({ id: 1, name: 'boxing' });
    await afterFirstRun(api);
    return api;
  };

  it('when its overview or its genres change, and not for a keyword', async () => {
    const api = await setup();
    await db.insert(titleKeywords).values({ titleId: id(1), keywordId: 1 });
    await run('daily', api);
    expect(api.titles).toEqual([]);
    await db.update(titles).set({ overview: 'Another.' }).where(eq(titles.imdbId, id(1)));
    await run('daily', api, later(10));
    await db.insert(titleGenres).values({ titleId: id(2), genreId: 35 });
    await run('daily', api, later(20));
    expect(api.titles).toEqual(['Film 1', 'Film 2']);
    // Each replaced its earlier judgement
    expect(await judged()).toHaveLength(2);
  });

  it('not for what IMDb gives it, which acts on the stored judgement, nor for how the model is told of it', async () => {
    const api = await setup();
    const { categoryVersions } = await import('../db/schema/index.js');
    // The wording of the first paid run, from before the model was told of IMDb's genres
    expect(await db.select({ hash: categoryVersions.hash }).from(categoryVersions)).toEqual([
      { hash: '3d50899c04217258d3a46d357082bee3ad492d7b3818695662d39b06833f4ef1' },
    ]);
    const stored = async () => [await db.select().from(titleJudgements), await db.select().from(titleCategories)];
    const before = await stored();
    await db.insert(titleImdbGenres).values([{ titleId: id(1), genre: 'Horror' }, { titleId: id(2), genre: 'Music' }]);
    expect(await membersOf('horror')).toEqual([id(1)]);
    expect(await membersOf('music')).toEqual([]);
    expect(await membersOf('sport')).toEqual([id(1), id(2)]);
    for (const command of ['daily', 'all', 'next'] as const) await run(command, api, later(10));
    expect(api.calls).toEqual([]);
    await categoriesStatus(db, NOW);
    expect(printed.join('\n')).toContain('2 titles can reach a row: 2 judged, 0 not yet');
    expect(printed.join()).not.toContain('earlier definitions');
    expect(await stored()).toEqual(before);
  });

  it('not for a hundred corrections, by whichever order', async () => {
    const api = standIn(sport);
    await films(1, 100);
    await afterFirstRun(api);
    expect(await judged()).toHaveLength(100);
    for (let n = 1; n <= 100; n++) await writeCorrection(db, { titleId: id(n), category: n % 2 ? 'sport' : 'drama', belongs: n % 2 === 0, userId: null });
    for (const command of ['daily', 'next', 'all', 'next'] as const) await run(command, api);
    expect(api.calls).toEqual([]);
    expect(await membersOf('drama')).toHaveLength(50);
  });

  it('when a definition changes, by a run started by hand', async () => {
    const api = await setup();
    // As if today's definitions were others
    const [version] = await db.select().from(categoryRuns);
    const { categoryVersions } = await import('../db/schema/index.js');
    await db.update(categoryVersions).set({ hash: 'earlier' }).where(eq(categoryVersions.id, version!.versionId));
    await run('daily', api);
    expect(api.titles).toEqual([]);
    expect(printed.join()).toContain('2 titles were judged by earlier definitions');
    expect(await membersOf('sport')).toHaveLength(2);
    await run('all', api, later(10));
    expect(api.titles).toHaveLength(2);
  });
});

describe('what a run is checked by', () => {
  it('records what joined and left, and warns of more than a fifth', async () => {
    const api = standIn(sport);
    await films(1, 6);
    await db.insert(genres).values({ id: 35, name: 'Comedy' });
    await db.insert(titleGenres).values(Array.from({ length: 6 }, (_, i) => ({ titleId: id(i + 1), genreId: 35 })));
    await afterFirstRun(api);
    const changes = await db.select().from(categoryRunChanges);
    expect(changes.filter((one) => one.category === 'sport' && one.joined)).toHaveLength(6);
    expect(changes.filter((one) => one.category === 'comedy' && !one.joined)).toHaveLength(6);
    expect(printed.join('\n')).toContain('changed by more than a fifth: comedy +0 -6, sport +6 -0');
  });

  it('records no title as leaving a category that IMDb puts it in', async () => {
    const api = standIn(sport);
    await films(1, 1);
    await db.insert(genres).values({ id: 27, name: 'Horror' });
    await db.insert(titleGenres).values({ titleId: id(1), genreId: 27 });
    await db.insert(titleImdbGenres).values({ titleId: id(1), genre: 'Horror' });
    await afterFirstRun(api);
    expect(await db.select().from(categoryRunChanges)).toMatchObject([{ category: 'sport', joined: true }]);
  });

  it('records for everybody what the models said, whatever this household had put right', async () => {
    const api = standIn(sport);
    await films(1, 2);
    await writeCorrection(db, { titleId: id(1), category: 'sport', belongs: false, userId: null });
    await afterFirstRun(api);
    expect(await db.select().from(categoryRunChanges).orderBy(categoryRunChanges.titleId)).toMatchObject([
      { titleId: id(1), category: 'sport', joined: true },
      { titleId: id(2), category: 'sport', joined: true },
    ]);
    // Which stands for the household all the same
    expect(await membersOf('sport')).toEqual([id(2)]);
  });

  it('names every judgement that goes against a named case or a correction, which stands', async () => {
    const [snatch] = namedCases;
    const api = standIn(sport);
    await films(1, 1);
    await db.insert(titles).values({ imdbId: snatch!.titleId, name: snatch!.name, type: 'movie', enrichedAt: NOW });
    await db.insert(imdbRatings).values({ imdbId: snatch!.titleId, averageRating: 8, voteCount: 900_000 });
    await writeCorrection(db, { titleId: id(1), category: 'sport', belongs: false, userId: null });
    await afterFirstRun(api);
    const said = printed.filter((line) => line.includes('against a named case'));
    expect(said).toEqual([
      `categories: against a named case or a correction: Snatch (${snatch!.titleId}) is not under crime`,
      `categories: against a named case or a correction: Snatch (${snatch!.titleId}) is not under gangsters`,
      `categories: against a named case or a correction: Snatch (${snatch!.titleId}) is under sport`,
      `categories: against a named case or a correction: Film 1 (${id(1)}) is under sport`,
    ]);
    expect(await membersOf('sport')).toEqual([snatch!.titleId]);
  });
});

describe('the scheduler', () => {
  it('starts no judging close before a chain, and asks for it once however often it is wanted', async () => {
    await judgeSoon(db);
    await judgeSoon(db);
    expect(await db.$count(jobRequests)).toBe(1);
    expect(await hasWaitingRequest(new Date(), 'all', 'queue')).toBe(false);
    expect(await claimRequest(new Date(), 'answers', 'queue')).toMatchObject({ jobName: NEXT_JOB });
  });

  it('is asked for nothing while it is off', async () => {
    configure({ enabled: false });
    await judgeSoon(db);
    expect(await db.$count(jobRequests)).toBe(0);
  });
});

it('carries judgements to another database, where they are not paid for again', async () => {
  const api = standIn(() => [{ category: 'sport' }, { category: 'drama', verdict: 'unsure' }]);
  await films(1, 4);
  await afterFirstRun(api);
  const folder = mkdtempSync(join(tmpdir(), 'stralgo-t077-'));
  const home = process.cwd();
  process.chdir(folder);
  try {
    await jobs.categories!(['--export'], db);
  } finally {
    process.chdir(home);
  }
  const file = join(folder, /\.private\S+/.exec(printed.at(-1)!)![0]);
  expect(readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(4);
  const before = await db.select().from(titleCategories).orderBy(asc(titleCategories.titleId), asc(titleCategories.category));

  await db.delete(titleJudgements);
  await db.delete(categoryCallTitles);
  await db.delete(categoryCalls);
  await db.delete(categoryRunChanges);
  await db.delete(categoryRuns);
  await db.update(titles).set({ overview: 'Changed since.' }).where(eq(titles.imdbId, id(4)));
  await jobs.categories!(['--import', file], db);
  await jobs.categories!(['--import', file], db);
  expect(await judged()).toEqual([id(1), id(2), id(3)]);
  expect(await db.select().from(titleCategories).orderBy(asc(titleCategories.titleId), asc(titleCategories.category))).toEqual(before.slice(0, 6));
  await run('all', api);
  expect(api.titles).toEqual(['Film 4']);
});

it('judges a list of titles by hand, whatever their rating', async () => {
  const api = standIn(sport);
  await films(1, 3);
  await db.delete(imdbRatings);
  await categories(db, { command: 'titles', titleIds: [id(2)] }, { client: api.client, now: NOW });
  api.end();
  await run('next', api, later(10));
  expect(await judged()).toEqual([id(2)]);
  expect(await db.$count(categoryRuns, isNull(categoryRuns.finishedAt))).toBe(0);
});

it('says what is judged, what waits and what it costs, and sends nothing', async () => {
  await films(1, 20);
  await categoriesStatus(db, NOW);
  expect(printed.join('\n')).toMatch(/20 titles can reach a row: 0 judged, 20 not yet\n.*about \$0\.05, at most \$0\.1\d\n.*this month \$0\.00 of \$50\.00/);
});

it('shows the run over the catalogue that is under way beside a small one that came after it', async () => {
  await films(1, 20);
  const api = standIn(sport);
  await run('all', api);
  await films(21, 22, later(1));
  await run('daily', api, later(2));
  printed.length = 0;
  await categoriesStatus(db, later(3));
  const shown = printed.filter((line) => line.startsWith('categories: run '));
  expect(shown).toHaveLength(2);
  expect(shown[0]).toMatch(/run 1 \(all\) .*under way: 0 titles judged.*20 titles with the API since .*, at most \$0\.1\d/);
  expect(shown[1]).toMatch(/run 2 \(new\) .*over .*: 2 titles judged/);
});

it.each([['--everything'], ['--titles'], ['--all', 'now']])('refuses the arguments %j', (...args) => {
  expect(() => parseCategoryArgs(args)).toThrow('Usage: categories');
});
