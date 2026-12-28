import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { anchorAudience, anchorNeighbours, pickAnchor } from './because.js';
import { eligible } from './eligibility.js';
import { params } from './params.js';
import type { ProfileInputs } from './profile.js';
import { assembleRows, type RowsInput, type RowViewer } from './rows.js';

type Title = ProfileInputs['titles'][number];
type Item = NonNullable<Title['item']>;

const DAY_MS = 86_400_000;
const today = new Date('2026-12-01T09:00:00Z');
const later = (days: number) => new Date(today.getTime() + days * DAY_MS);
const daysAgo = (days: number) => later(-days);
const id = (n: number) => `tt99${String(n).padStart(5, '0')}`;

const alex = { id: 1, slug: 'alex', name: 'Alex' };
const sam = { id: 2, slug: 'sam', name: 'Sam' };

const title = (n: number, changes: Partial<Item> = {}, rest: Partial<Title> = {}): Title => ({
  titleId: id(n),
  item: {
    titleId: id(n),
    stremioType: 'movie',
    removed: false,
    ctime: daysAgo(400),
    mtime: daysAgo(10),
    lastWatched: daysAgo(10),
    timeWatched: 1000,
    timeOffset: 0,
    duration: 1000,
    overallTimeWatched: 0,
    timesWatched: 1,
    flaggedWatched: 1,
    videoId: null,
    watched: null,
    ...changes,
  },
  snapshots: [],
  episodes: [],
  seen: [],
  ...rest,
});

const ago = (days: number, changes: Partial<Item> = {}) => ({
  lastWatched: daysAgo(days),
  mtime: daysAgo(days),
  ...changes,
});
const unfinished = (days: number) => ago(days, { flaggedWatched: 0, timesWatched: 0, timeOffset: 300 });

/** A series with its first ten episodes watched, caught up until the eleventh airs on `nextAir`. */
const airing = (n: number, nextAir: Date) =>
  title(
    n,
    ago(5, {
      stremioType: 'series',
      videoId: `${id(n)}:1:10`,
      flaggedWatched: 0,
      // Anchored on the tenth episode, ten bits set
      watched: `${id(n)}:1:10:10:${deflateSync(Buffer.from([0xff, 0x03])).toString('base64')}`,
    }),
    {
      episodes: Array.from({ length: 12 }, (_, index) => ({
        titleId: id(n),
        seasonNumber: 1,
        episodeNumber: index + 1,
        airDate: index < 10 ? '2020-01-01' : index === 10 ? nextAir.toISOString().slice(0, 10) : '2030-01-01',
      })),
    },
  );

/** A series finished at the end of its third season, which makes it committed. */
const committed = (n: number, days: number) =>
  title(n, ago(days, { stremioType: 'series', videoId: `${id(n)}:3:2` }), {
    episodes: [1, 2].map((episodeNumber) => ({
      titleId: id(n),
      seasonNumber: 3,
      episodeNumber,
      airDate: '2020-01-01',
    })),
  });

const answered = ({ id: viewerId }: typeof alex, opinion: NonNullable<Title['opinions']>[number]['opinion']) => ({
  viewerId,
  opinion,
  updatedAt: daysAgo(1),
});

const anchorId = (titles: Title[], date = today) => pickAnchor(titles, [alex, sam], date)?.titleId;

