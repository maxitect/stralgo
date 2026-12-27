import type { buildProfile } from './profile.js';
import { tasteMatcher } from './score.js';

type Profile = Pick<ReturnType<typeof buildProfile>, 'exemplars' | 'antiExemplars'>;

/**
 * How much each liked title shapes the rows (SPEC §8.3): its share of the taste match (SPEC §6.2) of every title
 * `shown` in them, summed. One that shapes none is left out.
 */
export function shapes(profile: Profile, vectors: ReadonlyMap<string, ArrayLike<number>>, shown: readonly string[]) {
  const match = tasteMatcher(profile, vectors);
  const found = new Map<string, number>();
  for (const titleId of shown) {
    const vector = vectors.get(titleId);
    if (!vector) continue;
    for (const { titleId: liked, share } of match(vector, titleId).exemplars) {
      found.set(liked, (found.get(liked) ?? 0) + share);
    }
  }
  return found;
}
