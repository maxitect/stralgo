import { hasSystemAdmin } from '../db/accounts.js';
import { LEARNER_FOR_ALL, LEARNER_TEST, requestJob } from '../db/job-requests.js';
import { addTest, changedSince, type Learner, readTests, unfinishedTest } from '../db/learners.js';
import { listHouseholds } from '../db/households.js';
import { householdDb } from '../db/index.js';
import { learnerName } from '../db/schema/index.js';
import { sharesResults } from '../db/strategies.js';
import { chainsSince } from '../db/stremio-connection.js';
import { stopAsking } from './learner-machine.js';
import { shareTest } from './strategy-results.js';

/**
 * Asks for a test of the learner in each household that shares its results: they wait in the queue, and run one after
 * another. Never for a confirmation, which spends sealed answers and is the household's own to start (SPEC §9.8).
 */
async function testForAll(learner: Learner): Promise<void> {
  for (const { id } of await listHouseholds()) {
    const db = householdDb(id);
    if (!(await sharesResults(db)) || !(await chainsSince(db)) || (await unfinishedTest(db))) continue;
    const last = (await readTests(db)).find((one) => one.learner === learner && one.kind === 'test' && one.state === 'done');
    // Another would say the same. What this one said may never have been told, as from before there was anybody to tell
    if (last && !(await changedSince(db, last))) {
      await shareTest(db, last);
      continue;
    }
    const made = await addTest(db, learner, 'test');
    if (made) await requestJob(db, LEARNER_TEST, String(made.id));
  }
}

/** What the system admin asks of every household at once: `test` or `stop`, and the learner. */
export async function learnerForAll(args: string[]): Promise<void> {
  const [what, name, ...rest] = args.flatMap((arg) => arg.split(' '));
  const learner = learnerName.enumValues.find((one) => one === name);
  if (!learner || rest.length || (what !== 'test' && what !== 'stop')) throw new Error(`Usage: ${LEARNER_FOR_ALL} test|stop ${learnerName.enumValues.join('|')}`);
  if (!(await hasSystemAdmin())) return;
  await (what === 'test' ? testForAll(learner) : stopAsking(learner));
}
