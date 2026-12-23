import type { libraryItems } from '../db/schema/index.js';

type LibraryRow = typeof libraryItems.$inferInsert;

const tracked = [
  'name',
  'stremioType',
  'removed',
  'temp',
  'ctime',
  'lastWatched',
  'timeWatched',
  'timeOffset',
  'duration',
  'overallTimeWatched',
  'timesWatched',
  'flaggedWatched',
  'videoId',
  'watched',
] as const satisfies readonly Exclude<keyof LibraryRow, 'titleId' | 'mtime'>[];

const comparable = (value: LibraryRow[keyof LibraryRow]) => (value instanceof Date ? value.getTime() : (value ?? null));

/** Whether a snapshot is due: the item is new, or a tracked field differs. `mtime` alone does not count. */
export function diffLibraryItem(previous: LibraryRow | undefined, next: LibraryRow): boolean {
  return !previous || tracked.some((field) => comparable(previous[field]) !== comparable(next[field]));
}
