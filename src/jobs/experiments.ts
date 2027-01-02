import { requestJob } from '../db/job-requests.js';
import { readLearnerChoices } from '../db/settings.js';
import { learnerName } from '../db/schema/index.js';
import type { Learner } from '../db/learners.js';
import { afterChain, chainClose } from './learner-machine.js';
import { nextComparison } from './strategy-results.js';
import { ChainClose, compareVersions } from './versions.js';
import type { HouseholdDb } from '../db/index.js';

const WEEK_MS = 7 * 24 * 60 * 60_000;

/** The learners that are switched on, in the order they take turns. */
export async function askedLearners(db: HouseholdDb): Promise<Learner[]> {
  const choices = await readLearnerChoices(db);
  return learnerName.enumValues.filter((learner) => choices.get(learner)?.asking);
}

/** One comparison is asked at a time, so several learners that are on take turns by the week. */
export const turnOf = <T>(learners: readonly T[], now: Date): T => learners[Math.floor(now.getTime() / WEEK_MS) % learners.length]!;

/**
 * What `job versions` does for the learner, whose name is its version's (SPEC §9.7). Switched off meanwhile, it asks nothing.
 * Where a chain comes close before a call to the learner service, it is asked for again and starts over after it.
 */
export async function askAbout(db: HouseholdDb, learner: Learner, options?: Parameters<typeof compareVersions>[2]) {
  let counts;
  try {
    counts = await compareVersions(db, learner, { due: () => chainClose(), ...options });
  } catch (error) {
    if (!(error instanceof ChainClose)) throw error;
    console.log(`experiments: ${error.message}, and it goes on later`);
    await requestJob(db, 'experiments', '', afterChain());
    return { rowsWritten: 0 };
  }
  if (!(await askedLearners(db)).includes(learner)) await nextComparison(db, 'engine');
  return counts;
}
