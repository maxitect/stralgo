import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc, eq, isNull } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveChoice } from '../db/ai-settings.js';
import { writeCorrection } from '../db/categories.js';
import {
  categoryCalls,
  categoryCallTitles,
  categoryCorrections,
  categoryRunChanges,
  categoryRuns,
  categoryVersions,
  genres,
  imdbRatings,
  jobRequests,
  jobRuns,
  titleCategories,
  titleGenres,
  titleImdbGenres,
  titleJudgements,
  titleProbabilities,
  titles,
  titleSources,
} from '../db/schema/index.js';
import { readListedTitles } from '../db/tastes.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { listed } from '../engine/concepts.js';
import { params } from '../engine/params.js';
import { jevHash, mostJevUsd } from '../sources/jev.js';
import { standIn } from '../sources/test-category-api.js';
import { standInJev } from '../sources/test-jev.js';
import { categories, categoriesStatus, NEXT_JOB } from './categories.js';
import { jobs } from './registry.js';

const db = useTestDb();
const settings = params as unknown as Record<string, number>;
const NOW = new Date('2026-12-27T05:55:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const id = (n: number) => `tt99${String(n).padStart(5, '0')}`;

function configure(parts: object = {}, viewers = [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }]) {
  const path = join(mkdtempSync(join(tmpdir(), 'stralgo-t098-')), 'config.json');
  const settings = { enabled: true, runtime: 'jev', maxPerRunUsd: 50, maxPerMonthUsd: 50, ...parts };
  writeFileSync(path, JSON.stringify({ viewers, region: 'GB', categories: settings }));
  vi.stubEnv('CONFIG_PATH', path);
}

/** Invented comedies by the rules, `from` to `to`, that a row could hold. */
async function films(from: number, to: number, seen = new Date('2026-12-01T00:00:00Z')) {
  const numbers = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  await db.insert(titles).values(
    numbers.map((n) => ({ imdbId: id(n), name: `Film ${n}`, type: 'movie' as const, overview: `About ${n}.`, enrichedAt: seen })),
  );
  await db.insert(imdbRatings).values(numbers.map((n) => ({ imdbId: id(n), averageRating: 8, voteCount: 100_000 - n })));
  await db.insert(titleSources).values(numbers.map((n) => ({ titleId: id(n), source: 'tmdb_discover' as const, firstSeenAt: seen })));
  await db.insert(genres).values({ id: 35, name: 'Comedy' }).onConflictDoNothing();
  await db.insert(titleGenres).values(numbers.map((n) => ({ titleId: id(n), genreId: 35 })));
}

type Jev = ReturnType<typeof standInJev>;
const run = (command: 'daily' | 'next' | 'all', jev: Jev, now = NOW, claude = standIn()) =>
  categories(db, { command }, { client: claude.client, jev: jev.client, now, retryMs: [] });
const membersOf = async (slug: string) => [...(await readListedTitles(db, listed.filter((one) => one.slug === slug))).get(slug)!].sort();
const judged = async () => (await db.select().from(titleJudgements).orderBy(asc(titleJudgements.titleId))).map((one) => one.titleId);
const calls = () => db.select().from(categoryCalls).orderBy(asc(categoryCalls.id));
const sport = () => ({ sport: 0.9 });

/** Films 1 to `to`, sorted by Claude in the run over the catalogue. */
async function sortedByClaude(to: number) {
  await saveChoice(db, { feature: 'categories', enabled: true, provider: 'api' });
  await films(1, to);
  const claude = standIn(() => [{ category: 'drama' }, { category: 'horror', verdict: 'unsure' }]);
  await categories(db, { command: 'all' }, { client: claude.client, now: later(-1440) });
  claude.end();
  await categories(db, { command: 'next' }, { client: claude.client, now: later(-1430) });
  await saveChoice(db, { feature: 'categories', enabled: true, provider: 'jev' });
  claude.calls.length = claude.titles.length = 0;
  return claude;
}

let printed: string[];
const kept = { ...params };
beforeEach(async () => {
  printed = [];
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => void printed.push(args.join(' ')));
  }
  // Whatever slips past the stand-ins must not reach the network
  vi.stubGlobal('fetch', () => Promise.reject(new Error('A test reached for the network')));
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
  vi.stubEnv('TYPESAFE_API_KEY', 'jev-test-key');
  configure();
  await ensureViewers(db, { viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  Object.assign(settings, kept);
});

