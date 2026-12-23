import type { impressions, libraryItems } from '../db/schema/index.js';
import { seeded } from './clusters.js';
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
export function shownDays(shown: readonly Impression[], libraryItem?: LibraryItem): string[] {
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

// FNV-1a, to seed the generator from a text
const hash = (text: string) =>
  [...text].reduce((value, char) => Math.imul(value ^ char.charCodeAt(0), 16_777_619), 2_166_136_261) >>> 0;

/**
 * `row` with `explore_slots` positions of its top filled from the titles ranked `explore_rank_min` to
 * `explore_rank_max` in `ranking`, the best first. The date and the row id alone seed the choice. A draw that
 * `fits` refuses is replaced by the next, and the titles below a slot move down.
 */
export function explore<T extends { titleId: string }>(
  row: readonly T[],
  ranking: readonly T[],
  date: Date,
  rowId: string,
  fits: (row: readonly T[], draw: T) => boolean = () => true,
): T[] {
  const random = seeded(hash(`${dayOf(date)}:${rowId}`));
  const at = (length: number) => Math.floor(random() * length);
  const top = new Set(row.slice(0, params.explore_top_n).map((item) => item.titleId));
  // SPEC §6.6
  const band = ranking
    .slice(params.explore_rank_min - 1, params.explore_rank_max)
    .filter((item) => !top.has(item.titleId));
  let kept = [...row];
  const drawn: T[] = [];
  while (drawn.length < params.explore_slots && band.length) {
    const [draw] = band.splice(at(band.length), 1);
    const without = kept.filter((item) => item.titleId !== draw!.titleId);
    if (!fits([...without, ...drawn], draw!)) continue;
    kept = without;
    drawn.push(draw!);
  }
  const open = Array.from({ length: Math.min(params.explore_top_n, kept.length + drawn.length) }, (_, index) => index);
  const positions = drawn.map(() => open.splice(at(open.length), 1)[0]!).sort((a, b) => a - b);
  positions.forEach((position, index) => kept.splice(position, 0, drawn[index]!));
  return kept.slice(0, params.row_size);
}
