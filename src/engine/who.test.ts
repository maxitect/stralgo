import { describe, expect, it } from 'vitest';
import { likeliestAudience, playedAt, timeOfWeek } from './who.js';

const zone = 'Europe/London';
// 2026-06-01 is a Monday, in summer time
const at = (day: number, hour: number) => new Date(Date.UTC(2026, 5, day, hour - 1));
const [alex, sam] = [1, 2];
const both = [alex, sam];
const labels = (count: number, when: Date | null, viewerIds: number[]) => Array.from({ length: count }, () => ({ at: when, viewerIds }));

describe('the time of the week', () => {
  it('splits weekdays into daytime and evening, by the household’s clock', () => {
    expect(timeOfWeek(at(1, 10), zone)).toBe('weekday_day');
    expect(timeOfWeek(at(1, 18), zone)).toBe('weekday_evening');
    expect(timeOfWeek(at(1, 17), 'Asia/Tokyo')).toBe('weekday_evening');
    expect(timeOfWeek(at(6, 10), zone)).toBe('weekend');
  });

  it('counts a night with the day before it', () => {
    expect(timeOfWeek(at(2, 1), zone)).toBe('weekday_evening');
    // Saturday at 1 is still Friday evening, and Monday at 1 still Sunday
    expect(timeOfWeek(at(6, 1), zone)).toBe('weekday_evening');
    expect(timeOfWeek(at(8, 1), zone)).toBe('weekend');
  });
});

describe('the highlight', () => {
  const household = [...labels(6, at(1, 10), [alex]), ...labels(5, at(1, 20), both), ...labels(2, at(1, 20), [sam]), ...labels(5, at(6, 20), [sam])];

  it('follows the labels of that time of the week', () => {
    expect(likeliestAudience(at(3, 11), household, both, zone)).toEqual({ viewerIds: [alex], when: 'weekday_day' });
    expect(likeliestAudience(at(3, 21), household, both, zone)).toEqual({ viewerIds: both, when: 'weekday_evening' });
    expect(likeliestAudience(at(7, 11), household, both, zone)).toEqual({ viewerIds: [sam], when: 'weekend' });
  });

  it('is everyone with too few labels, or with no time to go by', () => {
    const few = { viewerIds: both, when: null };
    expect(likeliestAudience(at(3, 11), labels(4, at(1, 10), [alex]), both, zone)).toEqual(few);
    expect(likeliestAudience(null, household, both, zone)).toEqual(few);
    expect(likeliestAudience(at(3, 11), labels(9, null, [alex]), both, zone)).toEqual(few);
  });

  it('leaves out an audience of nobody who is still a viewer', () => {
    expect(likeliestAudience(at(3, 11), labels(9, at(1, 10), [99]), both, zone)).toEqual({ viewerIds: both, when: null });
  });
});

describe('when a title was played', () => {
  const item = {
    lastWatched: at(1, 10),
    mtime: at(2, 10),
    stremioType: 'movie',
    timesWatched: 0,
    flaggedWatched: 0,
    timeWatched: 0,
    overallTimeWatched: 0,
    timeOffset: 0,
    watched: null,
  };

  it('has no time for one only marked as watched', () => {
    expect(playedAt(item)).toBeNull();
    expect(playedAt({ ...item, overallTimeWatched: 1 })).toEqual(at(1, 10));
    expect(playedAt({ ...item, lastWatched: null, timeOffset: 1 })).toEqual(at(2, 10));
    // Played part way, then marked: the time left is the mark's
    expect(playedAt({ ...item, timesWatched: 1, timeWatched: 1 })).toBeNull();
  });
});
