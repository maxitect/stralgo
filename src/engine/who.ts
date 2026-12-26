import type { libraryItems } from '../db/schema/index.js';
import { commonestAudience } from './attribution.js';
import { isMarked } from './engagement.js';
import { params } from './params.js';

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