/** A seeded generator, so that a failing library can be rebuilt. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
}

describe('pickAnchor', () => {
  it('chooses the one qualifying title', () => {
    expect(anchorId([title(1), title(2, unfinished(2))])).toBe(id(1));
  });

  it('takes a title finished 60 days before the date, and not one finished 61 days before', () => {
    expect(anchorId([title(1, ago(params.because_window_days))])).toBe(id(1));
    expect(anchorId([title(1, ago(params.because_window_days + 1))])).toBeUndefined();
  });

  it('never takes a dropped, in-progress, watchlisted or unwatched title', () => {
    const titles = [
      title(1, unfinished(40)),
      title(2, unfinished(2)),
      title(3, ago(5, { flaggedWatched: 0, timesWatched: 0, timeWatched: 0 })),
      title(4, {}, { item: undefined }),
    ];

    for (let day = 0; day < 4; day++) expect(anchorId(titles, later(day))).toBeUndefined();
  });

  it('never takes a title only marked as watched by hand', () => {
    const marked = ago(1, { flaggedWatched: 0, timesWatched: 1, timeWatched: 0 });
    expect(anchorId([title(1, marked)])).toBeUndefined();
    expect(anchorId([title(1, marked), title(2)])).toBe(id(2));
  });

  it('rotates through the three best engaged, then last watched', () => {
    const titles = [
      title(1, ago(20, { timesWatched: 2 })),
      title(2, ago(5)),
      title(3, ago(8)),
      title(4, ago(30)),
      title(5, unfinished(3)),
    ];
    const anchors = [0, 1, 2, 3, 4, 5].map((day) => anchorId(titles, later(day)));

    expect(new Set(anchors)).toEqual(new Set([id(1), id(2), id(3)]));
  });

  const films = [title(1, ago(2)), title(2, ago(3)), title(3, ago(4)), title(4, ago(5))];
  const shows = [committed(11, 2), committed(12, 3), committed(13, 4), committed(14, 5)];
  const isShow = (titleId: string) => shows.some((show) => show.titleId === titleId);
  const days = [0, 1, 2, 3, 4, 5];

  it('gives films and series turns, each its own three best, though the series are better engaged', () => {
    const anchors = days.map((day) => anchorId([...films, ...shows], later(day))!);

    anchors.slice(1).forEach((anchor, day) => expect(isShow(anchor)).not.toBe(isShow(anchors[day]!)));
    expect(anchors.toSorted()).toEqual([1, 2, 3, 11, 12, 13].map(id));
  });

  it('gives each of two films and two series its turn', () => {
    const anchors = days.slice(0, 4).map((day) => anchorId([...films.slice(0, 2), ...shows.slice(0, 2)], later(day))!);

    expect(anchors.toSorted()).toEqual([1, 2, 11, 12].map(id));
  });

  it('never takes a series with no episodes listed', () => {
    const unlisted = { ...committed(11, 2), episodes: [] };

    for (const day of days) expect(anchorId([unlisted], later(day))).toBeUndefined();
  });

  it.each([
    ['films', films],
    ['series', shows],
  ])('rotates over %s alone by the day number', (_, titles) => {
    for (const day of days) {
      const dayNumber = Math.floor(later(day).getTime() / DAY_MS);

      expect(anchorId(titles, later(day))).toBe(titles[dayNumber % params.because_rotation_size]!.titleId);
    }
  });

  it('takes a title with episodes for a series, whatever Stremio calls it', () => {
    const listed = title(5, ago(30), {
      episodes: [{ titleId: id(5), seasonNumber: 1, episodeNumber: 1, airDate: '2020-01-01' }],
    });
    const anchors = days.map((day) => anchorId([...films, listed], later(day)));

    expect(anchors.filter((anchor) => anchor === id(5))).toHaveLength(days.length / 2);
  });

  it('does not repeat when one type runs out, or comes in, overnight', () => {
    for (let offset = 0; offset < 8; offset++) {
      const leaving = committed(11, params.because_window_days - offset);
      const entering = committed(11, -offset);
      for (const [show, others] of [
        [leaving, films.slice(0, 2)],
        [entering, films.slice(0, 2)],
        [title(1, ago(params.because_window_days - offset)), shows.slice(0, 2)],
        [title(1, ago(-offset)), shows.slice(0, 2)],
      ] as const) {
        const titles = [show, ...others.filter(({ titleId }) => titleId !== show.titleId)];
        for (let day = offset - 1; day <= offset + 2; day++) {
          expect(anchorId(titles, later(day + 1))).not.toBe(anchorId(titles, later(day)));
        }
      }
    }
  });

  it('gives consecutive days different anchors, and one date one anchor, for any library', () => {
    const dayOf = (date: Date) => Math.floor(date.getTime() / DAY_MS);
    for (let seed = 1; seed <= 100; seed++) {
      const next = random(seed);
      // Finishes from 85 days back to 14 ahead, so that titles enter and leave the window
      const titles = Array.from({ length: 2 + next(8) }, (_, n) =>
        next(2) ? committed(n, next(100) - 14) : title(n, ago(next(100) - 14, { timesWatched: 1 + next(2) })),
      );
      for (let day = 0; day < 30; day++) {
        const anchor = anchorId(titles, later(day));
        const qualifying = titles.filter(({ item }) => {
          const age = dayOf(later(day + 1)) - dayOf(item!.lastWatched!);
          return age >= 1 && age <= params.because_window_days;
        });

        expect(anchorId([...titles].reverse(), later(day))).toBe(anchor);
        if (qualifying.length >= 2) {
          expect(anchorId(titles, later(day + 1)), `seed ${seed}, day ${day}`).not.toBe(anchor);
        }
      }
    }
  });

  it('does not repeat when a title leaves or enters the window overnight', () => {
    for (let offset = 0; offset < 6; offset++) {
      const leaving = title(1, ago(params.because_window_days - offset, { timesWatched: 2 }));
      const entering = title(2, ago(-offset, { timesWatched: 2 }));
      const titles = [leaving, entering, title(3, ago(2)), title(4, ago(3))];

      expect(anchorId(titles, later(offset + 1))).not.toBe(anchorId(titles, later(offset)));
    }
  });

  it('does not repeat when a new episode unfinishes a series overnight', () => {
    for (let offset = 1; offset < 7; offset++) {
      const series = airing(1, later(offset + 1));
      const titles = [series, title(2, ago(2)), title(3, ago(3))];

      expect(anchorId([series], later(offset))).toBe(id(1));
      expect(anchorId([series], later(offset + 1))).toBeUndefined();
      expect(anchorId(titles, later(offset + 1))).not.toBe(anchorId(titles, later(offset)));
    }
  });

  it('counts a finish from the next day', () => {
    expect(anchorId([title(1, ago(0))])).toBeUndefined();
    expect(anchorId([title(1, ago(0))], later(1))).toBe(id(1));
  });

  it('does not repeat when the next sync adds a finish of the day before', () => {
    for (let offset = 0; offset < 6; offset++) {
      const before = [title(1, ago(2)), title(2, ago(3)), title(3, ago(4))];
      // Finished in the evening of the first day, so only the next morning's library holds it
      const grown = [...before, title(4, ago(-offset, { timesWatched: 2 }))];
      const shown = anchorId(before, later(offset));

      expect(anchorId(grown, later(offset))).toBe(shown);
      expect(anchorId(grown, later(offset + 1))).not.toBe(shown);
    }
  });

  it('takes a title one viewer disliked, and never one that every viewer rejected', () => {
    const disliked = title(1, ago(2, { timesWatched: 2 }), { opinions: [answered(sam, 'disliked')] });
    const rejected = title(2, ago(2, { timesWatched: 2 }), {
      opinions: [answered(alex, 'not_interested'), answered(sam, 'disliked')],
    });
    const anchors = [0, 1, 2, 3].map((day) => anchorId([disliked, rejected, title(3)], later(day)));

    expect(new Set(anchors)).toEqual(new Set([id(1), id(3)]));
    anchors.slice(1).forEach((anchor, day) => expect(anchor).not.toBe(anchors[day]));
    expect(anchorId([rejected])).toBeUndefined();
  });

  it('does not repeat when a rejection arrives between two days', () => {
    for (let offset = 0; offset < 6; offset++) {
      const titles = [1, 2, 3, 4].map((n) => title(n, ago(n + 1)));
      const shown = anchorId(titles, later(offset));
      // An hour after that day's instant, both reject a title it did not show
      const updatedAt = new Date(later(offset).getTime() + 3_600_000);
      for (const rejected of titles.filter(({ titleId }) => titleId !== shown)) {
        const opinions = [alex, sam].map((one) => ({ ...answered(one, 'disliked'), updatedAt }));
        const answeredTitles = titles.map((one) => (one === rejected ? { ...one, opinions } : one));

        expect(anchorId(answeredTitles, later(offset))).toBe(shown);
        expect(anchorId(answeredTitles, later(offset + 1))).not.toBe(shown);
        expect(anchorId(answeredTitles, later(offset + 1))).not.toBe(rejected.titleId);
      }
    }
  });

  it('takes an answer from the first date at or after it, the date being a day at midnight', () => {
    const day = new Date('2026-12-01T00:00:00Z');
    const rejected = (updatedAt: string) =>
      title(1, {}, {
        opinions: [alex, sam].map((one) => ({ ...answered(one, 'disliked'), updatedAt: new Date(updatedAt) })),
      });

    // The evening before, ahead of UTC and behind it
    expect(anchorId([rejected('2026-11-30T19:00:00Z')], day)).toBeUndefined();
    expect(anchorId([rejected('2026-12-01T01:00:00Z')], day)).toBe(id(1));
    expect(anchorId([rejected('2026-12-01T01:00:00Z')], new Date('2026-12-02T00:00:00Z'))).toBeUndefined();
  });

  it('repeats a lone qualifying title', () => {
    expect([0, 1].map((day) => anchorId([title(1)], later(day)))).toEqual([id(1), id(1)]);
  });
});

describe('anchorAudience', () => {
  const served = (rest: Partial<Title>, viewers = [alex, sam]) => anchorAudience(title(1, {}, rest), viewers, today);

  it('is the labelled audience', () => {
    expect(served({ audience: { viewerIds: [alex.id], source: 'manual' } })).toEqual([alex.id]);
    expect(served({ audience: { viewerIds: [sam.id], source: 'auto' } })).toEqual([sam.id]);
  });

  it('is every viewer for an unlabelled or guessed title, as in the profiles', () => {
    expect(served({})).toEqual([alex.id, sam.id]);
    expect(served({ audience: { viewerIds: [alex.id], source: 'guess' } })).toEqual([alex.id, sam.id]);
  });

  it('leaves out a viewer who found the title only fine, disliked it or is not interested', () => {
    expect(served({ opinions: [answered(sam, 'fine')] })).toEqual([alex.id]);
    expect(served({ opinions: [answered(sam, 'disliked')] })).toEqual([alex.id]);
    expect(served({ opinions: [answered(alex, 'not_interested')] })).toEqual([sam.id]);
    for (const opinion of ['favourite', 'loved', 'liked', 'interested', 'skip'] as const) {
      expect(served({ opinions: [answered(sam, opinion)] })).toEqual([alex.id, sam.id]);
    }
  });

  it('keeps a viewer who was not interested and has played the title since', () => {
    // The answer is a day old and the last play ten, then an hour
    const audience = { viewerIds: [alex.id, sam.id], source: 'manual' as const };
    const opinions = [answered(sam, 'not_interested')];
    const playedSince = { lastWatched: new Date(today.getTime() - 3_600_000) };
    const servedAfter = (rest: Partial<Title>) => anchorAudience(title(1, playedSince, rest), [alex, sam], today);

    expect(served({ audience, opinions })).toEqual([alex.id]);
    expect(servedAfter({ audience, opinions })).toEqual([alex.id, sam.id]);
    expect(servedAfter({ audience, opinions: [answered(sam, 'disliked')] })).toEqual([alex.id]);
    // Nobody has confirmed whose play it was
    expect(servedAfter({ opinions })).toEqual([alex.id]);
  });

  it('adds a viewer who marked the title as seen', () => {
    const audience = { viewerIds: [alex.id], source: 'manual' as const };

    expect(served({ audience, seen: [{ viewerId: sam.id, createdAt: today }] })).toEqual([alex.id, sam.id]);
  });

  it('is the only viewer of a household of one', () => {
    expect(served({}, [alex])).toEqual([alex.id]);
  });
});

describe('anchorNeighbours', () => {
  const anchor = { titleId: id(1), vector: [1, 0] };
  const candidate = (n: number, x: number, y: number) => ({ titleId: id(n), vector: [x, y] });
  const pool = [candidate(4, 0, 1), candidate(5, 1, 1), candidate(1, 1, 0), candidate(2, 5, 1), candidate(3, 1, 1)];

  it('lists the closest first, with the similarity, without the anchor', () => {
    const found = anchorNeighbours(anchor, pool);

    expect(found.map(({ titleId }) => titleId)).toEqual([id(2), id(3), id(5), id(4)]);
    expect(found[1]!.similarity).toBeCloseTo(Math.SQRT1_2);
  });
});

/** Cosine similarity to the anchor's vector falls as `angle` grows. */
const at = (angle: number) => [Math.cos(angle), Math.sin(angle)];

