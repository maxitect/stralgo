import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { stremioSwitches } from '../db/settings.js';
import { readAnnouncement, readStandingLikes, startsAt } from '../db/stremio-likes.js';
import { readMarkSwitch, readStandingMarks } from '../db/stremio-marks.js';
import { readReplacement } from '../db/stremio-replacement.js';
import { params } from '../engine/params.js';
import { planMarks } from '../jobs/mark-watched.js';
import { planLikes } from '../jobs/send-likes.js';
import { lastSyncProblem } from './status-jobs.js';
import type { HouseholdDb } from '../db/index.js';

async function replaceState(db: HouseholdDb, now: Date) {
  const row = await readReplacement(db);
  const fresh = (at: Date) => now.getTime() - at.getTime() <= params.stremio_count_valid_minutes * 60_000;
  // Numbers that are too old to be agreed to are not shown: the switch is off until it is tapped again
  const counted = row?.countedAt && (fresh(row.countedAt) ? 'counted' : 'off');
  const state = !row ? 'off' : row.confirmedAt ? 'on' : (counted ?? 'counting');
  return {
    state: state as 'off' | 'counting' | 'counted' | 'on',
    // A count that a restart cut off never says so
    failed: state === 'counting' && (!!row!.failedAt || !fresh(row!.askedAt)),
    countedAt: row?.countedAt?.toISOString() ?? null,
    marks: row?.marks ?? false,
    likes: row?.likes ?? false,
    marksAdded: row?.marksAdded ?? 0,
    marksRemoved: row?.marksRemoved ?? 0,
    likesSet: row?.likesSet ?? 0,
    likesRemoved: row?.likesRemoved ?? 0,
  };
}

/**
 * What goes to Stremio, as far as the database can say: nothing is asked of Stremio. `waiting` counts what a run would
 * look at, also while the switch is off, so that it can be weighed before it is turned on. `startsAt` is null where the
 * day after the announcement holds nothing (SPEC §4.4).
 */
export async function stremioState(db: HouseholdDb, config: Pick<z.infer<typeof configSchema>, 'stremioMarks' | 'stremioLikes'>, now: Date) {
  const { marks, likes } = await stremioSwitches(db, config);
  const announced = await readAnnouncement(db);
  const work = await planMarks(db, await readMarkSwitch(db), true);
  const starts = announced && marks.on ? startsAt(announced) : null;
  const problem = await lastSyncProblem(db);
  return {
    marks: {
      on: marks.on,
      sent: (await readStandingMarks(db)).filter(({ sentAt }) => sentAt).length,
      waiting: work.send.length + work.takeBack.length,
    },
    likes: {
      on: likes.on,
      sent: (await readStandingLikes(db)).filter(({ like }) => like.sentStatus).length,
      // One that was left and is no longer asked for is closed without a word to Stremio
      waiting: (await planLikes(db)).filter(({ wanted, row }) => wanted || !row?.leftAt).length,
    },
    replace: await replaceState(db, now),
    startsAt: starts && starts > now ? starts : null,
    problem: problem === 'no key' || problem === 'key' || problem === 'unreadable' ? (problem as 'no key' | 'key' | 'unreadable') : null,
  };
}
