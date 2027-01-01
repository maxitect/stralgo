import type { libraryItems, librarySnapshots } from '../db/schema/index.js';
import { commonestAudience } from './attribution.js';
import { doneWatching, hasPlayed, isLook, isMarked, wasWatched } from './engagement.js';
import { params } from './params.js';
import { hasWatchedBit } from './watched.js';

type Item = Parameters<typeof isMarked>[0] & Pick<typeof libraryItems.$inferSelect, 'lastWatched' | 'mtime'>;

export type TimeOfWeek = 'weekday_day' | 'weekday_evening' | 'weekend';

/** When the title was last played. A title only marked as watched has a time that says nothing. */
export function playedAt(item: Item): Date | null {
  const played = item.timeWatched > 0 || item.overallTimeWatched > 0 || item.timeOffset > 0;
  return played && !isMarked(item) ? (item.lastWatched ?? item.mtime) : null;
}

/** The time of the week in a timezone. A night belongs to the day before it. */
export function timeOfWeek(at: Date, timeZone: string): TimeOfWeek {
  const shifted = new Date(at.getTime() - params.who_day_starts_hour * 3_600_000);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' })
    .formatToParts(shifted);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((one) => one.type === type)!.value;
  if (part('weekday') === 'Sat' || part('weekday') === 'Sun') return 'weekend';
  const evening = Number(part('hour')) >= params.who_evening_starts_hour - params.who_day_starts_hour;
  return evening ? 'weekday_evening' : 'weekday_day';
}

/**
 * The audience to highlight (SPEC §5.4): the most common one of the labelled titles played at that time of the week.
 * `when` is null when there is no such time or too few labels, and then it is everyone. It is never stored.
 */
export function likeliestAudience(
  at: Date | null,
  labelled: readonly { at: Date | null; viewerIds: number[] }[],
  viewerIds: number[],
  timeZone: string,
): { viewerIds: number[]; when: TimeOfWeek | null } {
  const everyone = { viewerIds, when: null };
  if (!at) return everyone;
  const when = timeOfWeek(at, timeZone);
  const alike = labelled.filter(
    (one) => one.at && timeOfWeek(one.at, timeZone) === when && one.viewerIds.some((id) => viewerIds.includes(id)),
  );
  if (alike.length < params.who_min_labels) return everyone;
  return { viewerIds: commonestAudience(alike.map((one) => one.viewerIds), viewerIds)!, when };
}

type Snapshot = Omit<typeof librarySnapshots.$inferSelect, 'householdId'>;

/** Whether the title was played between two snapshots, or before its first. A mark by hand adds no play. */
const wasPlayedSince = (previous: Snapshot | undefined, now: Snapshot) =>
  previous
    ? now.timeWatched !== previous.timeWatched ||
      now.overallTimeWatched !== previous.overallTimeWatched ||
      now.flaggedWatched !== previous.flaggedWatched ||
      (now.timeOffset > 0 && now.timeOffset !== previous.timeOffset)
    : hasPlayed(now) && !isMarked(now);

/**
 * When the mark by hand that the household is asked about was first seen (SPEC §5.4), and undefined where there is
 * none. It is a moment the household could be told, not one of a watch.
 */
export function markedSince(item: Parameters<typeof isMarked>[0], snapshots: readonly Snapshot[]): Date | undefined {
  if (!isMarked(item, snapshots)) return undefined;
  const states = snapshots.toSorted((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime() || a.id - b.id);
  return states[states.findLastIndex((state) => !isMarked(state, snapshots)) + 1]?.capturedAt;
}

/**
 * Whether the title had only been looked at by then (SPEC §5.4): a skip or a clearing from that time does not end the
 * question.
 */
export function wasLookAt(snapshots: readonly Snapshot[], at: Date): boolean {
  const [state] = snapshots
    .filter((snapshot) => snapshot.capturedAt <= at)
    .sort((a, b) => b.capturedAt.getTime() - a.capturedAt.getTime() || b.id - a.id);
  return !!state && isLook(state);
}

/**
 * When a title played since `since` was first seen to be started, and to be done with (SPEC §5.4): both are moments the
 * household could be told, not moments of a play. `doneAt` is undefined while it is still being watched. Undefined when
 * nothing was played since then.
 */
export function watchedSince(
  snapshots: readonly Snapshot[],
  episodes: Parameters<typeof doneWatching>[1],
  since: Date,
  today: Date,
): { startedAt: Date; doneAt: Date | undefined } | undefined {
  const states = snapshots.toSorted((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime() || a.id - b.id);
  const first = states.findIndex(
    (state, i) => state.lastWatched && state.lastWatched >= since && !isLook(state) && wasPlayedSince(states[i - 1], state),
  );
  if (first === -1) return undefined;
  const startedAt = states[first]!.capturedAt;
  if (!doneWatching(states.at(-1)!, episodes, today)) return { startedAt, doneAt: undefined };
  // The first time it was, so that a later play or a new snapshot makes it no newer
  for (const [i, state] of states.entries()) {
    const done = i >= first && doneWatching(state, episodes, states[i + 1]?.capturedAt ?? today);
    if (done) return { startedAt, doneAt: done > state.capturedAt ? done : state.capturedAt };
  }
  return { startedAt, doneAt: undefined };
}

type Watched = Parameters<typeof wasWatched>[0];

/**
 * Whether the title was watched after `at`, more than a look (SPEC §5.4): what was played since the last state stored
 * by then, or a new finish or mark. It ends the answer that nobody watched it.
 */
export function watchedAfter(item: Watched, snapshots: readonly Snapshot[], at: Date): boolean {
  if (!item.lastWatched || item.lastWatched <= at || !wasWatched(item)) return false;
  const [before] = snapshots
    .filter((snapshot) => snapshot.capturedAt <= at)
    .sort((a, b) => b.capturedAt.getTime() - a.capturedAt.getTime() || b.id - a.id);
  if (!before) return true;
  const played = Math.max(item.overallTimeWatched - before.overallTimeWatched, item.timeWatched - before.timeWatched);
  const end = item.duration * params.film_watched_ratio;
  return (
    item.timesWatched > before.timesWatched ||
    item.flaggedWatched > before.flaggedWatched ||
    (hasWatchedBit(item.watched ?? '') && !hasWatchedBit(before.watched ?? '')) ||
    (end > 0 && item.timeOffset >= end && before.timeOffset < end) ||
    (played > 0 && played >= item.duration * params.film_sampled_ratio)
  );
}
