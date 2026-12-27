import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { recencyWeight } from './engagement.js';
import { params } from './params.js';
import { buildProfile, type ProfileInputs } from './profile.js';

type Title = ProfileInputs['titles'][number];
type Item = NonNullable<Title['item']>;

const DAY_MS = 86_400_000;
const today = new Date('2026-12-01T00:00:00Z');
const daysAgo = (days: number) => new Date(today.getTime() - days * DAY_MS);
const id = (n: number) => `tt99${String(n).padStart(5, '0')}`;

const alex = { id: 1, slug: 'alex', name: 'Alex' };
const sam = { id: 2, slug: 'sam', name: 'Sam' };
const two = (titles: Title[]): ProfileInputs => ({ viewers: [alex, sam], titles });
const one = (titles: Title[]): ProfileInputs => ({ viewers: [alex], titles });

const item = (titleId: string, changes: Partial<Item> = {}): Item => ({
  titleId,
  stremioType: 'movie',
  removed: false,
  ctime: daysAgo(400),
  mtime: daysAgo(100),
  lastWatched: daysAgo(100),
  timeWatched: 0,
  timeOffset: 0,
  duration: 1000,
  overallTimeWatched: 0,
  timesWatched: 0,
  flaggedWatched: 0,
  videoId: null,
  watched: null,
  ...changes,
});

const both = { viewerIds: [alex.id, sam.id], source: 'manual' as const };

const title = (n: number, changes: Partial<Item> = {}, rest: Partial<Title> = {}): Title => ({
  titleId: id(n),
  item: item(id(n), changes),
  snapshots: [],
  episodes: [],
  audience: both,
  seen: [],
  ...rest,
});

const watched = { flaggedWatched: 1, timesWatched: 1, timeWatched: 1000 };
const abandoned = { timeOffset: 200, timeWatched: 200 };
/** Stale, at the first episode of a ten-episode series. */
const droppedEarly = (n: number, rest: Partial<Title> = {}) =>
  title(
    n,
    { stremioType: 'series', videoId: `${id(n)}:1:1`, timeWatched: 100, timeOffset: 100 },
    {
      episodes: Array.from({ length: 10 }, (_, episode) => ({
        titleId: id(n),
        seasonNumber: 1,
        episodeNumber: episode + 1,
        airDate: '2020-01-01',
      })),
      ...rest,
    },
  );

const weights = (entries: { titleId: string; weight: number }[]) =>
  Object.fromEntries(entries.map(({ titleId, weight }) => [titleId, weight]));

describe('weights', () => {
  it('splits positive and negative titles and leaves out the neutral ones', () => {
    const inputs = one([
      title(1, watched),
      title(2, { ...abandoned, lastWatched: daysAgo(500) }),
      title(3, { removed: true }),
    ]);
    const { exemplars, antiExemplars } = buildProfile(alex, inputs, today);

    expect(exemplars).toEqual([
      { titleId: id(1), kind: 'watched', weight: params.film_watched_engagement * recencyWeight(1, 100) },
    ]);
    expect(antiExemplars).toEqual([
      {
        titleId: id(2),
        kind: 'abandoned',
        weight: Math.abs(params.film_abandoned_engagement) * recencyWeight(-1, 500),
      },
    ]);
  });
});

