import { confirmationParts, confirmationPoints, type Part, testParts, testPoints } from '../backtest/learner-test.js';
import { loadFullData } from '../backtest/load.js';
import { foldOf, orderedPairs } from '../backtest/opinion-order.js';
import { sealAnswers } from '../backtest/splits.js';
import { requestJob, LEARNER_TEST } from '../db/job-requests.js';
import { unendedRuns } from '../db/job-run.js';
import { activeViewers } from '../db/labels.js';
import {
  addSeconds,
  addTest,
  answersUpTo,
  endTest,
  findTest,
  finishTest,
  hasRecord,
  type Learner,
  type LearnerTest,
  readFigures,
  readParts,
  readPoints,
  readRecord,
  readTests,
  savePart,
  startRecord,
  unfinishedTest,
  unreadAnswers,
  updateTest,
  withTestLock,
} from '../db/learners.js';
import { learnerName } from '../db/schema/index.js';
import { loadSettings } from '../db/settings.js';
import { params } from '../engine/params.js';
import { type Version, versions } from '../engine/scales.js';
import { errorMessage } from '../error-message.js';
import { chainPassed, rebuildHold, scheduleWith } from '../schedule.js';

const usage = `Usage: learner-test ${learnerName.enumValues.join('|')} [confirm] [--date <day>] | --read-until <date>`;

type Order =
  | { command: 'read-until'; until: Date }
  /** A test that is already there, asked for by the page or the scheduler. */
  | { command: 'run'; id: number }
  | { command: 'new'; learner: Learner; kind: LearnerTest['kind']; asOf?: Date };

const day = (text: string | undefined) => {
  const date = new Date(text ?? '');
  if (Number.isNaN(date.getTime())) throw new Error(usage);
  return date;
};

export function parseLearnerTestArgs([first, ...rest]: string[]): Order {
  if (first === '--read-until' && rest.length === 1) return { command: 'read-until', until: day(rest[0]) };
  if (first && /^\d+$/.test(first) && !rest.length) return { command: 'run', id: Number(first) };
  const learner = learnerName.enumValues.find((name) => name === first);
  const kind = rest[0] === 'confirm' ? 'confirmation' : 'test';
  const left = rest.slice(kind === 'confirmation' ? 1 : 0);
  if (!learner || (left.length && (left[0] !== '--date' || left.length !== 2))) throw new Error(usage);
  return { command: 'new', learner, kind, ...(left.length && { asOf: day(left[1]) }) };
}

/** The pairs of liked over disliked that each viewer's answers read by no test give. */
export async function newPairs(viewerIds: number[]): Promise<Map<number, { answers: number; pairs: number }>> {
  const unread = Map.groupBy(await unreadAnswers(viewerIds), (one) => one.viewerId);
  return new Map(
    viewerIds.map((id) => {
      const answers = unread.get(id) ?? [];
      const said = answers.flatMap(({ titleId, opinion }) => (opinion === 'skip' ? [] : [{ titleId, opinion }]));
      return [id, { answers: answers.length, pairs: orderedPairs(said).liked.length }];
    }),
  );
}

/** Whether the learner's latest finished test passed points 1 to 5, and the viewers a confirmation would score. */
export async function confirmable(learner: Learner, viewerIds: number[]) {
  const latest = (await readTests()).find((one) => one.learner === learner && one.kind === 'test' && one.state === 'done');
  const points = latest ? await readPoints([latest.id]) : [];
  const pairs = await newPairs(viewerIds);
  const passed = points.length > 0 && points.every((one) => one.passed);
  const scored = viewerIds.filter((id) => pairs.get(id)!.pairs >= params.confirm_min_pairs);
  return { passed, pairs, scored, offered: passed && scored.length > 0 };
}

/** Whether a chain is close, or one came due since the run began and waits for it: a test gives way to both (SPEC §10.4). */
async function chainDue(began: Date): Promise<boolean> {
  const settings = await loadSettings();
  const chains = scheduleWith(settings.schedule, settings);
  const now = new Date();
  return rebuildHold(chains, settings.timezone, now) === 'all' || chainPassed(chains, settings.timezone, began, now);
}

class Halt extends Error {
  constructor(readonly why: 'stop' | 'give way') {
    super(why);
  }
}

export type TestOptions = {
  /** Whether to give way now, in place of what the schedule says. */
  due?: () => Promise<boolean>;
  /** The learner's version, in place of the one of its name. */
  version?: Version;
};