describe('a new title', () => {
  it('has its categories before the next rebuild, with the probabilities and the cut', async () => {
    const claude = await sortedByClaude(2);
    const jev = standInJev(() => ({ sport: 0.9, thriller: 0.7499, war: 0.75, music: 0.0499 }));
    await films(3, 3, NOW);
    expect(await run('next', jev, NOW, claude)).toEqual({ rowsWritten: 1 });
    expect(jev.names()).toEqual(['Film 3']);
    expect(claude.calls).toEqual([]);
    expect([await membersOf('sport'), await membersOf('war'), await membersOf('thriller')]).toEqual([[id(3)], [id(3)], []]);
    // The rules had it as one
    expect(await membersOf('comedy')).toEqual([]);
    expect(await db.select().from(titleProbabilities).orderBy(asc(titleProbabilities.category))).toEqual([
      { titleId: id(3), category: 'sport', probability: 0.9 },
      { titleId: id(3), category: 'thriller', probability: 0.7499 },
      { titleId: id(3), category: 'war', probability: 0.75 },
    ]);
    const last = (await db.select().from(categoryRuns).orderBy(asc(categoryRuns.id))).at(-1);
    expect(last).toMatchObject({ kind: 'new', provider: 'jev', model: 'jev-1.16.0', finishedAt: NOW });
    expect((await calls()).at(-1)!.costUsd).toBeCloseTo(0.000319, 6);
    const changes = await db.select().from(categoryRunChanges).where(eq(categoryRunChanges.runId, last!.id));
    expect(changes.map(({ category, joined }) => `${category} ${joined}`).sort()).toEqual(['comedy false', 'sport true', 'war true']);
  });

  it.each([{ kind: 'down' as const }, { kind: 'lost' as const }, { kind: 503 }, { kind: 529 }])(
    'keeps the rules while Jev is out ($kind), however long, and is asked again',
    async ({ kind }) => {
      await sortedByClaude(1);
      const jev = standInJev(sport);
      await films(2, 2, NOW);
      jev.trouble.push({ kind, times: 5 });
      for (let i = 0; i < 5; i++) await expect(run('daily', jev, later(i * 10))).rejects.toThrow(/Jev/);
      expect(await membersOf('comedy')).toEqual([id(2)]);
      expect(await judged()).toEqual([id(1)]);
      // What may have been billed is booked at its most
      const booked = kind === 'lost' || kind === 503 ? Number(mostJevUsd.toFixed(6)) : 0;
      expect((await calls()).slice(1).map(({ costUsd }) => costUsd)).toEqual(Array(5).fill(booked));
      await run('daily', jev, later(60));
      expect(await membersOf('sport')).toEqual([id(2)]);
      expect(await membersOf('comedy')).toEqual([]);
    },
  );

  it('that Jev puts in no category keeps the rules, and is not paid for again', async () => {
    await sortedByClaude(1);
    const jev = standInJev(() => ({ sport: 0.6 }));
    await films(2, 2, NOW);
    await run('daily', jev);
    await run('daily', jev, later(1440));
    expect(jev.requests).toHaveLength(1);
    expect(await membersOf('comedy')).toEqual([id(2)]);
    expect(await db.$count(titleProbabilities)).toBe(1);
  });

  it('whose reply is no use is asked about three times and no more', async () => {
    await sortedByClaude(1);
    const jev = standInJev();
    jev.reply = () => ({ model: 'jev-1.16.0', answers: {}, usage: { input_tokens: 7600 } });
    await films(2, 2, NOW);
    for (let i = 0; i < 5; i++) await run('daily', jev, later(i * 10));
    expect(jev.requests).toHaveLength(3);
    expect(await membersOf('comedy')).toEqual([id(2)]);
  });

  it('belongs where IMDb’s genre or a person says so, whatever Jev says', async () => {
    await sortedByClaude(1);
    await films(2, 2, NOW);
    await db.insert(titleImdbGenres).values({ titleId: id(2), genre: 'Horror' });
    await writeCorrection(db, { titleId: id(2), category: 'sport', belongs: false, userId: null });
    await run('daily', standInJev(() => ({ sport: 0.99, horror: 0.1 })));
    expect(await membersOf('horror')).toEqual([id(2)]);
    expect(await membersOf('sport')).toEqual([]);
  });
});

