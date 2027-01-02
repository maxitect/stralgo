import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  categoryCalls,
  categoryCallTitles,
  categoryCorrections,
  categoryDefinitions,
  categoryRunChanges,
  categoryRuns,
  categoryVersions,
  aiChoices,
  dossierRefreshes,
  titleCategories,
  titleJudgements,
  titleProbabilities,
  titles,
} from './schema/index.js';
import { closeCall, inputHash, openCall, startRun, versionId } from './categories.js';
import { useTestDb } from './test-db.js';

const db = useTestDb();
const NOW = new Date('2026-12-27T05:55:00Z');
const title = 'tt9900001';
const limits = { perRun: 1, perMonth: 1 };
/** The constraint that refuses the write, or nothing. */
const refusal = (write: Promise<unknown>) =>
  write.then(
    () => undefined,
    (error: { cause?: { constraint?: string } }) => error.cause?.constraint,
  );
const call = (runId: number, reservedUsd = 0.4) =>
  openCall({ runId, batched: false, reservedUsd }, [[{ titleId: title, inputHash: 'x' }]], limits, 'Europe/London', NOW);

let runId: number;
beforeEach(async () => {
  await db.insert(titles).values({ imdbId: title, name: 'First Film', type: 'movie' });
  const version = await versionId('one', { sport: 'About sport.' });
  runId = (await startRun({ kind: 'all', versionId: version, model: 'a-model', startedAt: NOW })).id;
});

describe('the ledger', () => {
  it('has a cost exactly when a call is over, and none below nought', async () => {
    const { id } = (await call(runId))!;
    const set = (values: Partial<typeof categoryCalls.$inferInsert>) => db.update(categoryCalls).set(values).where(eq(categoryCalls.id, id));
    expect(await refusal(set({ closedAt: NOW }))).toBe('category_calls_closed_check');
    expect(await refusal(set({ costUsd: 0.1 }))).toBe('category_calls_closed_check');
    expect(await refusal(set({ closedAt: NOW, costUsd: -1 }))).toBe('category_calls_usd_check');
    expect(await refusal(set({ batchId: 'b' }))).toBe('category_calls_batch_check');
    expect(await refusal(set({ closedAt: NOW, costUsd: 0.1 }))).toBeUndefined();
  });

  it('books no call past a limit, also when several ask at once', async () => {
    const book = () => openCall({ runId, batched: false, reservedUsd: 0.4 }, [], limits, 'Europe/London', NOW);
    const calls = await Promise.all(Array.from({ length: 5 }, book));
    expect(calls.filter(Boolean)).toHaveLength(2);
    expect(await call(runId, Number.NaN)).toBeUndefined();
  });

  it('counts a call in the month of the household, not of the server', async () => {
    const at = (time: string) => openCall({ runId, batched: false, reservedUsd: 0.6 }, [], { perRun: 9, perMonth: 1 }, 'America/New_York', new Date(time));
    expect(await at('2026-12-31T23:00:00Z')).toBeDefined();
    // Still December there
    expect(await at('2027-01-01T04:00:00Z')).toBeUndefined();
    expect(await at('2027-01-01T06:00:00Z')).toBeDefined();
  });

  it('is closed once: a second closing changes nothing', async () => {
    const made = (await call(runId))!;
    const close = (costUsd: number, reason: string) =>
      closeCall(made, {
        costUsd,
        outcomes: new Map([[title, 'judged']]),
        judged: new Map([[title, [{ category: 'sport', verdict: 'about', reason }]]]),
        changes: [{ titleId: title, category: 'sport', joined: true }],
        now: NOW,
      });
    expect(await close(0.1, 'first')).toBe(true);
    expect(await close(0.2, 'second')).toBe(false);
    expect(await db.select().from(titleCategories)).toMatchObject([{ reason: 'first' }]);
    expect((await db.select().from(categoryCalls))[0]!.costUsd).toBe(0.1);
    expect(await db.$count(categoryRunChanges)).toBe(1);
  });
});

it('has one open run of a kind', async () => {
  const again = { kind: 'all' as const, versionId: 1, model: 'a-model' };
  expect(await refusal(db.insert(categoryRuns).values(again))).toBe('category_runs_open_unique');
  expect(await refusal(db.insert(categoryRuns).values({ ...again, kind: 'new' }))).toBeUndefined();
  await db.update(categoryRuns).set({ finishedAt: NOW });
  expect(await refusal(db.insert(categoryRuns).values(again))).toBeUndefined();
});

