import { describe, expect, it } from 'vitest';
import { type Candidate, type Context, eligible, type RuleName } from './eligibility.js';
import { params } from './params.js';
import { buildProfile } from './profile.js';

const [alex, sam] = [1, 2];
const today = new Date('2026-06-15T12:00:00Z');
const daysAgo = (days: number) => new Date(today.getTime() - days * 86_400_000).toISOString().slice(0, 10);

const film = (over: Partial<Candidate> = {}): Candidate => ({
  imdbId: 'tt0000001',
  type: 'movie',
  releaseDate: '2015-01-01',
  homeReleaseDate: null,
  rating: { averageRating: 8, voteCount: 50_000 },
  ...over,
});

const context = (over: Partial<Context> = {}): Context => ({
  viewerIds: [alex, sam],
  library: new Map(),
  dismissals: [],
  seenElsewhere: [],
  never: new Map(),
  opinions: [],
  curatorPicks: new Set(),
  cooling: new Set(),
  poolMeans: { movie: 6.3, series: 7 },
  ...over,
});

const verdict = (candidate: Candidate, over: Partial<Context> = {}) => eligible(candidate, context(over), today);
const removedBy = (rule: RuleName) => ({ eligible: false, rule });
const passes = { eligible: true, rule: undefined };

const titleId = 'tt0000001';
const mine = { titleId, viewerId: alex };

/** One candidate per rule, ineligible by that rule alone. */
const cases: [RuleName, Candidate, Partial<Context>][] = [
  ['library', film(), { library: new Map([[titleId, 'watched' as const]]) }],
  ['dismissed', film(), { dismissals: [mine] }],
  ['never', film(), { never: new Map([[sam, new Set([titleId])]]) }],
  ['not_watchable', film({ releaseDate: daysAgo(30) }), {}],
  ['quality_floor', film({ rating: { averageRating: 4, voteCount: 50_000 } }), {}],
  ['min_votes', film({ rating: { averageRating: 8, voteCount: params.min_votes - 1 } }), {}],
  ['cooldown', film(), { cooling: new Set(['tt0000001']) }],
];

describe('eligible', () => {
  it('passes a candidate no rule removes', () => {
    expect(verdict(film())).toEqual(passes);
  });

  it.each(cases)('removes a candidate by the %s rule', (rule, candidate, over) => {
    expect(verdict(candidate, over)).toEqual(removedBy(rule));
  });

  it.each(cases)('exempts a curator pick only from the floor and the votes: %s', (rule, candidate, over) => {
    const exempt = rule === 'quality_floor' || rule === 'min_votes';
    expect(verdict(candidate, { ...over, curatorPicks: new Set([titleId]) })).toEqual(
      exempt ? passes : removedBy(rule),
    );
  });

  it('keeps a watchlist title or one only looked at, and removes one of every other kind', () => {
    const kind = (value: 'watchlist' | 'looked' | 'abandoned' | 'in_progress') =>
      verdict(film(), { library: new Map([[titleId, value]]) });
    expect(kind('watchlist')).toEqual(passes);
    // One only looked at is as one nobody has seen
    expect(kind('looked')).toEqual(passes);
    expect(kind('abandoned')).toEqual(removedBy('library'));
    expect(kind('in_progress')).toEqual(removedBy('library'));
  });

  it('counts an unrated title as having no votes, not as below the floor', () => {
    expect(verdict(film({ rating: undefined }))).toEqual(removedBy('min_votes'));
  });

  it('weighs the rating against the mean of the type before the floor', () => {
    const rating = { averageRating: 9, voteCount: 1000 };
    expect(verdict(film({ rating }), { poolMeans: { movie: 5 } })).toEqual(removedBy('quality_floor'));
    expect(verdict(film({ rating, type: 'series' }), { poolMeans: { series: 5 } })).toEqual(passes);
  });

  it('removes a dismissed title from the rows that serve that viewer, one or several', () => {
    const dismissed = (viewerIds: number[]) => verdict(film(), { viewerIds, dismissals: [mine] });
    expect(dismissed([alex])).toEqual(removedBy('dismissed'));
    expect(dismissed([alex, sam])).toEqual(removedBy('dismissed'));
    expect(dismissed([sam])).toEqual(passes);
  });

  it('removes a title dismissed for the viewers together only from a row that serves several', () => {
    const together = (viewerIds: number[]) =>
      verdict(film(), { viewerIds, dismissals: [{ titleId, viewerId: null }] });
    expect(together([alex, sam])).toEqual(removedBy('dismissed'));
    expect(together([alex])).toEqual(passes);
  });

  it('removes a title seen elsewhere from every row', () => {
    for (const viewerIds of [[alex], [sam], [alex, sam]]) {
      expect(verdict(film(), { viewerIds, seenElsewhere: [{ titleId }] })).toEqual(removedBy('dismissed'));
    }
  });

  it('ignores the dismissal of another title', () => {
    const other = { titleId: 'tt0000002', viewerId: alex };
    expect(verdict(film(), { dismissals: [other], seenElsewhere: [other] })).toEqual(passes);
  });
});

describe('the answers of SPEC 6.1', () => {
  /** The verdict in the row of one viewer, of the other, and in a shared one. */
  const answered = (opinion: Context['opinions'][number]['opinion']) => {
    const opinions = [{ titleId, viewerId: alex, opinion }];
    return [[alex], [sam], [alex, sam]].map((viewerIds) => verdict(film(), { viewerIds, opinions }));
  };
  const gone = removedBy('dismissed');

  it.each(['favourite', 'loved', 'liked', 'fine', 'disliked', 'not_interested'] as const)(
    'removes a title answered %s from the rows that serve that viewer alone',
    (opinion) => {
      expect(answered(opinion)).toEqual([gone, passes, gone]);
    },
  );

  it.each(['interested', 'skip'] as const)('keeps a title answered %s in every row', (opinion) => {
    expect(answered(opinion)).toEqual([passes, passes, passes]);
  });

  it('ignores the answer on another title', () => {
    const opinions = [{ titleId: 'tt0000002', viewerId: alex, opinion: 'disliked' as const }];
    expect(verdict(film(), { opinions })).toEqual(passes);
  });
});

