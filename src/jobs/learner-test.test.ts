import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { foldOf } from '../backtest/opinion-order.js';
import { waitingRequests } from '../db/job-requests.js';
import {
  addTest,
  findTest,
  readFigures,
  readPoints,
  readRecord,
  readTests,
  stopTest,
  updateTest,
} from '../db/learners.js';
import { jobRuns, learnerReadAnswers, learnerTestFigures, titleOpinions } from '../db/schema/index.js';
import { saveLearnerChoice } from '../db/settings.js';
import { useTestDb } from '../db/test-db.js';
import { alex, ANSWERED, sam, quicklyFitted, seedHousehold } from '../db/test-learners.js';
import { latestVersionRun } from '../db/versions.js';
import { params } from '../engine/params.js';
import { learnerVersion, versions } from '../engine/scales.js';
import { learnerTest, parseLearnerTestArgs, resumeLearnerTest } from './learner-test.js';
import { askAbout, turnOf } from './experiments.js';
import { compareVersions } from './versions.js';
import { instanceDb } from '../db/index.js';

const db = useTestDb();
quicklyFitted();
const live = params as { confirm_min_pairs: number };
const never = async () => false;
const date = new Date('2026-03-05T12:00:00Z');

const create = (kind: 'test' | 'confirmation' = 'test') => ({ command: 'new' as const, learner: 'linear' as const, kind, asOf: date });
const last = async () => (await readTests(db))[0]!;
const figuresOf = async (testId: number) =>
  (await readFigures(db, [testId])).map((figure) => ({ ...figure, testId: 0 }));
const unfinishedOf = async () => (await readTests(db)).filter((one) => !one.finishedAt);

beforeEach(() => void vi.spyOn(console, 'log').mockImplementation(() => {}));

describe.each([[[alex]], [[alex, sam]]])('a test of a learner for %j', { timeout: 120_000 }, (household) => {
  let seed: Awaited<ReturnType<typeof seedHousehold>>;
  beforeEach(async () => {
    seed = await seedHousehold(household);
  });

  it('stores the figures of each viewer and points 1 to 5, and seals half of the answers', async () => {
    await learnerTest(db, create(), { due: never });
    const test = await last();
    expect(test.state).toBe('done');
    const figures = await figuresOf(test.id);
    for (const viewerId of seed.viewerIds) {
      const measures = figures.filter((one) => one.viewerId === viewerId).map((one) => one.measure);
      expect(measures).toEqual(expect.arrayContaining(['hits_5', 'recall_5', 'log_rank_5', 'recall_15', 'order', 'order_alone', 'rows_liked']));
    }
    expect((await readPoints(db, [test.id])).map((one) => one.point)).toEqual([1, 2, 3, 4, 5]);
    // Half of the answers count as read, by the quarter of their title
    const read = await readRecord(db);
    expect(read.every(({ titleId }) => foldOf(titleId) % 2 === 0)).toBe(true);
    expect(read).toHaveLength(seed.viewerIds.length * seed.answeredIds.filter((id) => foldOf(id) % 2 === 0).length);
    expect(params.w_learned).toBe(0);
  });
});