it('keeps a judgement only of a title that was asked about in the call', async () => {
  const { id } = (await call(runId))!;
  await db.insert(titles).values({ imdbId: 'tt9900002', name: 'Second Film', type: 'movie' });
  const values = (titleId: string) => db.insert(titleJudgements).values({ titleId, callId: id });
  expect(await refusal(values('tt9900002'))).toBe('title_judgements_call_title_fk');
  expect(await refusal(db.insert(titleCategories).values({ titleId: title, category: 'sport', verdict: 'about', reason: '' }))).toBe(
    'title_categories_title_id_title_judgements_title_id_fk',
  );
  expect(await refusal(values(title))).toBeUndefined();
  await db.insert(titleCategories).values({ titleId: title, category: 'sport', verdict: 'about', reason: '' });
  await db.delete(titleJudgements);
  expect(await db.$count(titleCategories)).toBe(0);
});

it('asks about a title once in a call, at a place of its own', async () => {
  const { id } = (await call(runId))!;
  await db.insert(titles).values({ imdbId: 'tt9900002', name: 'Second Film', type: 'movie' });
  const add = (titleId: string, number: number) => db.insert(categoryCallTitles).values({ callId: id, titleId, request: 0, number, inputHash: 'x' });
  expect(await refusal(add(title, 2))).toBe('category_call_titles_call_id_title_id_pk');
  expect(await refusal(add('tt9900002', 1))).toBe('category_call_titles_call_id_request_number_unique');
  expect(await refusal(add('tt9900002', 2))).toBeUndefined();
});

it('has a title on its way in one call at a time, and books nothing for a second', async () => {
  const first = (await call(runId, 0.1))!;
  expect(await refusal(call(runId, 0.1))).toBe('category_call_titles_open_unique');
  expect(await db.$count(categoryCalls)).toBe(1);
  await closeCall(first, { costUsd: 0, outcomes: new Map([[title, 'unanswered']]), now: NOW });
  expect(await refusal(call(runId, 0.1))).toBeUndefined();
});

it('takes a correction once for a title and a category, under a slug', async () => {
  const add = (category: string) => db.insert(categoryCorrections).values({ titleId: title, category, belongs: true });
  expect(await refusal(add('Not a slug'))).toBe('category_corrections_category_slug');
  expect(await refusal(add('sport'))).toBeUndefined();
  expect(await refusal(add('sport'))).toBe('category_corrections_household_id_title_id_category_pk');
});

it('keeps each wording of the definitions once', async () => {
  const same = await versionId('one', { sport: 'About sport.' });
  const other = await versionId('two', { sport: 'About sport.', food: 'About food.' });
  expect(other).not.toBe(same);
  expect(await db.$count(categoryVersions)).toBe(2);
  expect(await db.$count(categoryDefinitions)).toBe(3);
});

it('stores a probability from 0 to 1, once for a title and a category, of a title that is judged', async () => {
  const { id } = (await call(runId))!;
  const add = (probability: number, category = 'sport') => db.insert(titleProbabilities).values({ titleId: title, category, probability });
  expect(await refusal(add(0.5))).toBe('title_probabilities_title_id_title_judgements_title_id_fk');
  await db.insert(titleJudgements).values({ titleId: title, callId: id });
  expect(await refusal(add(1.01))).toBe('title_probabilities_probability_check');
  expect(await refusal(add(-0.01))).toBe('title_probabilities_probability_check');
  expect(await refusal(add(1))).toBeUndefined();
  expect(await refusal(add(0))).toBe('title_probabilities_title_id_category_pk');
  await db.delete(titleJudgements);
  expect(await db.$count(titleProbabilities)).toBe(0);
});

it('holds one cut with each definition, above nought and up to 1', async () => {
  const cuts = async () => (await db.select().from(categoryDefinitions)).map(({ cut }) => cut);
  await versionId('jev', { food: 'About food.' }, 0.75);
  await versionId('jev', { food: 'About food.' }, 0.8);
  // The other was made without one
  expect((await cuts()).sort()).toEqual([0.8, null]);
  const set = (cut: number) => db.update(categoryDefinitions).set({ cut });
  expect(await refusal(set(0))).toBe('category_definitions_cut_check');
  expect(await refusal(set(1.1))).toBe('category_definitions_cut_check');
});

it('lets Jev be chosen for the categories, and asked for no other feature', async () => {
  const choose = (feature: 'curator' | 'dossier_refresh' | 'categories') => db.insert(aiChoices).values({ feature, enabled: true, provider: 'jev' });
  expect(await refusal(choose('curator'))).toBe('ai_choices_jev_check');
  expect(await refusal(choose('dossier_refresh'))).toBe('ai_choices_jev_check');
  expect(await refusal(choose('categories'))).toBeUndefined();
  expect(await refusal(db.insert(dossierRefreshes).values({ provider: 'jev' }))).toBe('dossier_refreshes_jev_check');
  expect(await refusal(db.insert(dossierRefreshes).values({ provider: 'host' }))).toBeUndefined();
});

it('knows an input by its overview and genres, in any order of the genres', () => {
  expect(inputHash('a', [1, 2])).toBe(inputHash('a', [2, 1]));
  expect(new Set([inputHash('a', [1]), inputHash('b', [1]), inputHash(null, [1]), inputHash('a', [])]).size).toBe(4);
});
