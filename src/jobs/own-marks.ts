import type { stremioMarks, stremioRewrites } from '../db/schema/index.js';
import type { LibraryRow } from './library-row.js';

type Mark = typeof stremioMarks.$inferSelect;
type Rewrite = typeof stremioRewrites.$inferSelect;

/** To the second, in case a time is kept or written back less finely than it was sent. */
const sameTime = (at: Date | null | undefined, written: Date) => !!at && Math.abs(at.getTime() - written.getTime()) < 1000;

/** Whether a time of the item is the one a mark wrote. */
export const isMarkTime = (at: Date | null | undefined, mark: Pick<Mark, 'markedAt'>) => sameTime(at, mark.markedAt);

/** Whether the mark was written to this item. Another account's item of the title was added at another moment. */
export const isMarkedItem = (row: LibraryRow, mark: Pick<Mark, 'itemCtime'>) => sameTime(row.ctime, mark.itemCtime);

/** Anything a play or a position leaves. A mark adds only to the count. */
export const hasProgress = (row: LibraryRow) =>
  [row.timeWatched, row.timeOffset, row.overallTimeWatched, row.flaggedWatched].some((count) => (count ?? 0) > 0);

/**
 * The item with every rewrite of stralgo's taken out, the newest first (SPEC §4.4). What a play or a mark in Stremio has
 * written over since stays theirs, and a count that was taken away is put back.
 */
export function withoutRewrites(row: LibraryRow, rewrites: readonly Rewrite[]): LibraryRow {
  let added = false;
  return rewrites
    .filter((rewrite) => isMarkedItem(row, rewrite))
    .toSorted((a, b) => b.id - a.id)
    .reduce((item, rewrite) => {
      const untouched = rewrite.lastWatched ? sameTime(item.lastWatched, rewrite.lastWatched) : !item.lastWatched;
      let { timesWatched, timeOffset } = item;
      if (rewrite.timesWatched > rewrite.ownTimesWatched) {
        const ours =
          timesWatched >= 2 ||
          (timesWatched === 1 && (item.flaggedWatched === 0 || (untouched && rewrite.timesWatched === 1)));
        if (!added && ours) {
          timesWatched -= 1;
          added = true;
        }
      } else if (rewrite.timesWatched < rewrite.ownTimesWatched) {
        timesWatched = Math.max(timesWatched, rewrite.ownTimesWatched);
      }
      if (untouched && timeOffset === rewrite.timeOffset) timeOffset = rewrite.ownTimeOffset;
      return { ...item, timesWatched, timeOffset };
    }, row);
}

/**
 * The item as the household left it (SPEC §4.4, "Marks of our own"): what a mark of stralgo's added is taken out.
 * `onlyOurs` says that nothing else is in it, so that there would be no item without the mark. `marks` and `rewrites` are
 * the title's.
 */
export function withoutOwnMarks(
  written: LibraryRow,
  marks: readonly Mark[],
  rewrites: readonly Rewrite[] = [],
): { row: LibraryRow; onlyOurs: boolean } {
  const row = withoutRewrites(written, rewrites);
  const ofItem = marks.filter((mark) => isMarkedItem(row, mark));
  if (!ofItem.length) return { row, onlyOurs: false };

  const untouched = ofItem.find((mark) => isMarkTime(row.lastWatched, mark));
  const played = hasProgress(row);
  // A play or a mark after ours takes its time. A play counts only as it flags the title, so a count without the flag is
  // ours, also once taken back: a device may still have held it
  const under =
    (played && row.flaggedWatched === 0) || (row.timesWatched >= 2 && ofItem.some((mark) => !mark.takenBackAt));
  const ours = row.timesWatched > 0 && (!!untouched || under);

  const own = {
    ...row,
    timesWatched: ours ? row.timesWatched - 1 : row.timesWatched,
    lastWatched: untouched ? untouched.previousWatched : row.lastWatched,
  };
  const onlyOurs = ofItem.some((mark) => mark.created) && own.removed && own.temp && !played && own.timesWatched === 0;
  return { row: own, onlyOurs };
}
