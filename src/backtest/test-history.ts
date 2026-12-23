import type { ProfileInputs } from '../engine/profile.js';

/** Synthetic profile inputs for the backtest tests. A day is a day of January 2026. */
export const day = (number: number) => new Date(Date.UTC(2026, 0, number, 12));

type Title = ProfileInputs['titles'][number];
type Item = NonNullable<Title['item']>;

export const viewers = [
  { id: 1, slug: 'alex', name: 'Alex' },
  { id: 2, slug: 'sam', name: 'Sam' },
];

export const film = (titleId: string, watchedOn: number, state: Partial<Item> = {}): Item => ({
  titleId,
  stremioType: 'movie',
  removed: false,
  ctime: day(1),
  mtime: day(watchedOn),
  lastWatched: day(watchedOn),
  timeWatched: 100,
  timeOffset: 0,
  duration: 100,
  overallTimeWatched: 100,
  timesWatched: 1,
  flaggedWatched: 1,
  videoId: titleId,
  watched: null,
  ...state,
});

export const audience = (...viewerIds: number[]) => ({ viewerIds, source: 'manual' as const });
export const mark = (viewerId: number) => ({ viewerId, createdAt: day(30) });

type Opinion = NonNullable<Title['opinions']>[number];
export const answer = (viewerId: number, opinion: Opinion['opinion']): Opinion => ({ viewerId, opinion, updatedAt: day(30) });

export const entry = (item: Item, extra: Partial<Title> = {}): Title => ({
  titleId: item.titleId,
  item,
  snapshots: [item],
  episodes: [],
  seen: [],
  ...extra,
});

export const filmId = (number: number) => `f${String(number).padStart(2, '0')}`;

/**
 * `count` finished films `f01`, `f02`, …, one watched on each day from the 1st. With several viewers each has the
 * audience `viewerIds`.
 */
export function inputs(count: number, viewerCount = 2, viewerIds = [1, 2]): ProfileInputs {
  return {
    viewers: viewers.slice(0, viewerCount),
    titles: Array.from({ length: count }, (_, index) =>
      entry(film(filmId(index + 1), index + 1), viewerCount > 1 ? { audience: audience(...viewerIds) } : {}),
    ),
  };
}
