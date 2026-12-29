import { readLearnerChoices } from '../db/settings.js';
import { learnerName } from '../db/schema/index.js';
import type { Learner } from '../db/learners.js';
import { addVersionRun } from '../db/versions.js';
import { compareVersions } from './versions.js';

const WEEK_MS = 7 * 24 * 60 * 60_000;

/** The learners that are switched on, in the order they take turns. */
export async function askedLearners(): Promise<Learner[]> {
  const choices = await readLearnerChoices();
  return learnerName.enumValues.filter((learner) => choices.get(learner)?.asking);
}

/** One comparison is asked at a time, so several learners that are on take turns by the week. */
export const turnOf = <T>(learners: readonly T[], now: Date): T => learners[Math.floor(now.getTime() / WEEK_MS) % learners.length]!;

/** What `job versions` does for the learner, whose name is its version's (SPEC §9.7). Switched off meanwhile, it asks nothing. */
export async function askAbout(learner: Learner, options?: Parameters<typeof compareVersions>[1]) {
  const counts = await compareVersions(learner, options);
  if (!(await askedLearners()).includes(learner)) await addVersionRun('engine', []);
  return counts;
}
