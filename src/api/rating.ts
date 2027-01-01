import { writeOpinion } from '../db/opinions.js';
import { readWatches } from '../db/watches.js';
import { isDoubtful, isSeenAnswer, playedByOthers } from '../engine/seen.js';
import type { HouseholdDb } from '../db/index.js';

type Answer = Pick<Parameters<typeof writeOpinion>[1], 'titleId' | 'viewerId' | 'opinion' | 'givenBy'>;

/** Writes one rating as a tap gives it, with what a play of the title already says of it (SPEC §8.3). */
export async function ratingWriter(db: HouseholdDb, answer: Answer, everyLevel: boolean) {
  const watch = (await readWatches(db, [answer.titleId])).get(answer.titleId)!;
  // An answer to one that may be false is a look at it, which keeps its age (SPEC §8.3)
  const mending = isDoubtful(watch, answer.viewerId);
  // So is a seen answer from outside the audience with every one on offer: it is meant, and not asked about
  const meant = isSeenAnswer(answer.opinion) && playedByOthers(watch, answer.viewerId) && !mending;
  return (updatedAt: Date, tx = db) => {
    const confirmedAt = everyLevel ? new Date(updatedAt.getTime() + (meant ? 1 : 0)) : null;
    return writeOpinion(tx, { ...answer, updatedAt, confirmedAt }, mending);
  };
}