describe('seen before', () => {
  const mark = (createdAt: Date) => [{ viewerId: alex.id, createdAt }];

  it('turns a dropped series into an exemplar for the viewer who marked it only', () => {
    const inputs = two([droppedEarly(1, { seen: mark(daysAgo(200)) })]);

    const forAlex = buildProfile(alex, inputs, today);
    expect(forAlex.exemplars).toEqual([
      { titleId: id(1), kind: 'seen_elsewhere', weight: params.seen_elsewhere_engagement * recencyWeight(1, 200) },
    ]);
    expect(forAlex.antiExemplars).toEqual([]);

    const forSam = buildProfile(sam, inputs, today);
    expect(forSam.exemplars).toEqual([]);
    expect(forSam.antiExemplars).toMatchObject([{ titleId: id(1), kind: 'dropped_early' }]);
  });

  it('keeps a higher library value', () => {
    const series = droppedEarly(1, { seen: mark(daysAgo(5)) });
    const committed = {
      ...series,
      item: { ...series.item!, videoId: `${id(1)}:3:2` },
      episodes: [1, 2, 3].flatMap((seasonNumber) =>
        [1, 2].map((episodeNumber) => ({ titleId: id(1), seasonNumber, episodeNumber, airDate: '2020-01-01' })),
      ),
    };

    expect(buildProfile(alex, one([committed]), today).exemplars).toEqual([
      { titleId: id(1), kind: 'committed', weight: params.committed_engagement * recencyWeight(1, 100) },
    ]);
  });

  it('keeps an equal library value, with its own kind and date', () => {
    const inputs = one([title(1, watched, { seen: mark(daysAgo(5)) })]);
    expect(buildProfile(alex, inputs, today).exemplars).toEqual([
      { titleId: id(1), kind: 'watched', weight: params.film_watched_engagement * recencyWeight(1, 100) },
    ]);
  });

  it('gives a mark dated after today a recency weight of 1', () => {
    const inputs = two([droppedEarly(1, { seen: mark(daysAgo(-30)) })]);
    expect(weights(buildProfile(alex, inputs, today).exemplars)).toEqual({
      [id(1)]: params.seen_elsewhere_engagement,
    });
  });

  it('counts a marked title outside the library, for its marker only', () => {
    const inputs = two([{ titleId: id(1), snapshots: [], episodes: [], seen: mark(daysAgo(10)) }]);

    expect(weights(buildProfile(alex, inputs, today).exemplars)).toEqual({
      [id(1)]: params.seen_elsewhere_engagement * recencyWeight(1, 10),
    });
    expect(buildProfile(sam, inputs, today).exemplars).toEqual([]);
  });
});

describe('seen elsewhere on the Dismiss page', () => {
  it('makes an exemplar for each viewer of its audience, library title or not', () => {
    const seen = [alex, sam].map(({ id: viewerId }) => ({ viewerId, createdAt: daysAgo(10) }));
    const inputs = two([{ titleId: id(1), snapshots: [], episodes: [], seen }]);
    for (const viewer of [alex, sam]) {
      expect(buildProfile(viewer, inputs, today).exemplars).toMatchObject([{ titleId: id(1), kind: 'seen_elsewhere' }]);
    }
  });
});

describe('audiences', () => {
  const full = params.film_watched_engagement * recencyWeight(1, 100);
  const half = full * params.unconfirmed_audience_weight;
  const titles = [
    title(1, watched, { audience: { viewerIds: [alex.id], source: 'manual' } }),
    title(2, watched, { audience: { viewerIds: [alex.id, sam.id], source: 'auto' } }),
    title(3, watched, { audience: { viewerIds: [alex.id], source: 'guess' } }),
    title(4, watched, { audience: undefined }),
  ];

  it('gives each of two viewers their own titles, and half of the unconfirmed ones', () => {
    expect(weights(buildProfile(alex, two(titles), today).exemplars)).toEqual({
      [id(1)]: full,
      [id(2)]: full,
      [id(3)]: half,
      [id(4)]: half,
    });
    expect(weights(buildProfile(sam, two(titles), today).exemplars)).toEqual({
      [id(2)]: full,
      [id(3)]: half,
      [id(4)]: half,
    });
  });

  it('gives one viewer every title at full weight, with no audience', () => {
    const unlabelled = titles.map((entry) => ({ ...entry, audience: undefined }));
    expect(weights(buildProfile(alex, one(unlabelled), today).exemplars)).toEqual({
      [id(1)]: full,
      [id(2)]: full,
      [id(3)]: full,
      [id(4)]: full,
    });
  });
});

