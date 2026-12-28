import { describe, expect, it } from 'vitest';
import type { ProfileInputs } from './profile.js';
import { hasSeen, isDoubtful, knownToHaveSeen, lovedByOne, worthShowing, watchedByOthers, wantedUnseen } from './seen.js';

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

  it('is not known from their own rating, which only says so', () => {
    const rated = (over: Partial<Title> = {}) => knownToHaveSeen(title({ ...over, opinions: [said(alex, 'disliked')] }), alex);
    const look = item({ timeWatched: 60_000, overallTimeWatched: 60_000, duration: 6_000_000, timesWatched: 0, flaggedWatched: 0 });
    expect([rated({ item: undefined }), rated(), rated({ item: look, audience: by(alex) })]).toEqual([false, false, false]);
    expect(rated({ audience: by(alex) })).toBe(true);
    expect(rated({ seen: [{ viewerId: alex, createdAt: day(1) }] })).toBe(true);
    expect(hasSeen(title({ opinions: [said(alex, 'disliked')] }), alex)).toBe(true);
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

describe('worth showing another (SPEC §7.2)', () => {
  const household = [{ id: alex }, { id: sam }];
  const found = (over: Partial<Title>) =>
    worthShowing({ viewers: household, titles: [{ ...title(over), titleId: 'tt0000001' }] }).get('tt0000001');
  const loved = said(alex, 'loved');

  it('takes a loved title that the other is not known to have seen', () => {
    expect(found({ item: undefined, opinions: [loved] })).toEqual({ by: [alex], wanted: [sam] });
    expect(found({ audience: by(alex), opinions: [loved] })).toEqual({ by: [alex], wanted: [sam] });
  });

  it.each<[string, Partial<Title>]>([
    ['they watched it together', { audience: by(alex, sam), opinions: [loved] }],
    ['nobody has said who watched', { audience: undefined, opinions: [loved] }],
    ['the other said it was fine', { item: undefined, opinions: [loved, said(sam, 'fine')] }],
    ['the other would not watch it', { item: undefined, opinions: [loved, said(sam, 'not_interested')] }],
    ['nobody loves it', { item: undefined, opinions: [said(alex, 'liked')] }],
  ])('takes none where %s', (_, over) => {
    expect(found(over)).toBeUndefined();
  });

  it('takes none in a household of one, and of three names who has not seen it', () => {
    const of = (viewers: { id: number }[], opinions: Title['opinions']) =>
      worthShowing({ viewers, titles: [{ ...title({ item: undefined, opinions }), titleId: 'tt0000001' }] }).get('tt0000001');
    const three = [...household, { id: 3 }];
    expect(of([{ id: alex }], [loved])).toBeUndefined();
    expect(of(three, [loved, said(sam, 'fine')])).toEqual({ by: [alex], wanted: [3] });
    expect(of(three, [loved, said(3, 'not_interested')])).toBeUndefined();
  });
});

describe('loved by one, wanted by the others (SPEC §6.1)', () => {
  const household = [{ id: alex, slug: 'alex', name: 'Alex' }, { id: sam, slug: 'sam', name: 'Sam' }];
  const kim = { id: 3, slug: 'kim', name: 'Kim' };
  const found = (over: Partial<Title>, viewers = household) => lovedByOne({ viewers, titles: [title(over)] }).get('tt0000001');
  const unplayed = item({ timeWatched: 0, overallTimeWatched: 0, timesWatched: 0, flaggedWatched: 0 });
  const wanting = said(sam, 'interested');
  const marked = [{ viewerId: alex, createdAt: day(1) }];
  const states: [string, Partial<Title>][] = [
    ['played in Stremio', { audience: by(alex) }],
    ['seen elsewhere', { item: undefined, seen: marked }],
    ['only rated', { item: undefined }],
    ['on the watchlist', { item: unplayed }],
  ];

  describe.each(states)('a title %s', (_, state) => {
    const with_ = (...opinions: Answer[]) => found({ ...state, opinions });

    it('is let in by loved or all-time favourite and I’d watch it', () => {
      for (const opinion of ['loved', 'favourite'] as const) {
        expect(with_(said(alex, opinion), wanting)).toEqual({ by: [alex], wanted: [sam] });
      }
    });

    it('is not, by less than both', () => {
      expect(with_(said(alex, 'liked'), wanting)).toBeUndefined();
      expect(with_(said(alex, 'loved'))).toBeUndefined();
      expect(with_(wanting)).toBeUndefined();
      for (const opinion of ['not_interested', 'skip'] as const) {
        expect(with_(said(alex, 'loved'), said(sam, opinion))).toBeUndefined();
      }
    });

    it('is not once both have seen it', () => {
      expect(with_(said(alex, 'loved'), said(sam, 'fine'))).toBeUndefined();
      expect(found({ ...state, opinions: [said(alex, 'loved'), wanting], seen: [{ viewerId: sam, createdAt: day(1) }] })).toBeUndefined();
    });
  });

  it('is not once the other is named in the audience, or may have been the one who played it', () => {
    const opinions = [said(alex, 'loved'), said(sam, 'interested', 6)];
    expect(found({ audience: by(alex, sam), opinions })).toBeUndefined();
    expect(found({ opinions })).toEqual({ by: [alex], wanted: [sam] });
    expect(found({ opinions: [said(alex, 'loved'), said(sam, 'interested', 4)] })).toBeUndefined();
  });

  it('is not where the other’s rating says seen, though they were not in the audience, until they put it right', () => {
    const loved = said(alex, 'loved');
    expect(found({ audience: by(alex), opinions: [loved, said(sam, 'liked')] })).toBeUndefined();
    expect(found({ audience: by(alex), opinions: [loved, wanting] })).toBeDefined();
    // The one who watched it is the other
    expect(found({ audience: by(sam), opinions: [loved, wanting] })).toBeUndefined();
  });

  it('goes by the answers alone where it was only looked at', () => {
    const look = item({ removed: true, duration: 6_000_000, timeWatched: 60_000, overallTimeWatched: 60_000, timeOffset: 60_000, timesWatched: 0, flaggedWatched: 0 });
    expect(found({ item: look, opinions: [said(alex, 'loved'), said(sam, 'interested', 1)] })).toEqual({ by: [alex], wanted: [sam] });
    expect(found({ item: look, opinions: [said(alex, 'loved')] })).toBeUndefined();
  });

  it('stays out where it was taken out of the library without a play', () => {
    expect(found({ item: { ...unplayed, removed: true }, opinions: [said(alex, 'loved'), wanting] })).toBeUndefined();
    expect(found({ item: item({ removed: true }), audience: by(alex), opinions: [said(alex, 'loved'), wanting] })).toBeDefined();
  });

  it('takes, with three, one or more who love it and the word of all who have not seen it', () => {
    const three = [...household, kim];
    const loved = said(alex, 'loved');
    expect(found({ item: undefined, opinions: [loved, wanting] }, three)).toBeUndefined();
    expect(found({ item: undefined, opinions: [loved, wanting, said(kim.id, 'interested')] }, three)).toEqual({ by: [alex], wanted: [sam, kim.id] });
    expect(found({ item: undefined, opinions: [loved, wanting, said(kim.id, 'favourite')] }, three)).toEqual({ by: [alex, kim.id], wanted: [sam] });
    expect(found({ item: undefined, opinions: [loved, wanting, said(kim.id, 'fine')] }, three)).toEqual({ by: [alex], wanted: [sam] });
    expect(found({ item: undefined, opinions: [loved, wanting, said(kim.id, 'disliked')] }, three)).toBeUndefined();
  });

  it('is nothing with one viewer', () => {
    expect(found({ opinions: [said(alex, 'loved')] }, [household[0]!])).toBeUndefined();
  });
});
