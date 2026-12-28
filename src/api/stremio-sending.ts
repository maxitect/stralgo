import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { stremioSwitches } from '../db/settings.js';
import { readAnnouncement, readStandingLikes, startsAt } from '../db/stremio-likes.js';
import { readMarkSwitch, readStandingMarks } from '../db/stremio-marks.js';
import { planMarks } from '../jobs/mark-watched.js';
import { planLikes } from '../jobs/send-likes.js';
import { lastSyncProblem } from './status-jobs.js';

/**
 * What goes to Stremio, as far as the database can say: nothing is asked of Stremio. `waiting` counts what a run would
 * look at, also while the switch is off, so that it can be weighed before it is turned on. `startsAt` is null where the
 * day after the announcement holds nothing (SPEC §4.4).
 */
export async function stremioState(config: Pick<z.infer<typeof configSchema>, 'stremioMarks' | 'stremioLikes'>, now: Date) {
  const { marks, likes } = await stremioSwitches(config);
  const announced = await readAnnouncement();
  const work = await planMarks(await readMarkSwitch(), true);
  const starts = announced && marks.on ? startsAt(announced) : null;
  const problem = await lastSyncProblem();
  return {
    marks: {
      on: marks.on,
      sent: (await readStandingMarks()).filter(({ sentAt }) => sentAt).length,
      waiting: work.send.length + work.takeBack.length,
    },
    likes: {
      on: likes.on,
      sent: (await readStandingLikes()).filter(({ like }) => like.sentStatus).length,
      // One that was left and is no longer asked for is closed without a word to Stremio
      waiting: (await planLikes()).filter(({ wanted, row }) => wanted || !row?.leftAt).length,
    },
    startsAt: starts && starts > now ? starts : null,
    problem: problem === 'no key' || problem === 'key' || problem === 'unreadable' ? (problem as 'no key' | 'key' | 'unreadable') : null,
  };
}
