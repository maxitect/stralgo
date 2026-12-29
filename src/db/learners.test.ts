import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { claimRequest, requestJob } from './job-requests.js';
import { addTest, endTest, findTest, finishTest, savePart, startRecord, stopTest, updateTest, withTestLock } from './learners.js';
import {
  learnerReadAnswers,
  learnerTestFigures,
  learnerTests,
  titleOpinions,
  titles,
  viewers,
} from './schema/index.js';
import { readLearnerChoices, saveLearnerChoice } from './settings.js';
import { useTestDb } from './test-db.js';
import { ensureViewers } from './viewers.js';

const db = useTestDb();
const film = 'tt9900001';
let viewerId: number;

beforeEach(async () => {
  await ensureViewers({ viewers: [{ slug: 'alex', name: 'Alex' }] });
  await db.insert(titles).values({ imdbId: film, name: film, type: 'movie' });
  viewerId = (await db.select().from(viewers))[0]!.id;
});

const figure = () => ({ viewerId, measure: 'order' as const, engine: 0.7, learner: 0.8, low: 0.01, high: 0.2 });

describe('the tests of learners', () => {
  it('are one at a time', async () => {
    const first = await addTest('linear', 'test');
    expect(first).toBeDefined();
    expect(await addTest('linear', 'confirmation')).toBeUndefined();
    await endTest(first!.id, 'stopped');
    expect(await addTest('linear', 'test')).toBeDefined();
  });

  it('keep a finished test and what it holds as they are', async () => {
    const { id } = (await addTest('linear', 'test'))!;
    await updateTest(id, { state: 'running' });
    await savePart(id, { section: 'order', viewerId }, [figure()]);
    await finishTest(id, [{ point: 1, passed: true }], [{ viewerId, titleId: film }]);
    for (const statement of [
      sql`update learner_tests set state = 'failed'`,
      sql`delete from learner_tests`,
      sql`update learner_test_figures set engine = 0`,
      sql`delete from learner_test_figures`,
      sql`delete from learner_test_parts`,
      sql`delete from learner_test_points`,
      sql`insert into learner_test_points values (${id}, 2, true)`,
      sql`update learner_read_answers set test_id = null`,
      sql`delete from learner_read_answers`,
    ]) {
      await expect(db.execute(statement)).rejects.toMatchObject({ cause: { code: '23001' } });
    }
  });

  it('do not finish once they were asked to stop, and stay as they ended', async () => {
    const { id } = (await addTest('linear', 'confirmation'))!;
    await updateTest(id, { state: 'running' });
    expect(await stopTest('linear')).toMatchObject({ id });
    expect(await finishTest(id, [{ point: 6, passed: true }], [{ viewerId, titleId: film }], [figure()])).toBe(false);
    expect(await db.select().from(learnerReadAnswers)).toEqual([]);
    expect(await db.select().from(learnerTestFigures)).toEqual([]);
    await endTest(id, 'stopped');
    // What a run that had not seen the end would write
    await updateTest(id, { state: 'running' });
    await endTest(id, 'failed', 'late');
    expect(await findTest(id)).toMatchObject({ state: 'stopped', error: null });
  });

  it('take in no figure while they are being finished', async () => {
    const { id } = (await addTest('linear', 'test'))!;
    let late: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await tx.update(learnerTests).set({ state: 'done', finishedAt: new Date() }).where(eq(learnerTests.id, id));
      late = savePart(id, { section: 'order', viewerId }, [figure()]).catch((error: unknown) => error);
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(await late).toMatchObject({ cause: { code: '23001' } });
  });

  it('take back the figures of a test that did not finish', async () => {
    const { id } = (await addTest('linear', 'test'))!;
    await savePart(id, { section: 'order', viewerId }, [figure()]);
    await expect(savePart(id, { section: 'order', viewerId }, [])).rejects.toMatchObject({ cause: { code: '23505' } });
    await endTest(id, 'failed', 'broken');
    expect(await db.select().from(learnerTestFigures)).toEqual([]);
    expect(await findTest(id)).toMatchObject({ state: 'failed', error: 'broken' });
  });

  it('have an end where they are finished, and none before', async () => {
    const { id } = (await addTest('linear', 'test'))!;
    await expect(updateTest(id, { state: 'done' })).rejects.toMatchObject({ cause: { code: '23514' } });
    await expect(updateTest(id, { finishedAt: new Date() })).rejects.toMatchObject({ cause: { code: '23514' } });
  });

  it('asks a running test to stop, and stops any other at once', async () => {
    const { id } = (await addTest('linear', 'test'))!;
    await updateTest(id, { state: 'running' });
    await stopTest('linear');
    expect(await findTest(id)).toMatchObject({ state: 'running', stopRequested: true });
    await updateTest(id, { state: 'paused' });
    await stopTest('linear');
    expect(await findTest(id)).toMatchObject({ state: 'stopped' });
    expect(await db.select().from(learnerTests)).toHaveLength(1);
  });

  it('starts the record once', async () => {
    await db.insert(titleOpinions).values({ titleId: film, viewerId, opinion: 'liked', createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01') });
    expect(await startRecord(new Date('2025-12-01'))).toBe(0);
    expect(await startRecord(new Date('2026-02-01'))).toBe(1);
    await expect(startRecord(new Date('2026-02-01'))).rejects.toThrow('already started');
    expect(await db.select().from(learnerReadAnswers)).toEqual([{ viewerId, titleId: film, testId: null }]);
  });

  it('lets one run at a test at a time', async () => {
    await withTestLock(async () => {
      expect(await withTestLock(async () => 'ran')).toBe('locked');
    });
    expect(await withTestLock(async () => 'ran')).toBe('ran');
  });

  it('waits out a chain that is due', async () => {
    await requestJob('learner-test', '1');
    await requestJob('experiments');
    expect(await claimRequest(new Date(), 'all')).toBeUndefined();
    expect(await claimRequest(new Date(), 'none')).toBeDefined();
  });
});

describe('the switches', () => {
  it('hold the latest choice', async () => {
    expect((await readLearnerChoices()).size).toBe(0);
    await saveLearnerChoice('linear', true);
    await saveLearnerChoice('linear', false);
    expect((await readLearnerChoices()).get('linear')).toMatchObject({ asking: false });
  });
});
