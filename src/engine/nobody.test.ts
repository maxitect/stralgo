import { describe, expect, it } from 'vitest';
import { pickAnchor } from './because.js';
import { type Candidate, type Context, eligible } from './eligibility.js';
import { buildProfile, type ProfileInputs, titleEngagement } from './profile.js';
import { hasSeen, isPlayed, knownToHaveSeen, watchedByOthers } from './seen.js';
import { watchedAfter } from './who.js';

type Title = ProfileInputs['titles'][number];
type Item = NonNullable<Title['item']>;

const MINUTE = 60_000;
const TODAY = new Date('2026-12-28T00:00:00Z');
const PLAYED = new Date('2026-12-20T20:00:00Z');
const ANSWERED = new Date('2026-12-21T09:00:00Z');
const LATER = new Date('2026-12-22T20:00:00Z');
const viewers = [1, 2, 3].map((id) => ({ id, slug: `v${id}`, name: `V${id}` }));

const item = (over: Partial<Item> = {}): Item => ({
  titleId: 'tt9900001',
  stremioType: 'movie',
  removed: true,
  ctime: PLAYED,
  mtime: PLAYED,
  lastWatched: PLAYED,
  timeWatched: 0,
  timeOffset: 0,
  duration: 120 * MINUTE,
  overallTimeWatched: 0,
  timesWatched: 0,
  flaggedWatched: 0,
  videoId: null,
  watched: null,
  ...over,
});
const finished = item({ timeWatched: 118 * MINUTE, overallTimeWatched: 118 * MINUTE, timesWatched: 1, flaggedWatched: 1 });

const nobodys = (over: Partial<Title> = {}): Title => ({
  titleId: 'tt9900001',
  item: finished,
  snapshots: [],
  episodes: [],
  audience: { viewerIds: [], source: 'manual' },
  seen: [],
  opinions: [],
  ...over,
});

const candidate: Candidate = {
  imdbId: 'tt9900001',
  type: 'movie',
  releaseDate: '2020-01-01',
  homeReleaseDate: '2020-06-01',
  rating: { averageRating: 8, voteCount: 100_000 },
};

const context = (title: Title, viewerIds: number[]): Context => ({
  viewerIds,
  library: new Map([[title.titleId, titleEngagement({ ...title, item: title.item! }, TODAY).kind]]),
  dismissals: [],
  seenElsewhere: [],
  opinions: (title.opinions ?? []).map((one) => ({ ...one, titleId: title.titleId })),
  never: new Map(),
  curatorPicks: new Set(),
  cooling: new Set(),
  poolMeans: { movie: 7 },
});

describe('what nobody watched is no watch (SPEC §5.1, §5.4)', () => {
  it.each([true, false])('is in no profile, and may enter each viewer’s rows and the shared ones (removed: %s)', (removed) => {
    const title = nobodys({ item: { ...finished, removed } });
    for (const household of [viewers.slice(0, 2), viewers]) {
      for (const viewer of household) {
        const profile = buildProfile(viewer, { viewers: household, titles: [title] }, TODAY);
        expect([...profile.exemplars, ...profile.antiExemplars]).toEqual([]);
        expect(eligible(candidate, context(title, [viewer.id]), TODAY)).toEqual({ eligible: true, rule: undefined });
      }
      const all = household.map(({ id }) => id);
      expect(eligible(candidate, context(title, all), TODAY).eligible).toBe(true);
    }
  });

  it('counts as seen by nobody, so every answer is on offer, and anchors no row', () => {
    const title = nobodys();
    expect(isPlayed(title)).toBe(false);
    for (const { id } of viewers) {
      expect(hasSeen(title, id)).toBe(false);
      expect(knownToHaveSeen(title, id)).toBe(false);
      expect(watchedByOthers(title, id)).toBeUndefined();
    }
    const day = new Date('2026-12-23T00:00:00Z');
    const rated = nobodys({ opinions: [{ viewerId: 1, opinion: 'liked', updatedAt: PLAYED }] });
    expect(pickAnchor([rated], viewers, day)).toBeUndefined();
    expect(pickAnchor([{ ...rated, audience: { viewerIds: [1], source: 'manual' } }], viewers, day)).toBeDefined();
  });

  it('keeps a rating a viewer gave, and counts it for them alone', () => {
    const title = nobodys({ opinions: [{ viewerId: 1, opinion: 'liked', updatedAt: PLAYED }] });
    const inputs = { viewers, titles: [title] };
    expect(buildProfile(viewers[0]!, inputs, TODAY).exemplars).toMatchObject([{ titleId: 'tt9900001', kind: 'opinion' }]);
    expect(buildProfile(viewers[1]!, inputs, TODAY).exemplars).toEqual([]);
    expect(hasSeen(title, 1)).toBe(true);
    expect(eligible(candidate, context(title, [1]), TODAY)).toEqual({ eligible: false, rule: 'dismissed' });
    expect(eligible(candidate, context(title, [2]), TODAY).eligible).toBe(true);
  });
});

describe('whether it was watched since the answer (SPEC §5.4)', () => {
  const state = (over: Partial<Item>, capturedAt: Date) => ({ ...item(over), id: 1, capturedAt, name: 'First Film', temp: true });
  /** `minutes` played in all, as the answer found it, then `more` after it. */
  const after = (minutes: number, more: number, over: Partial<Item> = {}, type = 'movie') => {
    const before = { stremioType: type, timeWatched: minutes * MINUTE, overallTimeWatched: minutes * MINUTE };
    const now = item({
      ...before,
      lastWatched: LATER,
      timeWatched: (minutes + more) * MINUTE,
      overallTimeWatched: (minutes + more) * MINUTE,
      ...over,
    });
    return watchedAfter(now, [state(before, PLAYED)], ANSWERED);
  };

  it.each([
    ['a title never played, then watched', 0, 60, {}, true],
    ['a title never played, then looked at', 0, 2, {}, false],
    ['one left running, then looked at', 60, 2, {}, false],
    ['one left running, then watched again', 60, 30, {}, true],
    ['a finish after it', 60, 1, { timesWatched: 1 }, true],
    ['a jump to the end', 0, 1, { timeOffset: 110 * MINUTE }, true],
  ])('%s', (_, minutes, more, over, watched) => {
    expect(after(minutes, more, over)).toBe(watched);
  });

  it('goes by the time played of an episode opened since, whose own count starts again', () => {
    expect(after(60, 30, { timeWatched: 30 * MINUTE }, 'series')).toBe(true);
    expect(after(60, 2, { timeWatched: 2 * MINUTE }, 'series')).toBe(false);
  });

  it('is not moved by a play from before the answer', () => {
    expect(watchedAfter(finished, [], ANSWERED)).toBe(false);
  });
});
