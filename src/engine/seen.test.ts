import { describe, expect, it } from 'vitest';
import type { ProfileInputs } from './profile.js';
import { hasSeen, isDoubtful, watchedByOthers, wantedUnseen } from './seen.js';

const [alex, sam] = [1, 2];
const day = (n: number) => new Date(Date.UTC(2026, 0, n));
type Title = ProfileInputs['titles'][number];
type Answer = NonNullable<Title['opinions']>[number];

const item = (over: Partial<NonNullable<Title['item']>> = {}): NonNullable<Title['item']> => ({
  titleId: 'tt0000001', stremioType: 'movie', removed: false, ctime: null, mtime: day(5), lastWatched: day(5), timeWatched: 100,
  timeOffset: 0, duration: 100, overallTimeWatched: 100, timesWatched: 1, flaggedWatched: 1, videoId: null, watched: null,
  ...over,
});
const title = (over: Partial<Title> = {}): Title => ({
  titleId: 'tt0000001', item: item(), snapshots: [], episodes: [], seen: [], opinions: [], ...over,
});
const by = (...viewerIds: number[]) => ({ viewerIds, source: 'manual' as const });
const said = (viewerId: number, opinion: Answer['opinion'], at = 10): Answer => ({ viewerId, opinion, updatedAt: day(at) });

describe('this viewer has seen it (SPEC §5.4)', () => {
  it('is the audience of a played title, a mark, or a seen rating', () => {
    const watched = title({ audience: by(sam) });
    expect([hasSeen(watched, alex), hasSeen(watched, sam)]).toEqual([false, true]);
    expect(hasSeen(title({ seen: [{ viewerId: alex, createdAt: day(1) }] }), alex)).toBe(true);
    expect(hasSeen(title({ opinions: [said(alex, 'fine')] }), alex)).toBe(true);
    expect(hasSeen(title({ opinions: [said(alex, 'interested')] }), alex)).toBe(false);
  });

  it('is nobody’s while nobody has said, nor on a guess, nor for a title nobody played', () => {
    expect(hasSeen(title(), alex)).toBe(false);
    expect(hasSeen(title({ audience: { viewerIds: [alex], source: 'guess' } }), alex)).toBe(false);
    const unplayed = item({ timeWatched: 0, overallTimeWatched: 0, timesWatched: 0, flaggedWatched: 0 });
    expect(hasSeen(title({ item: unplayed, audience: by(alex) }), alex)).toBe(false);
  });

  it('says who watched where it was not the viewer', () => {
    expect(watchedByOthers(title({ audience: by(sam) }), alex)).toEqual([sam]);
    expect(watchedByOthers(title({ audience: by(sam) }), sam)).toBeUndefined();
    expect(watchedByOthers(title(), alex)).toEqual([]);
    expect(watchedByOthers(title({ item: undefined }), alex)).toBeUndefined();
  });

  it('doubts a seen rating from outside the audience until it has been looked at', () => {
    const doubted = (confirmedAt: Date | null, opinion: Answer['opinion'] = 'liked', audience: Title['audience'] = by(sam)) =>
      isDoubtful({ ...title({ audience }), opinions: [{ ...said(alex, opinion), confirmedAt }] }, alex);
    expect(doubted(day(10))).toBe(true);
    expect(doubted(null)).toBe(true);
    expect(doubted(day(11))).toBe(false);
    expect(doubted(day(10), 'not_interested')).toBe(false);
    expect(doubted(day(10), 'liked', by(alex, sam))).toBe(false);
    expect(isDoubtful({ ...title(), opinions: [{ ...said(alex, 'liked'), confirmedAt: day(10) }] }, alex)).toBe(false);
  });
});

describe('who would watch what only others have watched (SPEC §6.1)', () => {
  const household = [{ id: alex, slug: 'alex', name: 'Alex' }, { id: sam, slug: 'sam', name: 'Sam' }];
  const wanted = (...titles: Title[]) => [...wantedUnseen({ viewers: household, titles }).values()].flatMap((ids) => [...ids]);

  it('is who said so and is not in the audience', () => {
    const answers = [said(alex, 'interested', 1), said(sam, 'interested', 1)];
    expect(wanted(title({ audience: by(sam), opinions: answers }))).toEqual([alex]);
  });

  it('takes an answer about an unlabelled title only where it came after the last play', () => {
    expect(wanted(title({ opinions: [said(alex, 'interested', 6)] }))).toEqual([alex]);
    expect(wanted(title({ opinions: [said(alex, 'interested', 4)] }))).toEqual([]);
  });

  it('takes no other answer', () => {
    expect(wanted(title({ audience: by(sam), opinions: [said(alex, 'not_interested')] }))).toEqual([]);
  });
});
