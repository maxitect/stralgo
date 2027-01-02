import { createHash, randomInt } from 'node:crypto';
import { sharesOfYes } from '../backtest/versions.js';
import { dayIn } from '../day.js';
import { COMPARISON_ENDED, requestJob } from '../db/job-requests.js';
import { activeViewers } from '../db/labels.js';
import { findTest, type LearnerTest, readFigures, readPoints, readService } from '../db/learners.js';
import { strategyName } from '../db/schema/index.js';
import { loadSettings } from '../db/settings.js';
import { addResult, answersBehind, type Finding, sharesResults } from '../db/strategies.js';
import { addVersionRun, latestVersionRun, readVersionAnswers } from '../db/versions.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import type { HouseholdDb } from '../db/index.js';

// SPEC §9.8: what a test or a comparison found, handed to the system admin where there is one and the household says yes.
// A result is numbers alone, and nothing of it may reach a log

type Result = Parameters<typeof addResult>[1];
type Points = Parameters<typeof addResult>[2]['points'];
type Measure = Finding['figures'][number]['measure'];

/** The engine's weights and what a learner is set to: another tuning is another version, whose results are not the same thing. */
export const engineVersion = () =>
  createHash('sha256')
    .update(JSON.stringify(Object.entries(params).filter(([name]) => /^(w|learned|chance)_/.test(name)).sort()))
    .digest('hex')
    .slice(0, 12);

/** In an order drawn anew, so that _person 1_ of two results is not the same one. */
function shuffled<T>(given: readonly T[]): T[] {
  const rows = [...given];
  for (let at = rows.length - 1; at > 0; at -= 1) {
    const other = randomInt(at + 1);
    [rows[at], rows[other]] = [rows[other]!, rows[at]!];
  }
  return rows;
}

/**
 * Stores what was found for the household's viewers. Somebody with too few answers is counted and has no figures, and then
 * no point either: one is settled over everybody, so beside the figures of the others it would tell how that person did.
 */
export async function share(db: HouseholdDb, result: Result, findings: readonly Finding[], points: Points = [], now = new Date()): Promise<boolean> {
  const { timezone } = await loadSettings(db);
  const enough = (one: Finding) => one.answers >= params.strategy_min_answers;
  const people = shuffled(findings.filter((one) => enough(one) && one.figures.length));
  const tooFew = findings.filter((one) => !enough(one)).length;
  return addResult(db, result, { people, tooFew, points: tooFew ? [] : points }, dayIn(timezone, now));
}

// A count of hits with the share of the same titles would tell how many were hidden
const isStored = (measure: string): measure is Measure => measure !== 'hits_5';

/** The result of a finished test of a learner. */
export async function shareTest(db: HouseholdDb, test: LearnerTest, now = new Date()): Promise<boolean> {
  if (!(await sharesResults(db))) return false;
  const found = await readFigures(db, [test.id]);
  const answers = await answersBehind(db, test);
  const findings = (await activeViewers(db)).map(({ id }): Finding => {
    const own = found.filter((one) => one.viewerId === id);
    const watched = own.flatMap(({ measure, of }) => (measure.startsWith('recall') && of !== null ? [of] : []));
    return {
      viewerId: id,
      answers: answers.get(id) ?? 0,
      watches: watched.length ? Math.max(...watched) : null,
      figures: own.flatMap(({ measure, rowGroup, titleType, engine, learner, low, high }) =>
        isStored(measure) ? [{ measure, rowGroup, titleType, engine, strategy: learner, low, high }] : [],
      ),
    };
  });
  const points = (await readPoints(db, [test.id])).map(({ point, passed }) => ({ point, passed }));
  return share(db, { strategy: test.learner, source: test.kind, version: test.serviceVersion ?? engineVersion() }, findings, points, now);
}

/** As `shareTest`, once a test is over: the test stands, whatever becomes of this. */
export async function shareAfterTest(db: HouseholdDb, testId: number): Promise<void> {
  try {
    const test = await findTest(db, testId);
    if (test?.state === 'done') await shareTest(db, test);
  } catch (error) {
    console.error(`strategy results: ${errorMessage(error)}`);
  }
}

type Version = Parameters<typeof addVersionRun>[1];

/** The verdicts given on the version's own picks and on the served engine's, over every comparison of it so far. */
export async function shareComparison(db: HouseholdDb, version: string, now = new Date()): Promise<boolean> {
  const strategy = strategyName.enumValues.find((name) => name === version);
  if (!strategy) throw new Error(`Usage: ${COMPARISON_ENDED} ${strategyName.enumValues.join('|')}`);
  if (!(await sharesResults(db))) return false;
  const viewers = await activeViewers(db);
  // One they had seen counts for neither side (SPEC §9.7)
  const all = (await readVersionAnswers(db, viewers.map(({ id }) => id))).filter((one) => one.version === version && one.verdict !== 'seen');
  if (!all.length) return false;
  const findings = viewers.map(({ id }): Finding => {
    const own = all.filter((one) => one.viewerId === id);
    const { served, version: others, shares, difference } = sharesOfYes(own);
    const told = Math.min(served, others) >= params.version_min_answers && shares.served && shares.version && difference;
    return {
      viewerId: id,
      // Both sides together, unless one has too few to say anything
      answers: told ? own.length : 0,
      watches: null,
      figures: told
        ? [{ measure: 'yes_share', engine: shares.served!.value, strategy: shares.version!.value, low: difference.low, high: difference.high }]
        : [],
    };
  });
  const run = version === 'tabpfn' ? (await readService('tabpfn'))?.version : undefined;
  return share(db, { strategy, source: 'comparison', version: run ?? engineVersion() }, findings, [], now);
}

/**
 * Puts a comparison in the place of the one that was asked about, which ends with that. What it found is worked out by
 * the scheduler, since this is called by a page too. Nothing is asked for where nobody is told.
 */
export async function nextComparison(db: HouseholdDb, version: Version, found: Parameters<typeof addVersionRun>[2] = []): Promise<void> {
  const before = await latestVersionRun(db);
  await addVersionRun(db, version, found);
  if (before && before.version !== 'engine' && (await sharesResults(db))) await requestJob(db, COMPARISON_ENDED, before.version);
}