describe('the Because You Watched row', () => {
  const anchor = title(900, {}, { vector: at(0) });
  const films = Array.from({ length: 200 }, (_, index) => index + 1);
  /** The later the film, the closer to the anchor and the less to anyone's taste. */
  const viewer = ({ id: viewerId, slug }: typeof alex, over: Record<number, number> = {}): RowViewer => ({
    id: viewerId,
    slug,
    taste: new Map(films.map((n) => [id(n), { taste: over[n] ?? (200 - n) / 200, exemplars: [] }])),
    clusters: { movie: [], series: [], mixed: [] },
    people: new Map(),
  });
  const candidate = (n: number) => ({
    imdbId: id(n),
    type: 'movie' as const,
    releaseDate: '2015-01-01',
    homeReleaseDate: null,
    rating: { averageRating: 8, voteCount: 50_000 },
  });
  const input = (viewers = [alex, sam], over: Partial<RowsInput> = {}): RowsInput => ({
    viewers: viewers.map((one) => viewer(one)),
    candidates: [...films, 900].map(candidate),
    titles: [anchor],
    vectors: new Map([...films.map((n) => [id(n), at((200 - n) / 200)] as const), [id(900), at(0)]]),
    library: new Map([[id(900), 'watched']]),
    dismissals: [],
    seenElsewhere: [],
    never: new Map(),
    opinions: [],
    picks: [],
    recentPicks: [],
    poolMeans: { movie: 6.3 },
    impressions: [],
    ...over,
  });
  const row = (given: RowsInput) => assembleRows(given, today).at(-1)!;
  const ids = (given: RowsInput) => row(given).items.map((item) => item.titleId);

  it.each([
    ['Alex and Sam', [alex, sam], ['for-us', 'for-alex', 'for-sam']],
    ['Alex alone', [alex], ['for-alex']],
  ])('holds the closest unplaced eligible titles, for %s', (_, viewers, keys) => {
    // Two of the closest are also everyone's favourites, so an earlier row takes them
    const liked = [198, 199];
    const given = input(viewers, { viewers: viewers.map((one) => viewer(one, { 198: 2, 199: 2 })) });
    const unwatchable = id(200);
    const candidates = given.candidates.map((one) =>
      one.imdbId === unwatchable ? { ...one, releaseDate: '2027-01-01' } : one,
    );
    const rows = assembleRows({ ...given, candidates }, today);
    const { rowId, items } = rows.at(-1)!;
    const earlier = new Set(rows.slice(0, -1).flatMap((one) => one.items.map((item) => item.titleId)));
    const found = items.map((item) => item.titleId);

    expect(rows.map((one) => one.rowId)).toEqual([
      ...keys.flatMap((key) => [...(key === keys.find((one) => one !== 'for-us') ? ['picks'] : []), `${key}-movie`, `${key}-series`]),
      'because',
    ]);
    expect(rowId).toBe('because');
    expect(found).toHaveLength(params.row_size);
    // An earlier row can explore a close title, so the first is the closest that none holds
    expect(found[0]).toBe(films.map((n) => id(200 - n)).find((titleId) => titleId !== id(0) && !earlier.has(titleId)));
    for (const n of liked) expect(earlier).toContain(id(n));
    expect(found).not.toContain(id(900));
    expect(found.filter((titleId) => earlier.has(titleId))).toEqual([]);
    const context = {
      ...given,
      cooling: new Set<string>(),
      curatorPicks: new Set<string>(),
      viewerIds: viewers.map((one) => one.id),
    };
    for (const titleId of found) {
      expect(eligible(candidates.find((one) => one.imdbId === titleId)!, context, today).eligible).toBe(true);
    }
    const similarities = items.map((item) => item.total);
    expect(similarities).toEqual(similarities.toSorted((a, b) => b - a));
  });

  it('is empty when the earlier rows placed every neighbour', () => {
    const rows = assembleRows(input([alex, sam], { candidates: [1, 2, 3, 900].map(candidate) }), today);

    expect(rows.flatMap((one) => one.items)).toHaveLength(3);
    expect(rows.at(-1)).toEqual({ rowId: 'because', items: [] });
  });

  it('never takes a title with no vector as the anchor', () => {
    // Better engaged than the other, so it would take every other day
    const unembedded = title(901, { timesWatched: 2 });

    for (let day = 0; day < 2; day++) {
      const rows = assembleRows(input([alex, sam], { titles: [unembedded, anchor] }), later(day));

      expect(rows.at(-1)!.items[0]!.exemplars[0]!.titleId).toBe(id(900));
    }
    expect(row(input([alex, sam], { titles: [unembedded] })).items).toEqual([]);
  });

  it('points every title at the anchor, with the similarity as its score', () => {
    for (const item of row(input()).items) {
      expect(item.exemplars).toEqual([{ titleId: id(900), share: item.total }]);
      expect(item.breakdown).toEqual({ taste: item.total, quality: 0, freshness: 0, intent: 0, curator: 0, people: 0, concept: 0, learned: 0, decay: 0 });
    }
    expect(row(input()).items[0]!.total).toBeCloseTo(Math.cos(0));
  });

  it('applies the dismissals of the viewers in the audience of the anchor', () => {
    const dismissals = [{ titleId: id(200), viewerId: sam.id }];
    // Alex's own row would otherwise take the title that Sam's dismissal leaves free
    const without = [alex, sam].map((one) => viewer(one, { 200: -1 }));
    const forAlex = { ...anchor, audience: { viewerIds: [alex.id], source: 'manual' as const } };

    expect(ids(input([alex, sam], { viewers: without, dismissals }))).not.toContain(id(200));
    expect(ids(input([alex, sam], { viewers: without, dismissals, titles: [forAlex] }))).toContain(id(200));
  });

  const jo = { id: 3, slug: 'jo', name: 'Jo' };

  it.each([
    ['one viewer, where it says nothing', [alex], [alex.id], true],
    ['two viewers and an anchor of one', [alex, sam], [alex.id], false],
    ['two viewers and an anchor of both', [alex, sam], [alex.id, sam.id], false],
    ['three viewers and an anchor of one', [alex, sam, jo], [jo.id], false],
    ['three viewers and an anchor of two', [alex, sam, jo], [alex.id, sam.id], false],
  ])('takes "not for us" out of the row with %s', (_, household, audience, kept) => {
    const viewers = household.map((one) => viewer(one));
    const titles = [{ ...anchor, audience: { viewerIds: audience, source: 'manual' as const } }];
    const library: RowsInput['library'] = new Map([[id(900), 'watched']]);
    const given = input(household, { viewers, titles, library });
    // The closest title that no earlier row has taken
    const closest = ids(given)[0]!;
    const dismissals = [{ titleId: closest, viewerId: null }];

    expect(ids({ ...given, dismissals }).includes(closest)).toBe(kept);
  });

  it('brings the scarcer type into the top, each type in similarity order', () => {
    const series = Array.from({ length: 100 }, (_, index) => 301 + index);
    const movies = films.slice(0, 100);
    const given = input([alex], {
      viewers: [
        {
          ...viewer(alex),
          taste: new Map([...movies, ...series].map((n) => [id(n), { taste: (500 - n) / 500, exemplars: [] }])),
        },
      ],
      candidates: [...movies, ...series, 900].map((n) => ({ ...candidate(n), type: n > 300 && n < 900 ? 'series' : 'movie' })),
      // Every series is further from the anchor than every film
      vectors: new Map([...movies, ...series].map((n) => [id(n), at(n / 500)])),
      poolMeans: { movie: 6.3, series: 7 },
    });
    const { items } = row(given);
    const isSeries = (item: (typeof items)[number]) => Number(item.titleId.slice(4)) > 300;

    expect(items).toHaveLength(params.row_size);
    expect(items.slice(0, params.cap_top_n).filter(isSeries)).toHaveLength(params.type_floor);
    for (const wanted of [true, false]) {
      const totals = items.filter((item) => isSeries(item) === wanted).map((item) => item.total);
      expect(totals).toEqual(totals.toSorted((a, b) => b - a));
    }
  });

  it('serves only the viewers who did not reject the anchor', () => {
    const dismissals = [{ titleId: id(200), viewerId: sam.id }];
    const without = [alex, sam].map((one) => viewer(one, { 200: -1 }));
    const titles = [{ ...anchor, opinions: [answered(sam, 'disliked')] }];

    expect(ids(input([alex, sam], { viewers: without, dismissals, titles }))).toContain(id(200));
  });

  it('is empty when every viewer has rejected the anchor since the date', () => {
    const updatedAt = later(1);
    const opinions = [alex, sam].map((one) => ({ ...answered(one, 'disliked'), updatedAt }));

    expect(row(input([alex, sam], { titles: [{ ...anchor, opinions }] })).items).toEqual([]);
  });

  it('counts the watchlist cap', () => {
    const library = new Map([[id(900), 'watched' as const], ...[196, 197, 198].map((n) => [id(n), 'watchlist' as const] as const)]);
    const viewers = [viewer(alex, { 196: -1, 197: -1, 198: -1 })];

    const found = ids(input([alex], { library, viewers }));

    expect(found.filter((titleId) => library.get(titleId) === 'watchlist')).toHaveLength(params.watchlist_cap);
  });

  it('is empty with nothing finished in the window, and leaves the other rows as they were', () => {
    const five = [1, 2, 3, 4, 5];
    const tastes = new Map(five.map((n) => [id(n), { taste: 1, exemplars: [] }]));
    const rows = assembleRows(
      input([alex, sam], {
        viewers: [alex, sam].map(({ id: viewerId, slug }) => ({ id: viewerId, slug, taste: tastes, clusters: { movie: [], series: [], mixed: [] }, people: new Map() })),
        candidates: [...five, 6, 7, 8].map(candidate),
        titles: [title(900, ago(params.because_window_days + 1), { vector: at(0) })],
        library: new Map(five.map((n) => [id(n), 'watchlist' as const])),
        // As that fixture has it: no vectors, so no re-rank
        vectors: new Map(),
      }),
      today,
    );

    // The rows of this pool before the step, as the watchlist cap test of the other rows has them
    expect(Object.fromEntries(rows.map((one) => [one.rowId, one.items.map((item) => item.titleId)]))).toEqual({
      'for-us-movie': [1, 2, 6, 7, 8].map(id),
      'for-us-series': [],
      picks: [],
      'for-alex-movie': [3, 4].map(id),
      'for-alex-series': [],
      'for-sam-movie': [5].map(id),
      'for-sam-series': [],
      because: [],
    });
  });
});