describe('a test of a learner', { timeout: 120_000 }, () => {
  let seed: Awaited<ReturnType<typeof seedHousehold>>;
  beforeEach(async () => {
    seed = await seedHousehold();
  });

  /** Every answer that is not in the record, turned round. */
  const turnSealed = () =>
    db.execute(sql`
      update ${titleOpinions} set opinion = case when opinion = 'loved' then 'disliked'::opinion else 'loved'::opinion end
      where not exists (select 1 from ${learnerReadAnswers} r
        where r.viewer_id = ${titleOpinions.viewerId} and r.title_id = ${titleOpinions.titleId})`);

  it('reads no answer that is not in the record', async () => {
    await learnerTest(db, create(), { due: never });
    const first = await figuresOf((await last()).id);
    await turnSealed();
    await learnerTest(db, create(), { due: never });
    expect((await last()).state).toBe('done');
    expect(await figuresOf((await last()).id)).toEqual(first);
    // Nor that there is one
    await db.execute(sql`
      delete from ${titleOpinions} where not exists (select 1 from ${learnerReadAnswers} r
        where r.viewer_id = ${titleOpinions.viewerId} and r.title_id = ${titleOpinions.titleId})`);
    await learnerTest(db, create(), { due: never });
    expect(await figuresOf((await last()).id)).toEqual(first);
  });

  it('keeps no figure of a test that is stopped, or that fails, and adds nothing to the record', async () => {
    let steps = 0;
    const stopAfter = async () => {
      if (++steps === 30) await stopTest(db, 'linear');
      return false;
    };
    await learnerTest(db, create(), { due: stopAfter });
    expect((await last()).state).toBe('stopped');
    expect(await db.select().from(learnerTestFigures)).toEqual([]);
    expect(await readRecord(db)).toEqual([]);
    expect(params.w_learned).toBe(0);

    const broken = learnerVersion(() => {
      throw new Error('no model');
    });
    await expect(learnerTest(db, create(), { due: never, version: broken })).rejects.toThrow('no model');
    expect(await last()).toMatchObject({ state: 'failed', error: 'no model' });
    expect(await db.select().from(learnerTestFigures)).toEqual([]);
    expect(await readRecord(db)).toEqual([]);
    expect(params.w_learned).toBe(0);
  });

  it('gives way to a chain and goes on after it with the figures of a test in one go', async () => {
    await learnerTest(db, create(), { due: never });
    const whole = await figuresOf((await last()).id);
    await instanceDb().execute(sql`truncate learner_tests cascade`);

    let steps = 0;
    // Gives way in the middle of a part, after some are stored
    await learnerTest(db, create(), { due: async () => ++steps === 40 });
    const paused = await last();
    expect(paused.state).toBe('paused');
    expect((await figuresOf(paused.id)).length).toBeGreaterThan(0);
    expect(await waitingRequests(db, 'learner-test')).toMatchObject([{ argument: String(paused.id) }]);
    expect(await addTest(db, 'linear', 'test')).toBeUndefined();

    await learnerTest(db, { command: 'run', id: paused.id }, { due: never });
    expect((await last()).state).toBe('done');
    expect(await figuresOf(paused.id)).toEqual(whole);
  });

  it('leaves the learner at no weight after a comparison, also one that throws', async () => {
    const options = { timezone: 'UTC', releaseRegions: ['GB'], now: date, curator: { enabled: false, runtime: 'api' as const } };
    await compareVersions(db, 'linear', options);
    expect(params.w_learned).toBe(0);
    const before = versions.linear.learned;
    versions.linear.learned = () => {
      throw new Error('no model');
    };
    try {
      await expect(compareVersions(db, 'linear', options)).rejects.toThrow('no model');
    } finally {
      versions.linear.learned = before;
    }
    expect(params.w_learned).toBe(0);
  });

  it('asks nothing about a learner that is switched off while its picks are worked out', async () => {
    const options = { timezone: 'UTC', releaseRegions: ['GB'], now: date, curator: { enabled: false, runtime: 'api' as const } };
    await saveLearnerChoice(db, 'linear', true);
    await askAbout(db, 'linear', options);
    expect(await latestVersionRun(db)).toMatchObject({ version: 'linear' });
    await saveLearnerChoice(db, 'linear', false);
    await askAbout(db, 'linear', options);
    expect(await latestVersionRun(db)).toMatchObject({ version: 'engine' });
  });

  it('asks again for a test that a restart cut off', async () => {
    await resumeLearnerTest(db);
    expect(await waitingRequests(db, 'learner-test')).toEqual([]);
    const { id } = (await addTest(db, 'linear', 'test'))!;
    await updateTest(db, id, { state: 'running' });
    await resumeLearnerTest(db);
    expect(await waitingRequests(db, 'learner-test')).toMatchObject([{ argument: String(id) }]);
    await learnerTest(db, { command: 'run', id }, { due: never });
    expect(await findTest(db, id)).toMatchObject({ state: 'done' });
  });

  it('ends a test that the scheduler never survives', async () => {
    const { id } = (await addTest(db, 'linear', 'test'))!;
    const cutOff = () => db.insert(jobRuns).values({ jobName: 'learner-test' });
    for (let cut = 1; cut < params.learner_test_cuts; cut += 1) await cutOff();
    await resumeLearnerTest(db);
    expect(await waitingRequests(db, 'learner-test')).toHaveLength(1);
    await cutOff();
    await resumeLearnerTest(db);
    expect(await findTest(db, id)).toMatchObject({ state: 'failed', error: 'the scheduler stopped 3 times while it ran' });
  });

  it('stops a test that waits at once', async () => {
    await addTest(db, 'linear', 'test');
    await stopTest(db, 'linear');
    expect(await last()).toMatchObject({ state: 'stopped' });
    await learnerTest(db, { command: 'run', id: (await last()).id });
    expect(await unfinishedOf()).toEqual([]);
  });

  it('confirms once, on the answers that no test read, for the viewers with enough pairs', async () => {
    await expect(learnerTest(db, create('confirmation'), { due: never })).rejects.toThrow('did not pass points 1 to 5');
    await learnerTest(db, create(), { due: never });
    const test = await last();
    // A test that passed, whatever the seeded history said
    await instanceDb().execute(sql`alter table learner_test_points disable trigger all`);
    await db.execute(sql`update learner_test_points set passed = true`);
    await instanceDb().execute(sql`alter table learner_test_points enable trigger all`);
    // Half of 48 answers are sealed: 12 liked by 12 not, fewer pairs than a confirmation needs
    await expect(learnerTest(db, create('confirmation'), { due: never })).rejects.toThrow('pairs of new answers');

    const before = await readRecord(db);
    const [first, second] = seed.viewerIds;
    // The first viewer alone has enough: the second's sealed answers are neither liked nor disliked
    const min = params.confirm_min_pairs;
    live.confirm_min_pairs = 100;
    try {
      await db
        .update(titleOpinions)
        .set({ opinion: 'fine' })
        .where(eq(titleOpinions.viewerId, second!));
      await learnerTest(db, create('confirmation'), { due: never });
      const confirmation = await last();
      expect(confirmation).toMatchObject({ state: 'done', kind: 'confirmation' });
      expect((await readPoints(db, [confirmation.id])).map((one) => one.point)).toEqual([6]);
      expect([...new Set((await figuresOf(confirmation.id)).map((one) => one.viewerId))]).toEqual([first]);
      const added = (await readRecord(db)).filter(
        (one) => !before.some((old) => old.viewerId === one.viewerId && old.titleId === one.titleId),
      );
      expect(added.length).toBeGreaterThan(0);
      expect(new Set(added.map((one) => one.viewerId))).toEqual(new Set([first]));
      await expect(learnerTest(db, create('confirmation'), { due: never })).rejects.toThrow('pairs of new answers');
    } finally {
      live.confirm_min_pairs = min;
    }
    expect(test.state).toBe('done');
  });

  it('adds nothing to the record from a confirmation that was stopped', async () => {
    await learnerTest(db, create(), { due: never });
    await instanceDb().execute(sql`alter table learner_test_points disable trigger all`);
    await db.execute(sql`update learner_test_points set passed = true`);
    await instanceDb().execute(sql`alter table learner_test_points enable trigger all`);
    const before = await readRecord(db);
    const min = params.confirm_min_pairs;
    live.confirm_min_pairs = 100;
    try {
      let steps = 0;
      await learnerTest(db, create('confirmation'), {
        due: async () => {
          if (++steps === 3) await stopTest(db, 'linear');
          return false;
        },
      });
      expect(await last()).toMatchObject({ state: 'stopped' });
      expect(await readRecord(db)).toEqual(before);
    } finally {
      live.confirm_min_pairs = min;
    }
  });

  it('starts the record once, with the answers up to the date', async () => {
    await db.update(titleOpinions).set({ createdAt: new Date('2026-03-04T00:00:00Z') }).where(eq(titleOpinions.titleId, seed.answeredIds[0]!));
    await learnerTest(db, { command: 'read-until', until: ANSWERED });
    expect(await readRecord(db)).toHaveLength((seed.answeredIds.length - 1) * seed.viewerIds.length);
    await expect(learnerTest(db, { command: 'read-until', until: ANSWERED })).rejects.toThrow('already started');
  });

  it('sets the learner back in the version too', () => {
    expect(versions.linear.settings).toEqual({ w_learned: params.learned_trial_weight });
    expect(params.w_learned).toBe(0);
  });
});