/** `size` watched films near each axis in `groups`. */
const grouped = (groups: number, size: number) =>
  Array.from({ length: groups * size }, (_, n) => {
    const vector = Array.from({ length: 8 }, (_, axis) => (axis === n % groups ? 1 : 0.01 * ((n * (axis + 1)) % 5)));
    return title(n + 1, watched, { vector });
  });

describe('taste clusters', () => {
  it('finds four separated groups', () => {
    const { clusters } = buildProfile(alex, one(grouped(4, 6)), today);
    const expected = [0, 1, 2, 3].map((group) => Array.from({ length: 6 }, (_, i) => id(i * 4 + group + 1)));

    expect(clusters.map((cluster) => cluster.titleIds)).toEqual(expected);
    clusters.forEach(({ centroid }, group) => expect(centroid[group]).toBeGreaterThan(0.9));
  });

  it('holds three exemplars in one cluster', () => {
    const { clusters } = buildProfile(alex, one(grouped(3, 1)), today);
    expect(clusters.map((cluster) => cluster.titleIds)).toEqual([[id(1), id(2), id(3)]]);
  });

  it('keeps identical vectors in one cluster', () => {
    const same = Array.from({ length: 6 }, (_, n) => title(n + 1, watched, { vector: [1, 0] }));
    expect(buildProfile(alex, one(same), today).clusters).toHaveLength(1);
  });

  it('leaves out anti-exemplars and titles without a vector', () => {
    const titles = [
      title(1, watched, { vector: [1, 0] }),
      title(2, watched),
      title(3, abandoned, { vector: [0, 1] }),
    ];
    const { exemplars, clusters } = buildProfile(alex, one(titles), today);

    expect(exemplars).toHaveLength(2);
    expect(clusters.map((cluster) => cluster.titleIds)).toEqual([[id(1)]]);
    expect(buildProfile(alex, one([title(2, watched)]), today).clusters).toEqual([]);
  });

  it('stays in the range and gives the same result for the same titles in any order', () => {
    // No structure to find, so the seed decides
    const titles = Array.from({ length: 40 }, (_, n) =>
      title(n + 1, watched, { vector: Array.from({ length: 5 }, (_, axis) => Math.sin((n + 1) * (axis + 3))) }),
    );
    const first = buildProfile(alex, one(titles), today);

    expect(first.clusters.length).toBeGreaterThanOrEqual(params.cluster_k_min);
    expect(first.clusters.length).toBeLessThanOrEqual(params.cluster_k_max);
    expect(buildProfile(alex, one(titles), today)).toEqual(first);
    expect(buildProfile(alex, one([...titles].reverse()), today)).toEqual(first);
  });
});