describe('a `never` in Because You Watched', () => {
  const anchor = title(900, {}, { vector: at(0) });
  const viewer = ({ id: viewerId, slug }: typeof alex): RowViewer => ({
    id: viewerId,
    slug,
    // Nothing to anyone's taste, and too few rows to hold them all
    taste: new Map(),
    clusters: { movie: [], series: [], mixed: [] },
    people: new Map(),
  });
  const given = (viewers: (typeof alex)[], never: RowsInput['never']): RowsInput => ({
    viewers: viewers.map(viewer),
    candidates: [...Array.from({ length: 200 }, (_, index) => index + 1), 900].map((n) => ({
      imdbId: id(n),
      type: 'movie' as const,
      releaseDate: '2015-01-01',
      homeReleaseDate: null,
      rating: { averageRating: 8, voteCount: 50_000 },
    })),
    titles: [anchor],
    vectors: new Map([
      ...Array.from({ length: 200 }, (_, index) => [id(index + 1), at((200 - index) / 200)] as const),
      [id(900), at(0)],
    ]),
    library: new Map([[id(900), 'watched']]),
    dismissals: [],
    seenElsewhere: [],
    never,
    opinions: [],
    picks: [],
    recentPicks: [],
    poolMeans: { movie: 6.3 },
    impressions: [],
  });
  const ids = (rows: ReturnType<typeof assembleRows>) => rows.at(-1)!.items.map((item) => item.titleId);
  it('holds for any viewer’s, whomever the anchor serves, and with one viewer', () => {
    const forAlex = { ...anchor, audience: { viewerIds: [alex.id], source: 'manual' as const } };
    const both = given([alex, sam], new Map());
    // The closest title that no earlier row holds
    const closest = ids(assembleRows({ ...both, titles: [forAlex] }, today))[0]!;
    const refused = { ...both, never: new Map([[sam.id, new Set([closest])]]) };
    expect(ids(assembleRows({ ...refused, titles: [forAlex] }, today))).not.toContain(closest);
    expect(ids(assembleRows(refused, today))).not.toContain(closest);
    const alone = given([alex], new Map());
    const own = ids(assembleRows(alone, today))[0]!;
    expect(ids(assembleRows({ ...alone, never: new Map([[alex.id, new Set([own])]]) }, today))).not.toContain(own);
  });
});