describe('several learners that are on', () => {
  it('take turns by the week', () => {
    const week = (n: number) => new Date(Date.UTC(1970, 0, 1) + n * 7 * 86_400_000);
    expect([0, 1, 2].map((n) => turnOf(['one', 'other'], week(n)))).toEqual(['one', 'other', 'one']);
  });
});

describe('the arguments of the job', () => {
  it('name a learner, a confirmation and a day, a test by its number, or the date of the record', () => {
    expect(parseLearnerTestArgs(['linear'])).toEqual({ command: 'new', learner: 'linear', kind: 'test' });
    expect(parseLearnerTestArgs(['linear', 'confirm'])).toMatchObject({ kind: 'confirmation' });
    expect(parseLearnerTestArgs(['linear', '--date', '2026-12-26T21:30:00Z'])).toMatchObject({ asOf: new Date('2026-12-26T21:30:00Z') });
    expect(parseLearnerTestArgs(['17'])).toEqual({ command: 'run', id: 17 });
    expect(parseLearnerTestArgs(['--read-until', '2026-12-26'])).toMatchObject({ command: 'read-until' });
    for (const args of [[], ['forest'], ['linear', 'again'], ['linear', '--date'], ['--read-until', 'x'], ['17', 'confirm']]) {
      expect(() => parseLearnerTestArgs(args)).toThrow('Usage');
    }
  });
});
