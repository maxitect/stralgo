import { confirmationParts, confirmationPoints, type Part, testParts, testPoints } from '../backtest/learner-test.js';
import { loadFullData } from '../backtest/load.js';
import { foldOf, orderedPairs } from '../backtest/opinion-order.js';
import { sealAnswers } from '../backtest/splits.js';
import { loadConfig } from '../config.js';
import { requestJob, LEARNER_TEST } from '../db/job-requests.js';
import { unendedRuns } from '../db/job-run.js';
import { activeViewers } from '../db/labels.js';
import {
  addReply,
  addSeconds,
  addTest,
  answersUpTo,
  endTest,
  findTest,
  finishTest,
  hasRecord,
  type Learner,
  type LearnerTest,
  noteService,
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
import { params } from '../engine/params.js';
import { type Version, versions } from '../engine/scales.js';
import { learnerEnv } from '../env.js';
import { errorMessage } from '../error-message.js';
import { chainPassed, everyClock, holdOver } from '../schedule.js';
import { health, type LearnerHealth, LearnerLost } from '../sources/learner.js';
import { afterChain, chainClose, tabpfnVerdict } from './learner-machine.js';
import { sweepReplies, testLearner } from './learner-replies.js';
import { shareAfterTest } from './strategy-results.js';
import type { HouseholdDb } from '../db/index.js';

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
export async function newPairs(db: HouseholdDb, viewerIds: number[]): Promise<Map<number, { answers: number; pairs: number }>> {
  const unread = Map.groupBy(await unreadAnswers(db, viewerIds), (one) => one.viewerId);
  return new Map(
    viewerIds.map((id) => {
      const answers = unread.get(id) ?? [];
      const said = answers.flatMap(({ titleId, opinion }) => (opinion === 'skip' ? [] : [{ titleId, opinion }]));
      return [id, { answers: answers.length, pairs: orderedPairs(said).liked.length }];
    }),
  );
}

/** Whether the learner's latest finished test passed points 1 to 5, and the viewers a confirmation would score. */
export async function confirmable(db: HouseholdDb, learner: Learner, viewerIds: number[]) {
  const latest = (await readTests(db)).find((one) => one.learner === learner && one.kind === 'test' && one.state === 'done');
  const points = latest ? await readPoints(db, [latest.id]) : [];
  const pairs = await newPairs(db, viewerIds);
  const passed = points.length > 0 && points.every((one) => one.passed);
  const scored = viewerIds.filter((id) => pairs.get(id)!.pairs >= params.confirm_min_pairs);
  return { passed, pairs, scored, offered: passed && scored.length > 0 };
}

/** Whether a chain is close, or one came due since the run began and waits for it: a test gives way to both (SPEC §10.4). */
async function chainDue(began: Date): Promise<boolean> {
  const clocks = await everyClock(loadConfig());
  const now = new Date();
  return holdOver(clocks, now) === 'all' || clocks.some(({ chains, timezone }) => chainPassed(chains, timezone, began, now));
}

class Halt extends Error {
  constructor(readonly why: 'stop' | 'give way' | 'chain close') {
    super(why);
  }
}

export type TestOptions = {
  /** Whether to give way now, in place of what the schedule says. */
  due?: () => Promise<boolean>;
  /** The learner's version, in place of the one of its name. */
  version?: Version;
};

/** Refuses what the last check of the machine does not allow. A service that does not answer is not a refusal. */
async function assertAllowed(): Promise<void> {
  const verdict = await tabpfnVerdict();
  if (verdict.state === 'down') throw new LearnerLost(verdict.said);
  if (verdict.state !== 'can run') throw new Error(verdict.said);
}

/** The service a test runs on. It stays on the device and the version of it that it began with. */
async function serviceFor(db: HouseholdDb, test: LearnerTest): Promise<LearnerHealth> {
  await assertAllowed();
  const now = await health(learnerEnv().LEARNER_URL!);
  if (test.device && (test.device !== now.device || test.serviceVersion !== now.version)) {
    throw new Error('The learner service changed since the test began. Start it again.');
  }
  await updateTest(db, test.id, { device: now.device, serviceVersion: now.version });
  return now;
}

/** A test whose calls would take longer than the limit stops at the first one, which says how long they take. */
function tooLong(seconds: number, calls: number): Error | undefined {
  if (seconds * calls <= params.learner_test_max_hours * 3600) return undefined;
  return new Error(
    `A test would take about ${Math.round((seconds * calls) / 3600)} hours here, more than the limit of ${params.learner_test_max_hours}.`,
  );
}

async function work(db: HouseholdDb, test: LearnerTest, { due, version }: TestOptions) {
  const began = new Date();
  let last = began.getTime();
  // A clean point: nothing of a part is stored before it
  const between = async () => {
    // Lets the timers of the process run, among them the looks for a page's jobs
    await new Promise((resolve) => setImmediate(resolve));
    const now = Date.now();
    await addSeconds(db, test.id, (now - last) / 1000);
    last = now;
    const held = await findTest(db, test.id);
    // None once the household has left
    if (!held || held.stopRequested || held.finishedAt) throw new Halt('stop');
    if (await (due ? due() : chainDue(began))) throw new Halt('give way');
  };
  await between();
  // A call takes far longer than a step, so none is begun where one could hold up a chain
  const beforeCall = async () => {
    await between();
    if (!due && (await chainClose())) throw new Halt('chain close');
  };
  // A version given stands for the learner: only TabPFN's own is asked of the service
  const service = test.learner === 'tabpfn' && !version ? await serviceFor(db, test) : undefined;
  const startedAt = test.startedAt ?? new Date();
  const asOf = test.asOf ?? startedAt;
  await updateTest(db, test.id, { state: 'running', startedAt, asOf });

  const viewerIds = (await activeViewers(db)).map(({ id }) => id);
  const confirmation = test.kind === 'confirmation';
  const offer = confirmation ? await confirmable(db, test.learner, viewerIds) : undefined;
  if (offer && !offer.offered) {
    throw new Error(
      offer.passed
        ? `no viewer has ${params.confirm_min_pairs} pairs of new answers`
        : 'the latest test of this learner did not pass points 1 to 5',
    );
  }

  // Without a record, half of the answers then given count as read, and are added when the test finishes
  const started = await hasRecord(db);
  const read = started
    ? await readRecord(db)
    : (await answersUpTo(db, startedAt)).filter(({ titleId }) => foldOf(titleId) % 2 === 0);
  const isRead = new Set(read.map((one) => `${one.titleId},${one.viewerId}`));
  const sealed = (titleId: string, viewerId: number) => !isRead.has(`${titleId},${viewerId}`);
  const all = await loadFullData(db);
  const remote = service && testLearner(test.id, service, all.vectors);
  const reading = remote?.reading ?? version ?? versions[test.learner];
  let calls = 0;
  // The learner is asked outside the step, since nothing may be awaited while the engine has a version's settings: the
  // same step of a part that only records comes first, then its calls, then the step that reads them
  const run = async (part: Part, recorded?: Part) => {
    for (const [at, step] of part.steps.entries()) {
      await between();
      if (remote && step.asks) {
        recorded!.steps[at]!.run();
        await remote.fetch({
          before: beforeCall,
          after: async (seconds) => {
            const refused = (await addReply(db, test.id, seconds)) === 1 && tooLong(seconds, calls);
            if (refused) throw refused;
          },
        });
      }
      step.run();
    }
    await between();
    return part.figures();
  };

  const prepare = async (parts: (version: Version) => Part[]) => {
    const made = parts(reading);
    calls = made.reduce((sum, part) => sum + part.calls, 0);
    if (remote) await updateTest(db, test.id, { calls });
    const recorded = remote && parts(remote.recording);
    return made.map((part, at) => ({ part, recorded: recorded?.[at] }));
  };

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
    for (const { part, recorded } of await prepare((one) => confirmationParts(all, scored, sealed, one, asOf))) {
      figures.push(...(await run(part, recorded)));
    }
    if (!(await finishTest(db, test.id, confirmationPoints(figures), unread, figures))) throw new Halt('stop');
    return figures.length;
  }

  const data = { ...all, inputs: sealAnswers(all.inputs, sealed) };
  const done = new Set((await readParts(db, test.id)).map((part) => `${part.section},${part.viewerId}`));
  for (const { part, recorded } of await prepare((one) => testParts(data, one, asOf))) {
    if (!done.has(`${part.section},${part.viewerId}`)) await savePart(db, test.id, part, await run(part, recorded));
  }
  const figures = await readFigures(db, [test.id]);
  if (!(await finishTest(db, test.id, testPoints(figures), started ? [] : read))) throw new Halt('stop');
  return figures.length;
}

