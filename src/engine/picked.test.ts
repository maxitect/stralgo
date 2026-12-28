import { describe, expect, it } from 'vitest';
import { watchedSincePicked } from './picked.js';

const start = Date.UTC(2026, 0, 1);
const day = (days: number) => new Date(start + days * 86_400_000);
type Snapshot = Parameters<typeof watchedSincePicked>[0][number];

/** A film as a sync finds it on a day, played the evening before. */
const film = (on: number, changes: Partial<Snapshot> = {}): Snapshot => ({
  id: on + 100,
  titleId: 'tt9900500',
  name: 'First Film',
  stremioType: 'movie',
  removed: false,
  temp: false,
  ctime: day(-100),
  mtime: day(on - 0.5),
  lastWatched: day(on - 0.5),
  timeWatched: 950,
  timeOffset: 950,
  duration: 1000,
  overallTimeWatched: 950,
  timesWatched: 1,
  flaggedWatched: 1,
  videoId: null,
  watched: null,
  capturedAt: day(on),
  ...changes,
});
const played = (time: number) => ({ timeWatched: time, timeOffset: time, overallTimeWatched: time, timesWatched: 0, flaggedWatched: 0 });
const watched = (...snapshots: Snapshot[]) => watchedSincePicked(snapshots, [], day(0), day(30));

describe('a title of the household’s row', () => {
  it('leaves it once the film is finished', () => {
    expect(watched(film(2))).toBe(true);
  });

  it('stays where it was only looked at', () => {
    expect(watched(film(2, played(50)))).toBe(false);
  });

  it('stays where it was watched before it was put there, and leaves once it is watched again', () => {
    const before = film(-5);
    expect(watched(before)).toBe(false);
    expect(watched(before, film(3, { timesWatched: 2, timeWatched: 960, overallTimeWatched: 1900 }))).toBe(true);
  });

  it('leaves where it was marked as watched by hand', () => {
    const marked = { ...played(0), timesWatched: 1 };
    expect(watched(film(2, marked))).toBe(true);
    expect(watched(film(-2, marked))).toBe(false);
  });

  it('stays where the library does not hold it', () => {
    expect(watched()).toBe(false);
  });
});
