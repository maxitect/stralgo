// SPEC §9.8: what is handed to the system admin of a household's tests is numbers, of people with enough answers, where
// the household says yes
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSystemAdmin } from '../auth/test-session.js';
import { type HouseholdDb, householdDb, instanceDb } from '../db/index.js';
import { waitingRequests } from '../db/job-requests.js';
import { addTest, finishTest, type LearnerTest, readTests, startRecord } from '../db/learners.js';
import {
  households,
  householdSettings,
  strategyResultFigures,
  strategyResultPeople,
  strategyResultPoints,
  strategyResults,
  titleOpinions,
  titles,
  versionRuns,
  versionTitles,
  versionVerdicts,
  viewers,
} from '../db/schema/index.js';
import { setSharing } from '../db/strategies.js';
import { useTestDb } from '../db/test-db.js';
import { quicklyFitted, seedHousehold } from '../db/test-learners.js';
import { ensureViewers } from '../db/viewers.js';
import { learnerForAll } from './learner-for-all.js';
import { learnerTest } from './learner-test.js';
import { jobs } from './registry.js';
import { engineVersion, nextComparison, share, shareComparison, shareTest } from './strategy-results.js';

const db = useTestDb();
quicklyFitted();
const other = () => householdDb(2);
const people = [{ slug: 'quokkaleaf', name: 'Quokkaleaf' }, { slug: 'zebrafern', name: 'Zebrafern' }];

const directory = mkdtempSync(join(tmpdir(), 'stralgo-results-'));
afterAll(() => rmSync(directory, { recursive: true }));

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const path = join(directory, 'config.json');
  writeFileSync(path, JSON.stringify({ viewers: people, region: 'GB', timezone: 'Europe/London' }));
  vi.stubEnv('CONFIG_PATH', path);
});

const at = (day: number) => new Date(Date.UTC(2099, 0, day, 12));
const TITLES = Array.from({ length: 240 }, (_, i) => `tt95${String(i).padStart(5, '0')}`);

const seedTitles = () => instanceDb().insert(titles).values(TITLES.map((imdbId) => ({ imdbId, name: `Name ${imdbId}`, type: 'movie' as const })));

/** A second household, which nobody has asked yet. */
async function seedOther() {
  await instanceDb().insert(households).values({ id: 2, name: 'The others', monthUsd: 25 });
  await other().insert(householdSettings).values({ region: 'GB', timezone: 'Europe/London', timezoneChosenAt: at(1) });
  await other().insert(viewers).values({ slug: 'omega', name: 'Omega', position: 0, active: true });
}

const idsOf = async (on: HouseholdDb) => (await on.select({ id: viewers.id }).from(viewers).orderBy(viewers.position)).map(({ id }) => id);

/** So many answers of each viewer, all of which the tests count as read. */
async function answer(on: HouseholdDb, counts: number[]) {
  for (const [i, viewerId] of (await idsOf(on)).entries()) {
    const rows = TITLES.slice(0, counts[i]).map((titleId, n) => ({ titleId, viewerId, opinion: n % 2 ? ('liked' as const) : ('disliked' as const) }));
    // One that is no answer
    await on.insert(titleOpinions).values([...rows, { titleId: TITLES.at(-1)!, viewerId, opinion: 'skip' }]);
  }
  await startRecord(on, at(1));
}

/** A finished test with a figure for each viewer. */
async function finished(on: HouseholdDb, kind: LearnerTest['kind'] = 'test', read: string[] = []) {
  const test = (await addTest(on, 'linear', kind))!;
  const ids = await idsOf(on);
  await finishTest(
    on,
    test.id,
    [{ point: kind === 'test' ? 1 : 6, passed: true }],
    read.map((titleId) => ({ titleId, viewerId: ids[0]! })),
    ids.flatMap((viewerId, i) => [
      { viewerId, measure: 'order' as const, engine: 0.612345678, learner: 0.65 + i / 10, low: 0.0123456, high: 0.0634567, of: 47 },
      { viewerId, measure: 'hits_5' as const, engine: 3, learner: 4, of: 37 },
      { viewerId, measure: 'recall_5' as const, engine: 3 / 37, learner: 4 / 37, low: -0.02, high: 0.1, of: 37 },
    ]),
  );
  return (await readTests(on)).find(({ id }) => id === test.id)!;
}

/** Every stored result with all that hangs on it. */
const stored = async () => ({
  results: await instanceDb().select().from(strategyResults).orderBy(strategyResults.id),
  people: await instanceDb().select().from(strategyResultPeople).orderBy(strategyResultPeople.resultId, strategyResultPeople.person),
  figures: await instanceDb().select().from(strategyResultFigures).orderBy(strategyResultFigures.resultId, strategyResultFigures.person, strategyResultFigures.measure),
  points: await instanceDb().select().from(strategyResultPoints),
});