/** Whether nothing has been kept of the test for longer than the service may be away. */
async function lostTooLong(db: HouseholdDb, id: number): Promise<boolean> {
  const test = (await findTest(db, id))!;
  const since = test.progressedAt ?? test.startedAt ?? test.requestedAt;
  return Date.now() - since.getTime() > params.learner_lost_max_hours * 3_600_000;
}

/**
 * Runs the test to its end, or to where it gives way, and asks then to be run again. It ends it where it was stopped or
 * failed. A second run beside it does nothing.
 */
async function runTest(db: HouseholdDb, id: number, options: TestOptions) {
  // Also after a failure, which is thrown on: its replies go with it
  const outcome = await withTestLock(db, async () => {
    const test = await findTest(db, id);
    if (!test || test.finishedAt) return { rowsWritten: 0 };
    if (test.stopRequested) {
      await endTest(db, id, 'stopped');
      return { rowsWritten: 0 };
    }
    try {
      const rowsWritten = await work(db, test, options);
      console.log(`learner-test ${test.learner}: ${test.kind} finished, ${rowsWritten} figures`);
      await shareAfterTest(db, id);
      return { rowsWritten };
    } catch (error) {
      if (error instanceof Halt && error.why === 'stop') {
        await endTest(db, id, 'stopped');
        console.log(`learner-test ${test.learner}: stopped`);
      } else if (error instanceof Halt) {
        await updateTest(db, id, { state: 'paused' });
        console.log(`learner-test ${test.learner}: gives way, and goes on later`);
        return error.why === 'chain close' ? { rowsWritten: 0, after: afterChain() } : { rowsWritten: 0, again: true };
      } else if (error instanceof LearnerLost && !(await lostTooLong(db, id))) {
        await noteService('tabpfn', { answering: false });
        await updateTest(db, id, { state: 'paused' });
        console.log(`learner-test ${test.learner}: ${error.message}, and goes on later`);
        return { rowsWritten: 0, after: new Date(Date.now() + params.learner_retry_minutes * 60_000) };
      } else {
        await endTest(db, id, 'failed', errorMessage(error));
        throw error;
      }
      return { rowsWritten: 0 };
    }
  }).finally(() => sweepReplies());
  if (outcome === 'locked') {
    console.log('learner-test: another run is working on a test');
    return { rowsWritten: 0 };
  }
  // Once the lock is free, or the scheduler could find this run still at it
  if ('again' in outcome) await requestJob(db, LEARNER_TEST, String(id));
  if ('after' in outcome) await requestJob(db, LEARNER_TEST, String(id), outcome.after);
  return { rowsWritten: outcome.rowsWritten };
}

