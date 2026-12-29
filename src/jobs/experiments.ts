import { readLearnerChoices } from '../db/settings.js';
import { learnerName } from '../db/schema/index.js';
import type { Learner } from '../db/learners.js';

const WEEK_MS = 7 * 24 * 60 * 60_000;

/** The learners that are switched on, in the order they take turns. */
export async function askedLearners(): Promise<Learner[]> {
  const choices = await readLearnerChoices();
  return learnerName.enumValues.filter((learner) => choices.get(learner)?.asking);
}

/** One comparison is asked at a time, so several learners that are on take turns by the week. */
export const turnOf = <T>(learners: readonly T[], now: Date): T => learners[Math.floor(now.getTime() / WEEK_MS) % learners.length]!;