describe('opinions', () => {
  type Opinion = NonNullable<Title['opinions']>[number];
  const said = (opinion: Opinion['opinion'], viewerId = alex.id, days = 0): Opinion => ({ viewerId, opinion, updatedAt: daysAgo(days) });
  const profile = (inputs: ProfileInputs, viewer = alex) => buildProfile(viewer, inputs, today);
  const answered = (opinion: Opinion['opinion'], days = 0) =>
    profile(two([{ titleId: id(1), snapshots: [], episodes: [], seen: [], opinions: [said(opinion, alex.id, days)] }]));

  it('gives each answer its value, at full weight and dated from the answer', () => {
    expect(weights(answered('favourite').exemplars)).toEqual({ [id(1)]: params.opinion_favourite * params.opinion_favourite_weight });
    expect(weights(answered('liked').exemplars)).toEqual({ [id(1)]: params.opinion_liked });
    expect(weights(answered('interested').exemplars)).toEqual({ [id(1)]: params.opinion_interested });
    expect(weights(answered('disliked').antiExemplars)).toEqual({ [id(1)]: -params.opinion_disliked });
    expect(weights(answered('not_interested').antiExemplars)).toEqual({ [id(1)]: -params.opinion_not_interested });
    expect(weights(answered('liked', params.positive_half_life_days).exemplars)).toEqual({ [id(1)]: params.opinion_liked / 2 });
  });

  it('takes a loved title as it takes a liked one', () => {
    expect(answered('loved', 100)).toEqual(answered('liked', 100));
  });

  it('leaves a title that was fine out of both sets, whatever the library or a mark says', () => {
    const mark = { viewerId: alex.id, createdAt: daysAgo(0) };
    const finished = (opinions: Opinion[]) => two([title(1, watched, { seen: [mark], opinions })]);
    expect(Object.keys(weights(profile(finished([])).exemplars))).toEqual([id(1)]);
    expect(profile(finished([said('fine')]))).toMatchObject({ exemplars: [], antiExemplars: [], clusters: [] });
    // Another viewer keeps the title as it was
    expect(profile(finished([said('fine')]), sam)).toEqual(profile(finished([]), sam));
    expect(buildProfile(alex, one([title(1, watched, { opinions: [said('fine')] })]), today).exemplars).toEqual([]);
  });

  it('never lets a favourite decay', () => {
    expect(answered('favourite', 10 * params.positive_half_life_days).exemplars).toEqual(answered('favourite').exemplars);
    expect(answered('favourite').exemplars[0]!.kind).toBe('favourite');
  });

  it('replaces the library value for that viewer alone', () => {
    const audience = { viewerIds: [alex.id, sam.id], source: 'manual' as const };
    const inputs = two([title(1, watched, { audience, opinions: [said('disliked')] })]);
    expect(weights(profile(inputs).antiExemplars)).toEqual({ [id(1)]: -params.opinion_disliked });
    expect(profile(inputs).exemplars).toEqual([]);
    expect(Object.keys(weights(profile(inputs, sam).exemplars))).toEqual([id(1)]);
    expect(profile(inputs, sam)).toEqual(profile(two([title(1, watched, { audience })]), sam));
  });

  it('replaces the seen mark, higher or lower, and a lower library value', () => {
    const mark = { viewerId: alex.id, createdAt: daysAgo(0) };
    expect(weights(profile(two([title(1, {}, { seen: [mark], opinions: [said('not_interested')] })])).antiExemplars)).toEqual({
      [id(1)]: -params.opinion_not_interested,
    });
    expect(profile(two([title(1, abandoned, { opinions: [said('liked')] })])).antiExemplars).toEqual([]);
  });

  it('counts for a viewer outside the audience, and adds nothing to the others', () => {
    const inputs = two([title(1, watched, { audience: { viewerIds: [sam.id], source: 'manual' }, opinions: [said('liked')] })]);
    expect(weights(profile(inputs).exemplars)).toEqual({ [id(1)]: params.opinion_liked });
    expect(profile(inputs, sam)).toEqual(
      profile(two([title(1, watched, { audience: { viewerIds: [sam.id], source: 'manual' } })]), sam),
    );
  });

  it('is unchanged by a skip, and by no answer at all', () => {
    const titles = [title(1, watched), title(2, abandoned), title(3, {}, { audience: { viewerIds: [sam.id], source: 'manual' } })];
    const without = profile(two(titles));
    expect(profile(two(titles.map((one) => ({ ...one, opinions: [] }))))).toEqual(without);
    expect(profile(two(titles.map((one) => ({ ...one, opinions: [said('skip')] }))))).toEqual(without);
  });

  describe.each(['interested', 'not_interested'] as const)('%s and a later play', (opinion) => {
    const answerValue = params[`opinion_${opinion}`];
    const played = (changes: Partial<Item>, rest: Partial<Title> = {}) =>
      title(1, { lastWatched: daysAgo(20), ...changes }, { opinions: [said(opinion, alex.id, 50)], ...rest });
    const stands = { [id(1)]: Math.abs(answerValue) * recencyWeight(answerValue, 50) };
    const held = (entry: Title) => {
      const { exemplars, antiExemplars } = profile(two([entry]));
      return weights(answerValue > 0 ? exemplars : antiExemplars);
    };

    it('takes the value, kind and date of a finished play', () => {
      expect(profile(two([played(watched)])).exemplars).toEqual([
        { titleId: id(1), kind: 'watched', weight: params.film_watched_engagement * recencyWeight(1, 20) },
      ]);
      expect(profile(two([played(watched)])).antiExemplars).toEqual([]);
    });

    it('turns an abandoned play into an anti-exemplar', () => {
      const { exemplars, antiExemplars } = profile(two([played(abandoned)]));
      expect(exemplars).toEqual([]);
      expect(antiExemplars).toEqual([
        { titleId: id(1), kind: 'abandoned', weight: -params.film_abandoned_engagement * recencyWeight(-1, 20) },
      ]);
    });

    it('takes a play dated after today over an answer before it', () => {
      const entry = played({ ...watched, lastWatched: daysAgo(-1) }, { opinions: [said(opinion, alex.id, -0.5)] });
      expect(profile(two([entry])).exemplars.map((one) => one.kind)).toEqual(['watched']);
    });

    it('stands against a play before it, and against an item only opened', () => {
      expect(held(played({ ...watched, lastWatched: daysAgo(80) }))).toEqual(stands);
      expect(held(played({}))).toEqual(stands);
      expect(held(played({ removed: true }))).toEqual(stands);
    });

    it('counts episodes only marked as watched, also once removed, but not an empty bitfield', () => {
      const series = droppedEarly(1);
      const bits = (byte: number) => `${id(1)}:1:10:10:${deflateSync(Buffer.from([byte, 0])).toString('base64')}`;
      const marked = (byte: number, removed: boolean) =>
        played({ stremioType: 'series', watched: bits(byte), removed }, { episodes: series.episodes });
      for (const removed of [false, true]) {
        expect(profile(two([marked(0b111, removed)])).exemplars).toEqual([
          { titleId: id(1), kind: 'in_progress', weight: params.series_in_progress_engagement * recencyWeight(1, 20) },
        ]);
        expect(held(marked(0, removed))).toEqual(stands);
      }
    });

    it('leaves a mark to replace a lower library value', () => {
      const seen = [{ viewerId: alex.id, createdAt: daysAgo(10) }];
      const marked = { titleId: id(1), kind: 'seen_elsewhere', weight: params.seen_elsewhere_engagement * recencyWeight(1, 10) };
      expect(profile(two([played(abandoned, { seen })])).exemplars).toEqual([marked]);
      expect(profile(two([played(watched, { seen })])).exemplars.map((one) => one.kind)).toEqual(['watched']);
      expect(held(played({}, { seen }))).toEqual(stands);
    });

    it('counts the play for a viewer in a confirmed audience only', () => {
      const samOnly = { viewerIds: [sam.id], source: 'manual' as const };
      expect(held(played(watched, { audience: samOnly }))).toEqual(stands);
      expect(held(played(watched, { audience: undefined }))).toEqual(stands);
      expect(held(played(watched, { audience: { ...both, source: 'guess' } }))).toEqual(stands);
      expect(profile(one([played(watched, { audience: undefined })])).exemplars.map((one) => one.kind)).toEqual(['watched']);
    });
  });

  it.each(['favourite', 'liked', 'disliked'] as const)('keeps %s over a later play', (opinion) => {
    const inputs = two([title(1, { ...abandoned, lastWatched: daysAgo(20) }, { opinions: [said(opinion, alex.id, 50)] })]);
    const { exemplars, antiExemplars } = profile(inputs);
    expect([...exemplars, ...antiExemplars].map((one) => one.kind)).toEqual([opinion === 'favourite' ? 'favourite' : 'opinion']);
    expect(antiExemplars).toHaveLength(opinion === 'disliked' ? 1 : 0);
  });
});