export async function learnerTest(db: HouseholdDb, order: Order, options: TestOptions = {}) {
  if (order.command === 'read-until') {
    // A test that has begun has sealed by its own half
    if (await unfinishedTest(db)) throw new Error('learner-test: stop the waiting or running test first');
    const added = await startRecord(db, order.until);
    console.log(`learner-test: ${added} answers count as read`);
    return { rowsWritten: added };
  }
  if (order.command === 'run') return runTest(db, order.id, options);
  if (order.learner === 'tabpfn' && !options.version) await assertAllowed();
  const made = await addTest(db, order.learner, order.kind);
  if (!made) throw new Error('learner-test: a test is already waiting or running');
  if (order.asOf) await updateTest(db, made.id, { asOf: order.asOf });
  return runTest(db, made.id, options);
}

/**
 * A test that a restart cut off, or whose request was lost, is asked for again. One that was cut off too often with
 * nothing kept in between fails: it may be what brings the scheduler down.
 */
export async function resumeLearnerTest(db: HouseholdDb): Promise<void> {
  await sweepReplies({ comparisons: true });
  const test = await unfinishedTest(db);
  if (!test) return;
  if ((await unendedRuns(db, 'learner-test', test.progressedAt ?? test.requestedAt)) >= params.learner_test_cuts) {
    return endTest(db, test.id, 'failed', `the scheduler stopped ${params.learner_test_cuts} times while it ran`);
  }
  await requestJob(db, LEARNER_TEST, String(test.id));
}
