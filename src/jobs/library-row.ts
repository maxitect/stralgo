import type { z } from 'zod';
import type { libraryItems } from '../db/schema/index.js';
import type { libraryItemSchema } from '../sources/stremio.js';

/** Other ids (`yt_id:…`, `local:…`) join to nothing in TMDB or IMDb (SPEC §1.3). */
export const isImdbId = (id: string): boolean => /^tt\d+$/.test(id);

const date = (value: string | null) => (value === null ? null : new Date(value));

export function toLibraryRow({
  _id,
  name,
  type,
  removed,
  temp,
  _ctime,
  _mtime,
  state,
}: z.infer<typeof libraryItemSchema>): typeof libraryItems.$inferInsert {
  return {
    titleId: _id,
    name,
    stremioType: type,
    removed,
    temp,
    ctime: date(_ctime),
    mtime: new Date(_mtime),
    lastWatched: date(state.lastWatched),
    timeWatched: state.timeWatched,
    timeOffset: state.timeOffset,
    duration: state.duration,
    overallTimeWatched: state.overallTimeWatched,
    timesWatched: state.timesWatched,
    flaggedWatched: state.flaggedWatched,
    videoId: state.video_id,
    watched: state.watched,
  };
}
