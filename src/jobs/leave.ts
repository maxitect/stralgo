import { forgetHousehold } from '../db/index.js';
import { removeHousehold } from '../db/removal.js';
import { errorMessage } from '../error-message.js';
import { sweepReplies } from './learner-replies.js';

/** Removes a household, with what this process holds of it and the files its tests left (SPEC §8.3). */
export async function leave(household: number): ReturnType<typeof removeHousehold> {
  const outcome = await removeHousehold(household);
  if (outcome === 'removed') {
    // The household is gone by now, whatever becomes of these. The scheduler lets go of its own
    const rest = await Promise.allSettled([forgetHousehold(household), sweepReplies()]);
    for (const one of rest) if (one.status === 'rejected') console.error(`leave: ${errorMessage(one.reason)}`);
    console.log('leave: a household was removed');
  }
  return outcome;
}
