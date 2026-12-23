import type { impressions, libraryItems } from '../db/schema/index.js';
import { hasPlayed } from './engagement.js';
import { params } from './params.js';

type Impression = Pick<typeof impressions.$inferSelect, 'shownOn'>;
type LibraryItem = Parameters<typeof hasPlayed>[0] & Pick<typeof libraryItems.$inferSelect, 'lastWatched' | 'mtime'>;

const DAY_MS = 86_400_000;
const dayOf = (instant: Date) => instant.toISOString().slice(0, 10);
const addDays = (day: string, days: number) => dayOf(new Date(Date.parse(day) + days * DAY_MS));

/**
 * The distinct days, in order, on which one title was shown and not opened, over every row (SPEC §6.6). Only the
 * latest play of a title is known, so it is that day that does not count.
 */
export function shownDays(shown: readonly Impression[], libraryItem: LibraryItem | undefined): string[] {
  const opened = libraryItem && hasPlayed(libraryItem) ? dayOf(libraryItem.lastWatched ?? libraryItem.mtime) : undefined;
  return [...new Set(shown.map(({ shownOn }) => shownOn))].filter((day) => day !== opened).sort();
}

/**
 * The state of a title on the date, replayed from its shown days: `d`, and while it is cooling the first day it is
 * eligible again. Only the days before the date count, so that a day's rows do not depend on its own impressions.
 */
export function rotationState(impressionDays: readonly string[], date: Date): { d: number; coolingUntil?: string } {
  const today = dayOf(date);
  let d = 0;
  let coolingUntil: string | undefined;
  // SPEC §6.6
  const recover = (day: string) => {
    if (coolingUntil === undefined || day < coolingUntil) return;
    d = Math.floor(d / 2);
    coolingUntil = undefined;
  };
  for (const day of impressionDays.toSorted()) {
    if (day >= today) break;
    recover(day);
    // A row of an earlier run can still serve a title that is cooling
    if (coolingUntil !== undefined) continue;
    d += 1;
    if (d >= params.cooldown_after_days) coolingUntil = addDays(day, params.cooldown_days + 1);
  }
  recover(today);
  return { d, coolingUntil };
}

/** What a title's score loses for having been shown on `d` days without being opened. */
export function decay(d: number): number {
  // SPEC §6.6
  return params.decay_max * (1 - params.decay_rate ** d);
}
