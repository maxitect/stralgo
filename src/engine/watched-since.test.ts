import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import { markedSince, watchedSince } from './who.js';

type Snapshot = Parameters<typeof watchedSince>[0][number];
type Episode = Parameters<typeof watchedSince>[1][number];

const start = Date.UTC(2026, 0, 1);
const day = (days: number) => new Date(start + days * 86_400_000);
const since = day(0);

let id = 0;
/** A film as a sync finds it on a day, last played the evening before. */
const film = (on: number, changes: Partial<Snapshot> = {}): Snapshot => ({
  id: ++id,
  titleId: 'tt9900500',
  name: 'First Film',
  stremioType: 'movie',
  removed: false,
  temp: false,
  ctime: day(-100),
  mtime: day(on - 0.5),
  lastWatched: day(on - 0.5),
  timeWatched: 900,
  timeOffset: 900,
  duration: 1000,
  overallTimeWatched: 900,
  timesWatched: 0,
  flaggedWatched: 0,
  videoId: null,
  watched: null,
  capturedAt: day(on),
  ...changes,
});
const half = { timeWatched: 500, timeOffset: 500, overallTimeWatched: 500 };
const unplayed = { timeWatched: 0, timeOffset: 0, overallTimeWatched: 0 };

/** Seasons of so many episodes, a week apart from a day on. */
const seasons = (...list: { episodes: number; from: number }[]): Episode[] =>
  list.flatMap(({ episodes, from }, season) =>
    Array.from({ length: episodes }, (_, i) => ({
      titleId: 'tt9900500',
      seasonNumber: season + 1,
      episodeNumber: i + 1,
      airDate: day(from + 7 * i).toISOString().slice(0, 10),
    })),
  );
/** The series on a day, its first `count` episodes watched, the last of them the evening before. */
const series = (on: number, episodes: Episode[], count: number, changes: Partial<Snapshot> = {}) => {
  const bytes = Buffer.alloc(Math.ceil(episodes.length / 8));
  for (let bit = 0; bit < count; bit++) bytes[bit >> 3]! |= 1 << (bit & 7);
  const last = episodes[count - 1]!;
  const videoId = `tt9900500:${last.seasonNumber}:${last.episodeNumber}`;
  return film(on, {
    stremioType: 'series',
    timeWatched: count * 10,
    overallTimeWatched: count * 10,
    timeOffset: 0,
    videoId,
    watched: `${videoId}:${count}:${deflateSync(bytes).toString('base64')}`,
    ...changes,
  });
};

describe('a film watched since', () => {
  it('is done with when it is first seen finished', () => {
    expect(watchedSince([film(3)], [], since, day(3))).toEqual({ startedAt: day(3), doneAt: day(3) });
    // A later snapshot, or the credits another day, makes it no newer
    expect(watchedSince([film(4, { removed: true }), film(3)], [], since, day(9))?.doneAt).toEqual(day(3));
    expect(watchedSince([film(3), film(5, { timeWatched: 999 })], [], since, day(9))?.doneAt).toEqual(day(3));
  });

  it('waits while it is half watched, until it is finished or left', () => {
    expect(watchedSince([film(3, half)], [], since, day(4))).toEqual({ startedAt: day(3), doneAt: undefined });
    expect(watchedSince([film(3, half), film(5)], [], since, day(5))?.doneAt).toEqual(day(5));
    expect(watchedSince([film(3, half)], [], since, day(30))?.doneAt).toEqual(day(2.5 + params.film_stale_days));
  });

  it('leaves out what was watched before, never played, or marked by hand', () => {
    const mark = { ...unplayed, timesWatched: 1 };
    for (const states of [[film(-3)], [film(3, unplayed)], [film(3, mark)], [film(-3), film(3, { ...mark, timeWatched: 900, overallTimeWatched: 900 })]]) {
      expect(watchedSince(states, [], since, day(4))).toBeUndefined();
    }
    // Unmarked again, with the date of the mark and the old play
    const before = film(-3, { timesWatched: 1, timeOffset: 0 });
    expect(watchedSince([before, film(3, { timesWatched: 0, timeOffset: 0 })], [], since, day(4))).toBeUndefined();
  });
});