describe('a new cut', () => {
  it('needs no new run: the next look puts it beside the answers there are', async () => {
    await sortedByClaude(1);
    const jev = standInJev(() => ({ sport: 0.9, thriller: 0.6 }));
    await films(2, 2, NOW);
    await run('daily', jev);
    expect(await membersOf('thriller')).toEqual([]);
    settings.jev_cut = 0.55;
    await run('daily', jev, later(10));
    expect(await membersOf('thriller')).toEqual([id(2)]);
    settings.jev_cut = 0.95;
    // Also once Claude is chosen again
    await saveChoice(db, { feature: 'categories', enabled: true, provider: 'api' });
    await run('daily', jev, later(20));
    expect(await membersOf('sport')).toEqual([]);
    expect(await membersOf('comedy')).toEqual([id(2)]);
    expect(jev.requests).toHaveLength(1);
  });
});

describe('a switch', () => {
  const stored = async () => ({
    judgements: await db.select().from(titleJudgements).orderBy(asc(titleJudgements.titleId)),
    categories: await db.select().from(titleCategories).orderBy(asc(titleCategories.titleId), asc(titleCategories.category)),
    corrections: await db.select().from(categoryCorrections),
  });

  it('to Jev and back changes no judgement of Claude and no correction, whatever has changed since', async () => {
    const claude = await sortedByClaude(3);
    await writeCorrection(db, { titleId: id(1), category: 'sport', belongs: true, userId: null });
    // Both would have Claude judge again
    await db.update(titles).set({ overview: 'Another.' }).where(eq(titles.imdbId, id(1)));
    await db.update(categoryVersions).set({ hash: 'earlier' });
    const before = await stored();
    const jev = standInJev(sport);
    await films(4, 4, NOW);
    for (const [i, command] of (['daily', 'next', 'all', 'next'] as const).entries()) await run(command, jev, later(i * 10), claude);
    expect(jev.names()).toEqual(['Film 4']);
    const during = await stored();
    expect(during.judgements.filter(({ titleId }) => titleId !== id(4))).toEqual(before.judgements);
    expect({ ...during, judgements: [] }).toEqual({ ...before, judgements: [] });
    expect(printed.join()).not.toContain('earlier definitions');

    await saveChoice(db, { feature: 'categories', enabled: true, provider: 'api' });
    await db.update(titles).set({ overview: 'About 1.' }).where(eq(titles.imdbId, id(1)));
    await run('daily', jev, later(50), claude);
    expect(claude.calls).toEqual([]);
    expect(await stored()).toEqual(during);
    expect(await membersOf('sport')).toEqual([id(1), id(4)]);
  });

  it('back to Claude does not have it judge again what Jev sorted, also in a run by hand', async () => {
    const claude = await sortedByClaude(1);
    await films(2, 2, NOW);
    await run('daily', standInJev(sport));
    await saveChoice(db, { feature: 'categories', enabled: true, provider: 'api' });
    for (const command of ['daily', 'all', 'next'] as const) await run(command, standInJev(), later(10), claude);
    expect(claude.calls).toEqual([]);
    // One that changed is Claude's to judge from then on, and Jev's answers go
    await db.update(titles).set({ overview: 'Another.' }).where(eq(titles.imdbId, id(2)));
    await run('daily', standInJev(), later(20), claude);
    expect(claude.titles).toEqual(['Film 2']);
    expect(await db.$count(titleProbabilities)).toBe(0);
    expect(await membersOf('sport')).toEqual([]);
  });

  it('during a batch leaves it to Claude, whose answers are taken in, and Jev takes what is new', async () => {
    await saveChoice(db, { feature: 'categories', enabled: true, provider: 'api' });
    await films(1, 2);
    const claude = standIn();
    await run('all', standInJev(), later(-60), claude);
    await saveChoice(db, { feature: 'categories', enabled: true, provider: 'jev' });
    await films(3, 3, NOW);
    const jev = standInJev(sport);
    // Its key is gone meanwhile: that does not hold up Jev
    claude.trouble.push({ path: 'any', kind: 401, times: 1 });
    await expect(run('daily', jev, NOW, claude)).rejects.toThrow('401');
    expect(jev.names()).toEqual(['Film 3']);
    claude.end();
    await run('next', jev, later(10), claude);
    expect(await membersOf('drama')).toEqual([id(1), id(2)]);
    expect(await membersOf('sport')).toEqual([id(3)]);
    expect(jev.requests).toHaveLength(1);
    expect(claude.batches.size).toBe(1);
  });
});

