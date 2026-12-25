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
 *
 * `shownOn` is a day of the configured timezone, and the day of the play is taken from the UTC date of
 * `lastWatched`: a caller passes the play as its calendar day in that timezone, at UTC midnight.
 */
export function shownDays(shown: readonly Impression[], libraryItem?: LibraryItem): string[] {
  const opened = libraryItem && hasPlayed(libraryItem) ? dayOf(libraryItem.lastWatched ?? libraryItem.mtime) : undefined;
  return [...new Set(shown.map(({ shownOn }) => shownOn))].filter((day) => day !== opened).sort();
}

/**
 * The state of a title on the date, replayed from its shown days: `d`, and while it is cooling the first day it is
 * eligible again. Only the days before the date count, so that a day's rows do not depend on its own impressions.
 *
 * `date` is the configured timezone's calendar day at UTC midnight, to match the days of the impressions.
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
export const hash = (text: string) =>
  [...text].reduce((value, char) => Math.imul(value ^ char.charCodeAt(0), 16_777_619), 2_166_136_261) >>> 0;

/** `row` with `draw` put at the position, the title leaving any place it held. */
type Place = <T extends { titleId: string }>(row: readonly T[], draw: T, position: number, keep: Set<string>) => T[];

const insert: Place = (row, draw, position) => {
  const placed = row.filter((item) => item.titleId !== draw.titleId);
  placed.splice(position, 0, draw);
  return placed;
};

/**
 * `row` with `explore_slots` titles ranked `explore_rank_min` to `explore_rank_max` in `ranking`, the best first,
 * put into its top. The date and the row id alone seed the choice: first of the positions, then of a title for
 * each. `place` puts a draw at its position, and `keep` holds the draws already there.
 */
export function explore<T extends { titleId: string }>(
  row: readonly T[],
  ranking: readonly T[],
  date: Date,
  rowId: string,
  place: Place = insert,
): T[] {
  const random = seeded(hash(`${dayOf(date)}:${rowId}`));
  const at = (length: number) => Math.floor(random() * length);
  const top = new Set(row.slice(0, params.explore_top_n).map((item) => item.titleId));
  // SPEC §6.6
  const band = ranking
    .slice(params.explore_rank_min - 1, params.explore_rank_max)
    .filter((item) => !top.has(item.titleId));
  const slots = Math.min(params.explore_slots, band.length);
  const open = Array.from({ length: Math.min(params.explore_top_n, row.length + slots) }, (_, index) => index);
  // In ascending order, so that a later draw does not move an earlier one
  const positions = Array.from({ length: slots }, () => open.splice(at(open.length), 1)[0]!).sort((a, b) => a - b);
  const drawn = new Set<string>();
  return positions.reduce(
    (result, position) => {
      const [draw] = band.splice(at(band.length), 1);
      const placed = place(result, draw!, position, drawn).slice(0, params.row_size);
      drawn.add(draw!.titleId);
      return placed;
    },
    row.slice(0, params.row_size),
  );
}