describe('a title only others have watched, and somebody would watch', () => {
  const played = { library: new Map([[titleId, 'watched' as const]]) };
  const wanted = new Map([[titleId, new Set([alex])]]);
  const rows = (over: Partial<Context>) =>
    [[alex], [sam], [alex, sam], []].map((viewerIds) => verdict(film(), { viewerIds, ...played, ...over }).eligible);

  it('may enter the row of who would watch it, and no other', () => {
    expect(rows({})).toEqual([false, false, false, false]);
    // The last: that some row could hold it
    expect(rows({ wanted })).toEqual([true, false, false, true]);
  });

  it('is still removed by the other rules', () => {
    expect(verdict(film(), { viewerIds: [alex], ...played, wanted, seenElsewhere: [{ titleId }] })).toEqual(removedBy('dismissed'));
  });
});

describe('the actions of the Dismiss page', () => {
  const [forAlex, forUs, forSam] = [[alex], [alex, sam], [sam]];
  const rows = (over: Partial<Context>) => [forAlex, forUs, forSam].map((viewerIds) => verdict(film(), { viewerIds, ...over }).eligible);
  const notForAlex = { opinions: [{ titleId, viewerId: alex, opinion: 'not_interested' as const }] };
  const notForUs = { dismissals: [{ titleId, viewerId: null }] };
  const seen = { seenElsewhere: [{ titleId }] };

  it('takes "not for Alex" out of the rows that serve Alex', () => {
    expect(rows(notForAlex)).toEqual([false, false, true]);
  });

  it('takes "not for us" out of the shared row alone', () => {
    expect(rows(notForUs)).toEqual([true, false, true]);
  });

  it('takes a title seen elsewhere out of every row', () => {
    expect(rows(seen)).toEqual([false, false, false]);
  });

  it('takes a title answered by the only viewer out of their rows', () => {
    expect(verdict(film(), { viewerIds: [alex], ...notForAlex })).toEqual(removedBy('dismissed'));
  });

  it('never lets such a title into a row serving that viewer, whatever else is said of it', () => {
    const kinds = [undefined, 'watchlist' as const, 'watched' as const];
    const opinions = ['disliked', 'not_interested'] as const;
    const groups = [forAlex, forSam, forUs, [alex, sam, 3], [sam, 3]];
    for (const viewerIds of groups) {
      for (const by of [alex, sam, 3]) {
        for (const opinion of opinions) {
          for (const kind of kinds) {
            for (const picked of [false, true]) {
              const found = verdict(film(), {
                viewerIds,
                opinions: [{ titleId, viewerId: by, opinion }],
                library: new Map(kind ? [[titleId, kind]] : []),
                curatorPicks: new Set(picked ? [titleId] : []),
              });
              if (viewerIds.includes(by)) expect(found.eligible).toBe(false);
              else expect(found.eligible).toBe(kind !== 'watched');
            }
          }
        }
      }
    }
  });
});

describe('the date boundaries of SPEC 6.1', () => {
  const window = params.film_home_window_days;

  it('takes a home release from its own day on', () => {
    const released = daysAgo(30);
    expect(verdict(film({ releaseDate: released, homeReleaseDate: daysAgo(0) }))).toEqual(passes);
    expect(verdict(film({ releaseDate: released, homeReleaseDate: daysAgo(-1) }))).toEqual(removedBy('not_watchable'));
  });

  it('takes a film with no home date once more days than the window have passed', () => {
    expect(verdict(film({ releaseDate: daysAgo(window) }))).toEqual(removedBy('not_watchable'));
    expect(verdict(film({ releaseDate: daysAgo(window + 1) }))).toEqual(passes);
  });

  it('takes an old film whose only home date is still to come', () => {
    expect(verdict(film({ releaseDate: daysAgo(window + 1), homeReleaseDate: daysAgo(-30) }))).toEqual(passes);
  });

  it('takes a series from its first air date', () => {
    expect(verdict(film({ type: 'series', releaseDate: daysAgo(0) }))).toEqual(passes);
    expect(verdict(film({ type: 'series', releaseDate: daysAgo(-1) }))).toEqual(removedBy('not_watchable'));
  });

  it('removes a title with no date at all', () => {
    expect(verdict(film({ releaseDate: null }))).toEqual(removedBy('not_watchable'));
  });
});

describe('a rating changed to “I’d watch it” (SPEC §5.3, §6.1)', () => {
  const after = (opinion: 'disliked' | 'interested') => {
    const title = { titleId, snapshots: [], episodes: [], seen: [], opinions: [{ viewerId: sam, opinion, updatedAt: today }] };
    const profile = buildProfile({ id: sam }, { viewers: [{ id: alex, slug: 'alex', name: 'Alex' }, { id: sam, slug: 'sam', name: 'Sam' }], titles: [title] }, today);
    return {
      against: profile.antiExemplars.map((one) => one.titleId),
      eligible: verdict(film(), { viewerIds: [sam], opinions: [{ titleId, viewerId: sam, opinion }] }).eligible,
    };
  };

  it('is no anti-exemplar of theirs, and may enter their rows', () => {
    expect(after('disliked')).toEqual({ against: [titleId], eligible: false });
    expect(after('interested')).toEqual({ against: [], eligible: true });
  });
});