describe('the run over the catalogue', () => {
  it('can be Jev’s, started by hand alone, one title a request, and then nothing is asked twice', async () => {
    const jev = standInJev(sport);
    await films(1, 12);
    await run('daily', jev);
    expect(jev.requests).toEqual([]);
    expect(printed.join()).toContain('no run over the catalogue yet');
    expect(await run('all', jev)).toEqual({ rowsWritten: 12 });
    // The scheduler comes back, finds none left and ends it
    expect(await db.select().from(jobRequests)).toMatchObject([{ jobName: NEXT_JOB }]);
    await run('next', jev, later(10));
    expect(await db.$count(categoryRuns, isNull(categoryRuns.finishedAt))).toBe(0);
    for (const command of ['all', 'daily', 'next'] as const) await run(command, jev, later(20));
    expect(jev.requests).toHaveLength(12);
    expect(await membersOf('sport')).toHaveLength(12);
  });

  it('asks nothing again for a hundred corrections', async () => {
    const jev = standInJev(sport);
    await films(1, 100);
    await run('all', jev);
    await run('next', jev, later(10));
    expect(jev.requests).toHaveLength(100);
    for (let n = 1; n <= 100; n++) await writeCorrection(db, { titleId: id(n), category: 'sport', belongs: false, userId: null });
    for (const command of ['daily', 'all', 'next'] as const) await run(command, jev, later(20));
    expect(jev.requests).toHaveLength(100);
    expect(await membersOf('sport')).toEqual([]);
  });

  it('asks nothing by itself when a question has changed, and only of Jev’s own by a run by hand', async () => {
    const jev = standInJev(sport);
    await films(1, 5);
    await run('all', jev);
    await run('next', jev, later(10));
    // As if today's questions were others
    await db.update(categoryVersions).set({ hash: 'earlier' }).where(eq(categoryVersions.hash, jevHash));
    for (const command of ['daily', 'next'] as const) await run(command, jev, later(20));
    expect(jev.requests).toHaveLength(5);
    await run('all', jev, later(30));
    expect(jev.requests).toHaveLength(10);
  });

  it('stops when its time is up and goes on at the next look', async () => {
    const jev = standInJev(sport);
    settings.category_new_minutes = -1;
    await films(1, 3);
    await run('all', jev);
    expect(jev.requests).toHaveLength(0);
    expect(await db.$count(categoryRuns, isNull(categoryRuns.finishedAt))).toBe(1);
    settings.category_new_minutes = 8;
    settings.category_new_at_once = 1;
    await run('next', jev, later(10));
    // Most voted first
    expect(jev.names()).toEqual(['Film 1', 'Film 2', 'Film 3']);
    expect(await judged()).toHaveLength(3);
  });

  it('waits out an outage, and ends when the key is refused', async () => {
    const jev = standInJev(sport);
    await films(1, 2);
    settings.category_new_at_once = 1;
    jev.trouble.push({ kind: 'down', times: 1 });
    await expect(run('all', jev)).rejects.toThrow('Jev did not answer');
    expect(await db.$count(categoryRuns, isNull(categoryRuns.finishedAt))).toBe(1);
    jev.trouble.push({ kind: 401, times: 1 });
    await expect(run('next', jev, later(10))).rejects.toThrow('401');
    expect(await db.$count(categoryRuns, isNull(categoryRuns.finishedAt))).toBe(0);
  });

  it('asks in the order of votes, whichever titles the household chose', async () => {
    settings.category_new_at_once = 1;
    await films(1, 3);
    await db.insert(titleSources).values({ titleId: id(3), source: 'library' });
    const jev = standInJev(sport);
    await run('all', jev);
    expect(jev.names()).toEqual(['Film 1', 'Film 2', 'Film 3']);
  });

  it('ends after a look that brought no reply of use, though each was paid for', async () => {
    const jev = standInJev();
    jev.reply = () => ({ model: 'jev-1.17.0', answers: {}, usage: { input_tokens: 7600 } });
    await films(1, 3);
    await run('all', jev);
    expect(await db.$count(categoryRuns, isNull(categoryRuns.finishedAt))).toBe(0);
    await run('next', standInJev(sport), later(10));
    expect(jev.requests).toHaveLength(3);
  });

  it('goes on with Jev after a change to Claude, and is paid for once', async () => {
    settings.category_new_minutes = -1;
    const jev = standInJev(sport);
    const claude = standIn();
    await films(1, 2);
    await run('all', jev);
    settings.category_new_minutes = 8;
    await saveChoice(db, { feature: 'categories', enabled: true, provider: 'api' });
    await run('next', jev, later(10), claude);
    expect(jev.requests).toHaveLength(2);
    expect(claude.calls).toEqual([]);
  });

  it('judges a list by hand too, whatever its ratings', async () => {
    const jev = standInJev(sport);
    await films(1, 3);
    await db.delete(imdbRatings);
    await categories(db, { command: 'titles', titleIds: [id(2)] }, { jev: jev.client, now: NOW });
    expect(await judged()).toEqual([id(2)]);
    expect(await db.$count(categoryRuns, isNull(categoryRuns.finishedAt))).toBe(0);
  });
});