async function work(test: LearnerTest, { due, version = versions[test.learner] }: TestOptions) {
  const began = new Date();
  let last = began.getTime();
  // A clean point: nothing of a part is stored before it
  const between = async () => {
    // Lets the timers of the process run, among them the looks for a page's jobs
    await new Promise((resolve) => setImmediate(resolve));
    const now = Date.now();
    await addSeconds(test.id, (now - last) / 1000);
    last = now;
    const { stopRequested, finishedAt } = (await findTest(test.id))!;
    if (stopRequested || finishedAt) throw new Halt('stop');
    if (await (due ? due() : chainDue(began))) throw new Halt('give way');
  };
  const run = async (part: Part) => {
    for (const step of part.steps) {
      await between();
      step();
    }
    await between();
    return part.figures();
  };

  await between();
  const startedAt = test.startedAt ?? new Date();
  const asOf = test.asOf ?? startedAt;
  await updateTest(test.id, { state: 'running', startedAt, asOf });

  const viewerIds = (await activeViewers()).map(({ id }) => id);
  const confirmation = test.kind === 'confirmation';
  const offer = confirmation ? await confirmable(test.learner, viewerIds) : undefined;
  if (offer && !offer.offered) {
    throw new Error(
      offer.passed
        ? `no viewer has ${params.confirm_min_pairs} pairs of new answers`
        : 'the latest test of this learner did not pass points 1 to 5',
    );
  }

  // Without a record, half of the answers then given count as read, and are added when the test finishes
  const started = await hasRecord();
  const read = started
    ? await readRecord()
    : (await answersUpTo(startedAt)).filter(({ titleId }) => foldOf(titleId) % 2 === 0);
  const isRead = new Set(read.map((one) => `${one.titleId},${one.viewerId}`));
  const sealed = (titleId: string, viewerId: number) => !isRead.has(`${titleId},${viewerId}`);
  const all = await loadFullData();

  if (offer) {
    const scored = all.inputs.viewers.filter(({ id }) => offer.scored.includes(id));
    // Exactly what this run reads: an answer given after the data was loaded is left for another
    const unread = all.inputs.titles.flatMap(({ titleId, opinions }) =>
      (opinions ?? []).flatMap(({ viewerId }) =>
        offer.scored.includes(viewerId) && sealed(titleId, viewerId) ? [{ viewerId, titleId }] : [],
      ),
    );
    const figures = [];
    // All in one go, since the parts of one would not read the same answers as those of another
    for (const part of confirmationParts(all, scored, sealed, version, asOf)) figures.push(...(await run(part)));
    if (!(await finishTest(test.id, confirmationPoints(figures), unread, figures))) throw new Halt('stop');
    return figures.length;
  }

  const data = { ...all, inputs: sealAnswers(all.inputs, sealed) };
  const done = new Set((await readParts(test.id)).map((part) => `${part.section},${part.viewerId}`));
  for (const part of testParts(data, version, asOf)) {
    if (!done.has(`${part.section},${part.viewerId}`)) await savePart(test.id, part, await run(part));
  }
  const figures = await readFigures([test.id]);
  if (!(await finishTest(test.id, testPoints(figures), started ? [] : read))) throw new Halt('stop');
  return figures.length;
}

/**
 * Runs the test to its end, or to where it gives way, and asks then to be run again. It ends it where it was stopped or
 * failed. A second run beside it does nothing.
 */
async function runTest(id: number, options: TestOptions) {
  const outcome = await withTestLock(async () => {
    const test = await findTest(id);
    if (!test || test.finishedAt) return { rowsWritten: 0 };
    if (test.stopRequested) {
      await endTest(id, 'stopped');
      return { rowsWritten: 0 };
    }
    try {
      const rowsWritten = await work(test, options);
      console.log(`learner-test ${test.learner}: ${test.kind} finished, ${rowsWritten} figures`);
      return { rowsWritten };
    } catch (error) {
      if (error instanceof Halt && error.why === 'stop') {
        await endTest(id, 'stopped');
        console.log(`learner-test ${test.learner}: stopped`);
      } else if (error instanceof Halt) {
        await updateTest(id, { state: 'paused' });
        console.log(`learner-test ${test.learner}: gives way, and goes on later`);
        return { rowsWritten: 0, again: true };
      } else {
        await endTest(id, 'failed', errorMessage(error));
        throw error;
      }
      return { rowsWritten: 0 };
    }
  });
  if (outcome === 'locked') {
    console.log('learner-test: another run is working on a test');
    return { rowsWritten: 0 };
  }
  // Once the lock is free, or the scheduler could find this run still at it
  if ('again' in outcome) await requestJob(LEARNER_TEST, String(id));
  return { rowsWritten: outcome.rowsWritten };
}

export async function learnerTest(order: Order, options: TestOptions = {}) {
  if (order.command === 'read-until') {
    // A test that has begun has sealed by its own half
    if (await unfinishedTest()) throw new Error('learner-test: stop the waiting or running test first');
    const added = await startRecord(order.until);
    console.log(`learner-test: ${added} answers count as read`);
    return { rowsWritten: added };
  }
  if (order.command === 'run') return runTest(order.id, options);
  const made = await addTest(order.learner, order.kind);
  if (!made) throw new Error('learner-test: a test is already waiting or running');
  if (order.asOf) await updateTest(made.id, { asOf: order.asOf });
  return runTest(made.id, options);
}

/**
 * A test that a restart cut off, or whose request was lost, is asked for again. One that was cut off too often fails:
 * it may be what brings the scheduler down.
 */
export async function resumeLearnerTest(): Promise<void> {
  const test = await unfinishedTest();
  if (!test) return;
  if ((await unendedRuns('learner-test', test.requestedAt)) >= params.learner_test_cuts) {
    return endTest(test.id, 'failed', `the scheduler stopped ${params.learner_test_cuts} times while it ran`);
  }
  await requestJob(LEARNER_TEST, String(test.id));
}