describe('a series watched since', () => {
  const out = seasons({ episodes: 10, from: -400 });

  it('is seen started once, and done with once it is finished', () => {
    const states = [series(1, out, 1), series(2, out, 2), series(3, out, 5)];
    expect(watchedSince(states, out, since, day(3))).toEqual({ startedAt: day(1), doneAt: undefined });
    expect(watchedSince([...states, series(5, out, 10)], out, since, day(6))).toEqual({ startedAt: day(1), doneAt: day(5) });
  });

  it('is done with when it seems dropped, and not once it is taken up again', () => {
    const left = [series(1, out, 2)];
    expect(watchedSince(left, out, since, day(0.5 + params.series_stale_days))?.doneAt).toBeUndefined();
    const dropped = day(0.5 + params.series_stale_days);
    expect(watchedSince(left, out, since, day(40))).toEqual({ startedAt: day(1), doneAt: dropped });
    // A snapshot with no play in it does not make it newer
    expect(watchedSince([...left, series(30, out, 2, { lastWatched: day(0.5), removed: true })], out, since, day(40))?.doneAt).toEqual(dropped);
    const again = [...left, series(41, out, 3)];
    expect(watchedSince(again, out, since, day(42))?.doneAt).toBeUndefined();
    // Finished after all: still the one question of before
    expect(watchedSince([...again, series(50, out, 10)], out, since, day(51))?.doneAt).toEqual(dropped);
  });

  it('is still being watched by someone up to date with a season that is coming out', () => {
    const weekly = seasons({ episodes: 6, from: 1 });
    const upTo = (count: number) => Array.from({ length: count }, (_, i) => series(2 + 7 * i, weekly, i + 1));
    for (const count of [1, 3, 5]) expect(watchedSince(upTo(count), weekly, since, day(2 + 7 * (count - 1)))?.doneAt).toBeUndefined();
    expect(watchedSince(upTo(6), weekly, since, day(37))?.doneAt).toEqual(day(37));
    expect(watchedSince(upTo(2), weekly, since, day(60))?.doneAt).toEqual(day(1 + 7 * 2 + params.series_stale_days));
  });

  it('is not left by a break in the season, nor on the day the next episode is out', () => {
    const broken = seasons({ episodes: 6, from: 1 }).map((one) =>
      one.episodeNumber > 3 ? { ...one, airDate: day(100 + 7 * one.episodeNumber).toISOString().slice(0, 10) } : one,
    );
    const states = [series(16, broken, 3)];
    for (const on of [60, 128, 129]) expect(watchedSince(states, broken, since, day(on))?.doneAt).toBeUndefined();
    expect(watchedSince(states, broken, since, day(200))?.doneAt).toEqual(day(128 + params.series_stale_days));
  });

  it('is being watched again when a new season follows one finished long ago', () => {
    const two = seasons({ episodes: 4, from: -900 }, { episodes: 8, from: -200 });
    const states = [series(-600, two, 4), series(2, two, 5)];
    expect(watchedSince(states, two, since, day(3))).toEqual({ startedAt: day(2), doneAt: undefined });
  });
});

describe('a mark by hand', () => {
  const unmarked = (on: number) => film(on, { ...unplayed });
  const marked = (on: number, timesWatched = 1) => film(on, { ...unplayed, timesWatched });
  const since = (...states: Snapshot[]) => markedSince(states.at(-1)!, states);

  it('is dated by the snapshot that first shows it, and not by a later one', () => {
    expect(since(unmarked(1), marked(3), marked(9, 2))).toEqual(day(3));
    // Snapshots come in no order
    expect(markedSince(marked(3), [marked(9), unmarked(1), marked(3)])).toEqual(day(3));
  });

  it('is gone once unmarked, and a new one has its own date', () => {
    expect(since(marked(1), unmarked(2))).toBeUndefined();
    expect(since(marked(1), unmarked(2), marked(5))).toEqual(day(5));
  });

  it('is not a play', () => {
    expect(since(film(1, { timesWatched: 1, flaggedWatched: 1 }))).toBeUndefined();
    // Marked, then really played
    expect(since(marked(1), film(4, { timesWatched: 2, flaggedWatched: 1 }))).toBeUndefined();
  });

  it('is dated by itself on a film played in part before, and by the first snapshot where none is older', () => {
    expect(since(film(1, { timesWatched: 0, flaggedWatched: 0 }), film(3, { timeOffset: 0, timesWatched: 1, flaggedWatched: 0 }))).toEqual(day(3));
    expect(since(marked(1), marked(4, 2))).toEqual(day(1));
  });
});