describe('a learner’s test', () => {
  beforeEach(async () => {
    await createSystemAdmin();
    await seedTitles();
    await ensureViewers(db, { viewers: people });
  });

  it('gives figures of somebody with 100 answers, and none of somebody with 99', async () => {
    await answer(db, [100, 99]);
    expect(await shareTest(db, await finished(db), at(10))).toBe(true);
    const { results, people: counted, figures, points } = await stored();
    expect(results).toEqual([{ id: 1, strategy: 'linear', source: 'test', version: engineVersion(), storedOn: '2099-01-10', tooFew: 1, householdId: 1 }]);
    // Counts in tens, and shares in three decimals
    expect(counted).toEqual([{ resultId: 1, person: 1, answers: 100, watches: 30, householdId: 1 }]);
    const figure = { resultId: 1, person: 1, rowGroup: null, titleType: null, householdId: 1 };
    expect(figures).toEqual([
      { ...figure, measure: 'recall_5', engine: 0.081, strategy: 0.108, low: -0.02, high: 0.1 },
      { ...figure, measure: 'order', engine: 0.612, strategy: 0.65, low: 0.012, high: 0.063 },
    ]);
    // Settled over both, a point would tell how the one who is left out did
    expect(points).toEqual([]);
  });

  it('holds nothing that names anybody or anything', async () => {
    await answer(db, [150, 160]);
    await shareTest(db, await finished(db), at(10));
    expect((await stored()).points).toEqual([{ resultId: 1, point: 1, passed: true, householdId: 1 }]);
    const all = JSON.stringify(await stored());
    for (const word of ['quokkaleaf', 'zebrafern', 'Quokkaleaf', 'tt95', 'Name', '12:00', '37']) expect(all).not.toContain(word);
    const { rows } = await instanceDb().execute<{ name: string; type: string }>(sql`
      select table_name || '.' || column_name as name, data_type as type from information_schema.columns
      where table_schema = 'public' and table_name like 'strategy_result%' order by 1`);
    // One text, which the code writes, and no time. Whoever adds a column has to think of SPEC §9.8
    expect(rows.filter(({ type }) => !['integer', 'smallint', 'numeric', 'boolean', 'USER-DEFINED'].includes(type))).toEqual([
      { name: 'strategy_results.stored_on', type: 'date' },
      { name: 'strategy_results.version', type: 'text' },
    ]);
    expect(rows.map(({ name }) => name).filter((name) => /viewer|title_id|slug|name|error/.test(name))).toEqual([]);
  });

  it('draws the order of the people anew for each result', async () => {
    await answer(db, [150, 160]);
    const firsts = new Set<number>();
    for (let day = 10; day < 10 + 8 * 30 && firsts.size < 2; day += 8) {
      await shareTest(db, await finished(db), at(day));
      const [first] = (await stored()).people.slice(-2);
      firsts.add(first!.answers);
    }
    expect([...firsts].toSorted()).toEqual([150, 160]);
  });

  it('stores none of a second within 7 days, a confirmation included, and one after them', async () => {
    await answer(db, [150, 150]);
    expect(await shareTest(db, await finished(db), at(10))).toBe(true);
    expect(await shareTest(db, await finished(db), at(10))).toBe(false);
    expect(await shareTest(db, await finished(db, 'confirmation'), at(16))).toBe(false);
    expect((await stored()).results).toHaveLength(1);
    expect(await shareTest(db, await finished(db), at(17))).toBe(true);
    // Two at once take turns
    const test = await finished(db);
    expect((await Promise.all([1, 2, 3].map(() => shareTest(db, test, at(30))))).filter(Boolean)).toHaveLength(1);
  });

  it('counts for a confirmation the new answers alone', async () => {
    await answer(db, [110, 110]);
    const ids = await idsOf(db);
    const fresh = TITLES.slice(110, 230);
    await db.insert(titleOpinions).values(fresh.map((titleId) => ({ titleId, viewerId: ids[0]!, opinion: 'liked' as const })));
    await shareTest(db, await finished(db, 'confirmation', fresh), at(10));
    const { results, people: counted } = await stored();
    expect(results[0]).toMatchObject({ source: 'confirmation', tooFew: 1 });
    expect(counted).toMatchObject([{ answers: 120 }]);
  });

  it('stores none for a household that says no, and a no deletes those there were, its own alone', async () => {
    await seedOther();
    await answer(db, [150, 150]);
    await answer(other(), [150]);
    expect(await shareTest(other(), await finished(other()), at(10))).toBe(false);
    await setSharing(other(), true);
    expect(await shareTest(other(), await finished(other()), at(10))).toBe(true);
    expect(await shareTest(db, await finished(db), at(10))).toBe(true);
    await setSharing(other(), false);
    const left = await stored();
    for (const rows of Object.values(left)) expect(rows.length && rows.every((row) => row.householdId === 1)).toBe(true);
    expect(await shareTest(other(), await finished(other()), at(30))).toBe(false);
    await setSharing(db, false);
    expect(await stored()).toEqual({ results: [], people: [], figures: [], points: [] });
  });

  it('leaves nothing behind where the system admin is removed as it is stored', async () => {
    await answer(db, [150, 150]);
    const test = await finished(db);
    let storing: Promise<boolean>;
    await instanceDb().transaction(async (tx) => {
      await tx.execute(sql`select id from households for update`);
      storing = shareTest(db, test, at(10));
      // Until it waits for the row, past its first look at whether there is anybody to tell
      for (let tries = 0; tries < 200; tries += 1) {
        const { rows } = await instanceDb().execute(sql`select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%"households"%'`);
        if (rows.length) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await tx.execute(sql`delete from users where role = 'system'`);
    });
    expect(await storing!).toBe(false);
    expect((await stored()).results).toEqual([]);
  });

  it('is refused by the database with a count that is not in tens, and never changed', async () => {
    await answer(db, [150, 150]);
    await shareTest(db, await finished(db), at(10));
    await expect(db.insert(strategyResultPeople).values({ resultId: 1, person: 9, answers: 101 })).rejects.toMatchObject({ cause: { code: '23514' } });
    await expect(db.update(strategyResultPeople).set({ answers: 200 })).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});

it('stores nothing while there is no system admin, and asks for nothing', async () => {
  await seedTitles();
  await ensureViewers(db, { viewers: people });
  await answer(db, [150, 150]);
  expect(await shareTest(db, await finished(db), at(10))).toBe(false);
  await nextComparison(db, 'linear');
  await nextComparison(db, 'engine');
  await learnerForAll(['test', 'linear']);
  expect((await stored()).results).toEqual([]);
  expect(await waitingRequests(db, 'comparison-ended')).toEqual([]);
  expect(await waitingRequests(db, 'learner-test')).toEqual([]);
});

describe('a comparison of versions', () => {
  /** So many verdicts on each side of each viewer, four in five of them yes for the version and two in five for the engine. */
  async function compared(on: HouseholdDb, sides: [present: number, version: number][]) {
    const [run] = await on.insert(versionRuns).values({ version: 'linear' }).returning();
    for (const [i, viewerId] of (await idsOf(on)).entries()) {
      const [present, version] = sides[i]!;
      const key = (titleId: string) => ({ versionRunId: run!.id, viewerId, titleId });
      const rows = TITLES.slice(0, present + version).map((titleId, n) => ({ titleId, side: n < present ? ('present' as const) : ('version' as const), n }));
      await on.insert(versionTitles).values(rows.map(({ titleId, side }) => ({ ...key(titleId), side })));
      await on.insert(versionVerdicts).values(
        rows.map(({ titleId, side, n }) => ({ ...key(titleId), verdict: n % 5 < (side === 'version' ? 4 : 2) ? ('yes' as const) : ('no' as const), answeredAt: at(1) })),
      );
      // One they had seen counts for neither side
      await on.insert(versionTitles).values({ ...key(TITLES.at(-1)!), side: 'present' });
      await on.insert(versionVerdicts).values({ ...key(TITLES.at(-1)!), verdict: 'seen', answeredAt: at(1) });
    }
  }

  beforeEach(async () => {
    await createSystemAdmin();
    await seedTitles();
    await ensureViewers(db, { viewers: people });
  });

  it('counts both sides together, with 20 on each', async () => {
    await compared(db, [[50, 50], [85, 15]]);
    expect(await shareComparison(db, 'linear', at(10))).toBe(true);
    const { results, people: counted, figures, points } = await stored();
    expect(results).toMatchObject([{ strategy: 'linear', source: 'comparison', tooFew: 1 }]);
    expect(counted).toMatchObject([{ person: 1, answers: 100, watches: null }]);
    expect(figures).toMatchObject([{ measure: 'yes_share', engine: 0.4, strategy: 0.8 }]);
    expect(figures[0]!.low).toBeGreaterThan(0);
    expect(points).toEqual([]);
  });

  it('gives no figure for 99 over both sides, and nothing at all where nobody answered', async () => {
    expect(await shareComparison(db, 'linear', at(10))).toBe(false);
    await compared(db, [[50, 49], [20, 20]]);
    await shareComparison(db, 'linear', at(10));
    expect(await stored()).toMatchObject({ results: [{ tooFew: 2 }], people: [], figures: [] });
  });

  it('is handed in by the scheduler as it ends, beside a test of the same learner', async () => {
    await answer(db, [150, 150]);
    expect(await shareTest(db, await finished(db), at(10))).toBe(true);
    await compared(db, [[60, 60], [60, 60]]);
    await nextComparison(db, 'engine');
    const [asked] = await waitingRequests(db, 'comparison-ended');
    expect(asked).toMatchObject({ argument: 'linear', householdId: 1 });
    await jobs['comparison-ended']!(['linear'], db);
    expect((await stored()).results.map(({ source }) => source)).toEqual(['test', 'comparison']);
    // One that ends with nothing asked about has nothing to tell
    await nextComparison(db, 'engine');
    expect(await waitingRequests(db, 'comparison-ended')).toHaveLength(1);
  });
});

describe('a test for everyone', () => {
  it('is asked of each household that shares, never as a confirmation, and not of one whose last says the same', async () => {
    await createSystemAdmin();
    await seedTitles();
    await ensureViewers(db, { viewers: people });
    await seedOther();
    await other().execute(sql`insert into stremio_connection (nonce, ciphertext, auth_tag) values ('\\x000000000000000000000000', '\\x00', '\\x00000000000000000000000000000000')`);
    await learnerForAll(['test linear']);
    const tests = async (on: HouseholdDb) => (await readTests(on)).map(({ learner, kind, state }) => `${learner} ${kind} ${state}`);
    expect(await tests(db)).toEqual(['linear test waiting']);
    expect(await waitingRequests(db, 'learner-test')).toMatchObject([{ argument: '1', householdId: 1 }]);
    expect(await tests(other())).toEqual([]);
    await setSharing(other(), true);
    await learnerForAll(['test linear']);
    expect(await tests(other())).toEqual(['linear test waiting']);
    // The one that waits stands for both
    expect(await tests(db)).toEqual(['linear test waiting']);
  });

  it('hands in the last one where nothing has changed since', async () => {
    await createSystemAdmin();
    await seedTitles();
    await ensureViewers(db, { viewers: people });
    await answer(db, [150, 150]);
    await finished(db);
    // A finished test takes no change
    await instanceDb().execute(sql`alter table learner_tests disable trigger user`);
    await instanceDb().execute(sql`update learner_tests set started_at = now()`);
    await instanceDb().execute(sql`alter table learner_tests enable trigger user`);
    await learnerForAll(['test', 'linear']);
    expect(await readTests(db)).toHaveLength(1);
    expect((await stored()).results).toHaveLength(1);
  });

  it('takes what it knows and nothing else', async () => {
    for (const args of [[], ['confirm linear'], ['test nobody'], ['test linear now']]) await expect(learnerForAll(args)).rejects.toThrow('Usage: learner-for-all');
  });
});

it('hands in the result of a test that ran, with no more than a test has', { timeout: 120_000 }, async () => {
  await createSystemAdmin();
  const { viewerIds } = await seedHousehold(people);
  await learnerTest(db, { command: 'new', learner: 'linear', kind: 'test', asOf: new Date('2026-03-05T12:00:00Z') }, { due: async () => false });
  // 48 answers each: the test is told of, and nothing of how it went
  expect(await stored()).toMatchObject({ results: [{ strategy: 'linear', source: 'test', tooFew: viewerIds.length }], people: [], figures: [], points: [] });
});

it('a test stands where its result could not be handed in', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  await createSystemAdmin();
  await seedHousehold(people.slice(0, 1));
  // The configuration goes missing once the test has read its data, so that the handing in alone fails
  let steps = 0;
  const due = async () => {
    if (++steps === 5) vi.stubEnv('CONFIG_PATH', '/nonexistent/config.json');
    return false;
  };
  await learnerTest(db, { command: 'new', learner: 'linear', kind: 'test', asOf: new Date('2026-03-05T12:00:00Z') }, { due });
  expect((await readTests(db))[0]!.state).toBe('done');
  expect(error.mock.calls.flat().join()).toContain('strategy results: ');
}, 120_000);

it('takes a result by hand, as the backtest gives it', async () => {
  await createSystemAdmin();
  const figures = [{ measure: 'recall_15' as const, engine: 0.2, strategy: 0.25, low: -0.1, high: 0.2 }];
  const given = { strategy: 'backtest' as const, source: 'backtest' as const, version: 'w_taste=0.5' };
  expect(await share(db, given, [{ viewerId: 1, answers: 1007, watches: 15, figures }], [], at(10))).toBe(true);
  expect(await stored()).toMatchObject({ results: [given], people: [{ answers: 1000, watches: 10 }] });
});
