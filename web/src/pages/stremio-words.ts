import type { notificationSchema } from '@schema/notifications';
import type { z } from 'zod';

type Announced = Pick<Extract<z.infer<typeof notificationSchema>, { kind: 'stremio' }>, 'marksOn' | 'likesOn' | 'startsAt' | 'newAtOnce'>;

/** The heading of the announcement, and what it says about the day that sending starts (SPEC §4.4). */
export function stremioWords({ marksOn, likesOn, startsAt, newAtOnce }: Announced): { heading: string; wait?: string } {
  if (!marksOn && !likesOn) return { heading: 'Nothing is written to Stremio' };
  // Likes wait for no day, nor does a new answer where `config.json` switched the marks on
  const now = 'Your ratings now go to Stremio';
  if (!startsAt) return { heading: now };
  if (newAtOnce) {
    const also = likesOn ? ', and so are likes and loves' : '';
    return { heading: now, wait: `Films answered from now on are marked at once${also}. Those answered before are marked from ${startsAt}.` };
  }
  if (likesOn) {
    return { heading: now, wait: `No film has been marked yet: that starts on ${startsAt}. Likes and loves wait for no day.` };
  }
  return { heading: 'Your ratings will go to Stremio', wait: `Nothing has been sent yet. It starts on ${startsAt}.` };
}
