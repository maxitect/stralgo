import { writeOpinion } from '../db/opinions.js';
import { readWatches } from '../db/watches.js';
import { isDoubtful, isSeenAnswer, playedByOthers } from '../engine/seen.js';

type Answer = Pick<Parameters<typeof writeOpinion>[0], 'titleId' | 'viewerId' | 'opinion' | 'givenBy'>;

/** Writes one rating as a tap gives it, with what a play of the title already says of it (SPEC §8.3). */
export async function ratingWriter(answer: Answer, everyLevel: boolean) {
  const watch = (await readWatches([answer.titleId])).get(answer.titleId)!;
  // An answer to one that may be false is a look at it, which keeps its age (SPEC §8.3)
  const mending = isDoubtful(watch, answer.viewerId);
  // So is a seen answer from outside the audience with every one on offer: it is meant, and not asked about
  const meant = isSeenAnswer(answer.opinion) && playedByOthers(watch, answer.viewerId) && !mending;
  return (updatedAt: Date, db?: Parameters<typeof writeOpinion>[1]) => {
    const confirmedAt = everyLevel ? new Date(updatedAt.getTime() + (meant ? 1 : 0)) : null;
    return writeOpinion({ ...answer, updatedAt, confirmedAt }, db, mending);
  };
}
