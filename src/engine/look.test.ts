import { describe, expect, it } from 'vitest';
import { engagement, isLook, wasWatched } from './engagement.js';
import { wasLookAt } from './who.js';

type Item = Parameters<typeof engagement>[0];

const MINUTE = 60_000;
const today = new Date('2026-07-01T00:00:00Z');
const ago = (days: number) => new Date(today.getTime() - days * 86_400_000);
// Of two hours
const item = (over: Partial<Item> = {}): Item => ({
  titleId: 'tt9900001',
  stremioType: 'movie',
  removed: true,
  ctime: ago(40),
  mtime: ago(30),
  lastWatched: ago(30),
  timeWatched: MINUTE,
  timeOffset: MINUTE,
  overallTimeWatched: MINUTE,
  duration: 120 * MINUTE,
  timesWatched: 0,
  flaggedWatched: 0,
  videoId: null,
  watched: null,
  ...over,
});
const series = (over: Partial<Item> = {}) => item({ stremioType: 'series', videoId: 'tt9900001:1:1', ...over });
const played = (share: number, position = share) => {
  const time = share * 120 * MINUTE;
  return item({ timeWatched: time, overallTimeWatched: time, timeOffset: position * 120 * MINUTE });
};

describe('isLook (SPEC §5.1)', () => {
  it('is a film or a series played for under a tenth and never finished', () => {
    expect([item(), series(), played(0.09)].map(isLook)).toEqual([true, true, true]);
    expect([played(0.1), played(0.5)].map(isLook)).toEqual([false, false]);
  });

  it('goes by the time played, not by the position a jump moves', () => {
    expect(isLook(played(0.01, 0.6))).toBe(true);
    // Watched for long and started over
    expect(isLook(played(0.6, 0.01))).toBe(false);
    expect(isLook(item({ timeWatched: 0, overallTimeWatched: 60 * MINUTE }))).toBe(false);
    expect(isLook(item({ timeWatched: 60 * MINUTE, overallTimeWatched: 0 }))).toBe(false);
  });

  it('is no finished, rewatched or marked title', () => {
    expect(isLook(played(0.01, 0.9))).toBe(false);
    expect(isLook(item({ timesWatched: 1 }))).toBe(false);
    expect(isLook(item({ flaggedWatched: 1 }))).toBe(false);
    // One bit set, on any anchor
    expect(isLook(series({ watched: 'tt9900001:1:1:1:eJxjBAAAAgAC' }))).toBe(false);
    // No bit set
    expect(isLook(series({ watched: 'undefined:1:eJxjAAAAAQAB' }))).toBe(true);
  });

  it('is nothing that was not played, and nothing of unknown length', () => {
    expect(isLook(item({ timeWatched: 0, timeOffset: 0, overallTimeWatched: 0 }))).toBe(false);
    expect(isLook(item({ duration: 0 }))).toBe(false);
    expect(wasWatched(item())).toBe(false);
    expect(wasWatched(item({ duration: 0 }))).toBe(true);
  });

  it.each([0, 30])('says nothing of a taste %i days on', (days) => {
    const after = { lastWatched: ago(days), mtime: ago(days) };
    expect(engagement(item(after), [], [], today)).toEqual({ value: 0, kind: 'looked' });
    expect(engagement(series(after), [], [], today)).toEqual({ value: 0, kind: 'looked' });
    // Unmarked again, with a bitfield whose anchor the episodes lack
    const lacking = series({ ...after, watched: 'tt9900001:9:9:1:eJxjAAAAAQAB' });
    const episodes = [{ titleId: 'tt9900001', seasonNumber: 1, episodeNumber: 1, airDate: '2020-01-01' }];
    expect(engagement(lacking, [], episodes, today).kind).toBe('looked');
    // Added by hand, it stays what it was before the look
    expect(engagement(item({ ...after, removed: false }), [], [], today).kind).toBe('watchlist');
  });

  it('leaves a film stopped under a tenth after longer as it was', () => {
    expect(engagement(played(0.2, 0.05), [], [], today).kind).toBe('sampled');
  });
});

describe('wasLookAt (SPEC §5.4)', () => {
  const snapshot = (id: number, days: number, state: Item) => ({
    ...state,
    id,
    capturedAt: ago(days),
    name: 'First Film',
    temp: true,
  });
  const history = [snapshot(1, 20, item()), snapshot(2, 10, played(1, 0))];

  it('goes by the state of the title at that time', () => {
    expect(wasLookAt(history, ago(15))).toBe(true);
    expect(wasLookAt(history, ago(5))).toBe(false);
    expect(wasLookAt(history, ago(25))).toBe(false);
    expect(wasLookAt([], ago(5))).toBe(false);
  });
});