describe('nothing is paid by accident', () => {
  it.each(['', '--all'])('without its key "categories %s" sends and records nothing, though Claude’s is there', async (flag) => {
    vi.stubEnv('TYPESAFE_API_KEY', undefined);
    await films(1, 2);
    await jobs.categories!(flag ? [flag] : [], db);
    await jobs[NEXT_JOB]!([], db);
    expect(await db.$count(categoryRuns)).toBe(0);
    expect(await db.$count(jobRuns)).toBe(0);
    expect(printed.join()).toContain('TYPESAFE_API_KEY is not set');
  });

  it.each([{ maxPerRunUsd: 0.01 }, { maxPerMonthUsd: 0.01 }])('stops at its own limit: %j', async (limit) => {
    configure(limit);
    // Every reply says that it cost the most it can
    const jev = standInJev();
    jev.reply = () => ({ model: 'jev-1.16.0', answers: {}, usage: { input_tokens: 64_000 } });
    await films(1, 40);
    await run('all', jev);
    expect(jev.requests).toHaveLength(3);
    const paid = (await calls()).reduce((sum, call) => sum + call.costUsd!, 0);
    expect(paid).toBeLessThanOrEqual(0.01);
    expect(printed.join()).toContain('stopped at a limit');
    expect(await db.$count(categoryRuns, isNull(categoryRuns.finishedAt))).toBe(0);
  });

  it('counts a title once: none is in two calls, and two runs at once are one', async () => {
    const jev = standInJev(sport);
    await films(1, 8);
    const results = await Promise.allSettled([run('all', jev), run('all', jev)]);
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(new Set(jev.names()).size).toBe(jev.requests.length);
    expect(await db.$count(categoryCallTitles)).toBe(8);
  });

  it('says what a run would cost at the standard price, and sends nothing', async () => {
    await films(1, 100);
    await categoriesStatus(db, NOW);
    expect(printed.join('\n')).toMatch(/switched on\n.*100 titles can reach a row: 0 judged, 100 not yet\n.*about \$0\.04, at most \$0\.27/);
  });
});

it('sends nothing about the household, and never logs the key', async () => {
  const jev = standInJev(sport);
  await films(1, 2);
  await db.insert(titleSources).values({ titleId: id(1), source: 'library' });
  await writeCorrection(db, { titleId: id(1), category: 'sport', belongs: false, userId: null });
  jev.trouble.push({ kind: 401, times: 1 });
  await run('all', jev).catch(() => {});
  await run('all', jev, later(10));
  for (const { model, state, questions, ...rest } of jev.requests) {
    expect(rest).toEqual({});
    expect(model).toBe('jev-1.16.0');
    expect(Object.keys(state)).toEqual(['name', 'year', 'type', 'genres', 'keywords', 'overview']);
    expect(JSON.stringify([state, questions])).not.toMatch(/alex|\bsam\b|library|tt\d{7}/i);
  }
  expect(printed.join()).not.toContain('jev-test-key');
  expect(await db.select({ hash: categoryVersions.hash }).from(categoryVersions)).toContainEqual({ hash: jevHash });
});

it('works for a household of one', async () => {
  configure({}, [{ slug: 'alex', name: 'Alex' }]);
  const jev = standInJev(sport);
  await films(1, 1);
  await run('all', jev);
  expect(await membersOf('sport')).toEqual([id(1)]);
});
