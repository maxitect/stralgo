import type { stremioMarks } from '../db/schema/index.js';
import type { LibraryRow } from './library-row.js';

type Mark = typeof stremioMarks.$inferSelect;

/** Whether a time of the item is the one a mark wrote. To the second, in case a client writes it back less finely. */
export const isMarkTime = (at: Date | null | undefined, mark: Pick<Mark, 'markedAt'>) =>
  !!at && Math.abs(at.getTime() - mark.markedAt.getTime()) < 1000;

/** Anything a play or a position leaves. A mark adds only to the count. */
export const hasProgress = (row: LibraryRow) =>
  [row.timeWatched, row.timeOffset, row.overallTimeWatched, row.flaggedWatched].some((count) => (count ?? 0) > 0);

/**
 * The item as the household left it (SPEC §4.4, "Marks of our own"): what a mark of stralgo's added is taken out.
 * `onlyOurs` says that nothing else is in it, so that there would be no item without the mark. `marks` are the title's.
 */
export function withoutOwnMarks(row: LibraryRow, marks: readonly Mark[]): { row: LibraryRow; onlyOurs: boolean } {
  // Another account's item of the title was never written to
  const ofItem = marks.filter((mark) => mark.itemCtime.getTime() === row.ctime?.getTime());
  if (!ofItem.length) return { row, onlyOurs: false };

  const untouched = ofItem.find((mark) => isMarkTime(row.lastWatched, mark));
  const played = hasProgress(row);
  // A play after the mark takes its time. It counts only as it flags the title, so a count beyond that one is ours
  const playedSince =
    played && ofItem.some((mark) => !mark.takenBackAt) && (row.timesWatched >= 2 || row.flaggedWatched === 0);
  const ours = row.timesWatched > 0 && (!!untouched || playedSince);

  const own = {
    ...row,
    timesWatched: ours ? row.timesWatched - 1 : row.timesWatched,
    lastWatched: untouched ? untouched.previousWatched : row.lastWatched,
  };
  const onlyOurs = ofItem.some((mark) => mark.created) && own.removed && own.temp && !played && own.timesWatched === 0;
  return { row: own, onlyOurs };
}
