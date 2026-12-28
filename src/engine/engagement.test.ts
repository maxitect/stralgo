import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { loadLibraryRows } from '../test-library.js';
import { engagement, engagementAgeDays, isMarked, recencyWeight } from './engagement.js';
import { params } from './params.js';

type Item = Parameters<typeof engagement>[0];
type Episode = Parameters<typeof engagement>[2][number];

const fixture = JSON.parse(readFileSync('fixtures/engine/engagement.json', 'utf8')) as {
  today: string;
  films: Record<string, string>;
  series: Record<string, { id: string; seasons: number[]; earlierLastWatched?: string }>;
};
const today = new Date(fixture.today);
const library = new Map(loadLibraryRows('fixtures/stremio/library.json').map((row) => [row.titleId, row as Item]));

const daysAgo = (days: number) => new Date(today.getTime() - days * 86_400_000);

const episodesOf = (titleId: string, seasons: number[], airDate: string | null = '2020-01-01'): Episode[] =>
  seasons.flatMap((count, season) =>
    Array.from({ length: count }, (_, episode) => ({
      titleId,
      seasonNumber: season + 1,
      episodeNumber: episode + 1,
      airDate,
    })),
  );

const item = (changes: Partial<Item> = {}): Item => ({
  titleId: 'tt9900500',
  stremioType: 'movie',
  removed: false,
  ctime: daysAgo(100),
  mtime: daysAgo(30),
  lastWatched: daysAgo(30),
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

/** A bitfield marking the first `count` videos of `episodes`, anchored on the last of them. */
const bitfield = (episodes: Episode[], count: number) => {
  const bytes = Buffer.alloc(Math.ceil(episodes.length / 8));
  for (let bit = 0; bit < count; bit++) bytes[bit >> 3]! |= 1 << (bit & 7);
  const anchor = episodes[Math.max(count, 1) - 1]!;
  const id = `${anchor.titleId}:${anchor.seasonNumber}:${anchor.episodeNumber}`;
  return `${id}:${Math.max(count, 1)}:${deflateSync(bytes).toString('base64')}`;
};

/** A series watched up to the `count`th episode. */
const seriesAt = (episodes: Episode[], count: number, changes: Partial<Item> = {}): Item => {
  const last = episodes[count - 1]!;
  return item({
    stremioType: 'series',
    timeWatched: 100,
    videoId: `tt9900500:${last.seasonNumber}:${last.episodeNumber}`,
    watched: bitfield(episodes, count),
    ...changes,
  });
};

const film = (ratio: number, days: number) =>
  item({ timeOffset: ratio * 1000, timeWatched: ratio * 1000, lastWatched: daysAgo(days) });

// Stopped near the start after more than a look: a fifth of it played
const sampledFilm = (days: number) => item({ timeOffset: 50, timeWatched: 200, lastWatched: daysAgo(days) });

describe('film kinds', () => {
  it.each([
    ['rewatched', 1],
    ['watched', 0.9],
    ['in_progress', 0],
    ['abandoned', -0.6],
    ['sampled', -0.3],
    ['watchlist', 0.4],
    ['unfinished', 0],
  ])('%s', (kind, value) => {
    expect(engagement(library.get(fixture.films[kind]!)!, [], [], today)).toEqual({ kind, value });
  });
});

describe('series kinds', () => {
  it.each([
    ['committed', 1],
    ['completed', 0.9],
    ['in_progress', 0.4],
    ['dropped_early', -0.7],
    ['drifted', 0.1],
    ['watchlist', 0.4],
    ['rewatched', 1],
  ])('%s', (kind, value) => {
    const { id, seasons, earlierLastWatched } = fixture.series[kind]!;
    const current = library.get(id)!;
    const snapshots = earlierLastWatched ? [{ ...current, lastWatched: new Date(earlierLastWatched) }] : [];
    const result = engagement(current, snapshots, episodesOf(id, seasons), today);
    expect(result.kind).toBe(kind);
    expect(result.value).toBeCloseTo(value);
  });
});

describe('film boundaries', () => {
  const kind = (input: Item) => engagement(input, [], [], today).kind;

  it.each([
    [0.8, 'watched'],
    [0.79, 'unfinished'],
    [0.5, 'unfinished'],
    [0.49, 'abandoned'],
    [0.1, 'abandoned'],
    [0.099, 'watchlist'],
  ])('a stale film at c = %s is %s', (ratio, expected) => {
    expect(kind(film(ratio, 30))).toBe(expected);
  });

  it('is sampled at a position under a tenth once more than a look was played', () => {
    expect(kind(sampledFilm(30))).toBe('sampled');
  });

  it('is in progress at exactly film_stale_days and stale after it', () => {
    expect(kind(film(0.3, params.film_stale_days))).toBe('in_progress');
    expect(kind(film(0.3, params.film_stale_days + 0.001))).toBe('abandoned');
  });

  it('is a rewatch from film_rewatch_times', () => {
    expect(kind(item({ flaggedWatched: 1, timesWatched: 1 }))).toBe('watched');
    expect(kind(item({ flaggedWatched: 1, timesWatched: 2 }))).toBe('rewatched');
  });

  it('is unfinished when played and stale with no position kept', () => {
    expect(kind(item({ timeWatched: 500 }))).toBe('unfinished');
  });

  it('is not on the watchlist once removed without a play', () => {
    expect(engagement(item({ removed: true }), [], [], today)).toEqual({ kind: 'in_progress', value: 0 });
  });
});

describe('series boundaries', () => {
  const ten = episodesOf('tt9900500', [10]);
  const run = (input: Item, episodes: Episode[] = ten, snapshots: Item[] = []) =>
    engagement(input, snapshots, episodes, today);

  it('is in progress at exactly series_stale_days and stale after it', () => {
    const at = (days: number) => run(seriesAt(ten, 2, { lastWatched: daysAgo(days) })).kind;
    expect(at(params.series_stale_days)).toBe('in_progress');
    expect(at(params.series_stale_days + 0.001)).toBe('dropped_early');
  });

  it('is dropped early at S1E3 and drifted at S1E4', () => {
    expect(run(seriesAt(ten, 3)).kind).toBe('dropped_early');
    expect(run(seriesAt(ten, 4)).kind).toBe('drifted');
  });

  it('is dropped early only with six or more aired episodes', () => {
    const five = episodesOf('tt9900500', [5]);
    const six = episodesOf('tt9900500', [6]);
    expect(run(seriesAt(five, 2), five).kind).toBe('drifted');
    expect(run(seriesAt(six, 2), six).kind).toBe('dropped_early');
  });

  it('does not count unaired episodes, whether dated ahead or undated', () => {
    const aired = episodesOf('tt9900500', [4]);
    const later = (airDate: string | null) =>
      episodesOf('tt9900500', [4, 4], airDate).filter((episode) => episode.seasonNumber === 2);
    for (const unaired of [later('2027-03-01'), later(null)]) {
      expect(run(seriesAt(aired, 4), [...aired, ...unaired]).kind).toBe('completed');
    }
  });

  it('leaves specials out of the depth', () => {
    const special = { titleId: 'tt9900500', seasonNumber: 0, episodeNumber: 1, airDate: '2020-01-01' };
    const all = [special, ...ten];
    // Bit 0 is the special, left unwatched
    const bits = Buffer.from([0b0001_1110, 0]);
    const watched = `tt9900500:1:4:5:${deflateSync(bits).toString('base64')}`;
    const result = run(seriesAt(ten, 4, { watched }), all);
    expect(result).toEqual({ kind: 'drifted', value: expect.closeTo(0) });
    expect(run(seriesAt(ten, 10), all).kind).toBe('completed');
  });

  it.each([
    [2, 'completed'],
    [3, 'committed'],
  ])('with %s seasons is %s', (count, expected) => {
    const episodes = episodesOf('tt9900500', Array<number>(count).fill(3));
    expect(run(seriesAt(episodes, episodes.length), episodes).kind).toBe(expected);
  });

  it('is completed on a season finale even with gaps', () => {
    const two = episodesOf('tt9900500', [6, 6]);
    const input = seriesAt(two, 2, { videoId: 'tt9900500:1:6' });
    expect(run(input, two).kind).toBe('completed');
  });

  it.each([
    [1, 20, -0.3],
    [19, 20, 0.5],
  ])('clamps drifted at %s of %s episodes', (count, total, value) => {
    const episodes = episodesOf('tt9900500', [total]);
    const input = seriesAt(episodes, count, { videoId: 'tt9900500:1:5' });
    expect(run(input, episodes)).toEqual({ kind: 'drifted', value: expect.closeTo(value) });
  });

  it('is rewatched only when a finished state is played again more than a year on', () => {
    const current = seriesAt(ten, 10, { lastWatched: daysAgo(10) });
    const earlier = (count: number, gap: number) => seriesAt(ten, count, { lastWatched: daysAgo(10 + gap) });
    const kind = (snapshot: Item) => run(current, ten, [snapshot]).kind;
    expect(kind(earlier(10, 366))).toBe('rewatched');
    expect(kind(earlier(10, 365))).toBe('completed');
    expect(kind(earlier(2, 400))).toBe('completed');
  });

  it('is rewatched when a finished series returns with a new season after a year', () => {
    const aired = (season: number, days: number) =>
      episodesOf('tt9900500', [6, 6], daysAgo(days).toISOString().slice(0, 10)).filter((e) => e.seasonNumber === season);
    const episodes = [...aired(1, 800), ...aired(2, 60)];
    const finished = seriesAt(episodes, 6, { lastWatched: daysAgo(700) });
    expect(run(seriesAt(episodes, 7, { lastWatched: daysAgo(1) }), episodes, [finished]).kind).toBe('rewatched');
  });

  it('is not rewatched when it was only caught up part way through a season', () => {
    const episodes = ten.map((e) => ({ ...e, airDate: e.episodeNumber <= 5 ? '2020-01-01' : '2025-10-01' }));
    const caughtUp = seriesAt(episodes, 5, { lastWatched: new Date('2025-09-20T20:00:00Z') });
    const resumed = seriesAt(episodes, 6, { lastWatched: daysAgo(1) });
    expect(run(resumed, episodes, [caughtUp]).kind).toBe('in_progress');
  });

  it('is not rewatched on a change of mtime alone', () => {
    const at = (days: number) => seriesAt(ten, 10, { lastWatched: null, mtime: daysAgo(days) });
    expect(run(at(1), ten, [at(500)]).kind).toBe('completed');
  });

  it('counts a series marked watched by hand as played', () => {
    const input = seriesAt(ten, 10, { timeWatched: 0, videoId: null });
    expect(run(input).kind).toBe('completed');
  });

  describe('with a bitfield anchored on an episode TMDB does not list', () => {
    const anchored = (videoId: string | null, anchor = 'tt9900500:4:1') =>
      seriesAt(ten, 1, { videoId, watched: `${anchor}:40:${deflateSync(Buffer.from([1])).toString('base64')}` });

    it.each([
      ['tt9900500:1:5', 'drifted', 0.1],
      ['tt9900500:1:10', 'completed', 0.9],
      // A last episode TMDB does not list either still bounds the count by its position
      ['tt9900500:1:99', 'completed', 0.9],
      ['tt9900500:2:1', 'completed', 0.9],
      ['tt9900500:0:3', 'drifted', -0.3],
      [null, 'drifted', -0.3],
    ])('counts the aired episodes up to %s', (videoId, kind, value) => {
      expect(run(anchored(videoId))).toEqual({ kind, value: expect.closeTo(value) });
    });

    it('counts no unaired episode', () => {
      const later = episodesOf('tt9900500', [10, 2], '2027-03-01').filter((e) => e.seasonNumber === 2);
      expect(run(anchored('tt9900500:2:2'), [...ten, ...later]).kind).toBe('completed');
      expect(run(anchored('tt9900500:1:5'), [...ten, ...later])).toEqual({ kind: 'drifted', value: expect.closeTo(0.1) });
    });

    it('counts nothing from an empty bitfield', () => {
      expect(run(anchored('tt9900500:1:5', 'undefined'))).toEqual({ kind: 'drifted', value: expect.closeTo(-0.3) });
    });
  });

  it('counts nothing watched from an unreadable bitfield', () => {
    expect(run(seriesAt(ten, 5, { watched: 'nonsense' })).kind).toBe('drifted');
  });
});

describe('marked as watched by hand', () => {
  const ten = episodesOf('tt9900500', [10]);
  // What stremio-core writes: a count, the day of the mark and no position
  const marked = (changes: Partial<Item> = {}) => item({ timesWatched: 1, lastWatched: daysAgo(0), ...changes });
  const markedSeries = (changes: Partial<Item> = {}) => marked({ stremioType: 'series', ...changes });
  const later = (days: number) => new Date(today.getTime() + days * 86_400_000);
  const unmarkedEpisodes = seriesAt(ten, 1, {
    timesWatched: 1,
    videoId: 'tt9900500:1:2',
    watched: `undefined:0:${deflateSync(Buffer.from([0, 0])).toString('base64')}`,
  });

  it.each([
    ['a film', marked(), [], 'watched', 0.9],
    ['a film never in the library', marked({ removed: true }), [], 'watched', 0.9],
    ['a film stopped near the start before', marked({ timeWatched: 50, overallTimeWatched: 50 }), [], 'watched', 0.9],
    ['a whole series', markedSeries(), ten, 'completed', 0.9],
    ['a series with no episodes listed', markedSeries(), [], 'completed', 0.9],
    ['a series sampled before', markedSeries({ timeWatched: 50, videoId: 'tt9900500:1:1' }), ten, 'completed', 0.9],
    ['a long series', markedSeries(), episodesOf('tt9900500', [8, 8, 8]), 'committed', 1],
  ])('counts %s 3 and 40 days later and a year on', (_, mark, episodes, kind, value) => {
    for (const days of [3, 40, 400]) {
      expect(engagement(mark, [mark], episodes, later(days))).toEqual({ kind, value });
    }
  });

  it('counts no season that aired after the mark', () => {
    const episodes = [...episodesOf('tt9900500', [8, 8]), ...episodesOf('tt9900500', [0, 0, 8], '2027-01-01')];
    expect(engagement(markedSeries(), [], episodes, later(100)).kind).toBe('completed');
  });

  it('ages from the mark, and as seen a half-life before it', () => {
    for (const mark of [marked(), markedSeries()]) {
      expect(engagementAgeDays(mark, 'watched', later(3))).toBe(params.marked_age_days + 3);
    }
    expect(engagementAgeDays(item({ flaggedWatched: 1, timesWatched: 1 }), 'watched', today)).toBe(30);
  });

  it('keeps a marked series positive once episodes of it are played again', () => {
    const mark = markedSeries({ lastWatched: daysAgo(100), mtime: daysAgo(100) });
    const replay = seriesAt(ten, 1, { timesWatched: 1, timeOffset: 10, lastWatched: daysAgo(40) });
    expect(engagement(replay, [mark, replay], ten, today)).toEqual({ kind: 'completed', value: 0.9 });
    expect(engagementAgeDays(replay, 'completed', today)).toBe(40);
  });

  it('sees a mark by a count that rose with no play, on a series with episodes marked before', () => {
    const before = seriesAt(ten, 2, { mtime: daysAgo(10) });
    const mark = { ...before, timesWatched: 1, lastWatched: daysAgo(0), mtime: daysAgo(0) };
    for (const days of [3, 40, 400]) {
      expect(engagement(mark, [before, mark], ten, later(days))).toEqual({ kind: 'completed', value: 0.9 });
    }
    expect(engagementAgeDays(mark, 'completed', later(3), [before, mark])).toBe(params.marked_age_days + 3);
    // The same count after a play
    const play = { ...mark, overallTimeWatched: 900 };
    expect(isMarked(play, [before, play])).toBe(false);
    expect(engagement(play, [before, play], ten, later(40)).kind).toBe('dropped_early');
  });

  it('forgets a mark that was taken back', () => {
    const mark = markedSeries({ mtime: daysAgo(200) });
    const unmarked = markedSeries({ timesWatched: 0, mtime: daysAgo(150) });
    const replay = seriesAt(ten, 1, { timesWatched: 1, flaggedWatched: 1, lastWatched: daysAgo(40) });
    expect(engagement(replay, [mark, unmarked, replay], ten, today).kind).toBe('dropped_early');
  });

  it.each([
    ['a sampled film', sampledFilm(30)],
    ['an abandoned film', film(0.3, 30)],
    ['a film played to the end', item({ timesWatched: 1, flaggedWatched: 1, timeWatched: 900 })],
    ['a series dropped early', seriesAt(ten, 2)],
    // Its first episode played to the end, and the second begun
    ['a series with episodes played', seriesAt(ten, 1, { timesWatched: 1 })],
    ['a series whose played episodes were then unmarked', unmarkedEpisodes],
    ['a played series with an unreadable bitfield', seriesAt(ten, 1, { timesWatched: 1, timeOffset: 0, watched: 'unreadable' })],
  ])('takes no mark from %s', (_, played) => {
    expect(isMarked(played)).toBe(false);
  });

  it('keeps the kinds of dropped, sampled and abandoned titles', () => {
    expect(engagement(sampledFilm(30), [], [], today).kind).toBe('sampled');
    expect(engagement(film(0.3, 30), [], [], today).kind).toBe('abandoned');
    expect(engagement(seriesAt(ten, 2), [], ten, today).kind).toBe('dropped_early');
    expect(engagement(seriesAt(ten, 1, { timesWatched: 1 }), [], ten, today).kind).toBe('dropped_early');
    expect(engagement(unmarkedEpisodes, [unmarkedEpisodes], ten, today).kind).toBe('dropped_early');
  });
});

describe('every input', () => {
  const kinds = [
    'rewatched',
    'watched',
    'in_progress',
    'abandoned',
    'sampled',
    'watchlist',
    'looked',
    'unfinished',
    'committed',
    'completed',
    'dropped_early',
    'drifted',
  ];

  it('gives a value in [-1, 1] and a known kind', () => {
    let seed = 1;
    const next = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    const pick = <T>(...values: T[]) => values[next(values.length)]!;

    for (let run = 0; run < 2000; run++) {
      const episodes = episodesOf(
        'tt9900500',
        Array.from({ length: next(5) }, () => 1 + next(8)),
        pick('2020-01-01', '2030-01-01', null),
      );
      const random = (): Item =>
        item({
          stremioType: pick('movie', 'series'),
          removed: pick(true, false),
          ctime: pick(null, daysAgo(next(900))),
          lastWatched: pick(null, daysAgo(next(900) - 30)),
          timeWatched: pick(0, next(5000)),
          timeOffset: pick(0, next(1500)),
          duration: pick(0, 1000),
          timesWatched: pick(0, next(5)),
          flaggedWatched: pick(0, next(3)),
          videoId: pick(null, 'tt9900500', `tt9900500:${next(6)}:${next(10)}`),
          watched: pick(
            null,
            'rubbish',
            'undefined:1:eJwDAAAAAAE=',
            episodes.length ? bitfield(episodes, next(episodes.length + 1)) : null,
          ),
        });
      const current = random();
      const result = engagement(current, [random(), random()], episodes, today);
      expect(result.value).toBeGreaterThanOrEqual(-1);
      expect(result.value).toBeLessThanOrEqual(1);
      expect(kinds).toContain(result.kind);
      expect(engagementAgeDays(current, result.kind, today)).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('recencyWeight', () => {
  const half = params.positive_half_life_days;

  it('halves a liking every half-life', () => {
    expect(recencyWeight(0.9, 0)).toBe(1);
    expect(recencyWeight(0.9, half)).toBe(0.5);
  });

  it('holds a dislike for a year, then decays it from day 365', () => {
    expect(recencyWeight(-0.6, 365)).toBe(1);
    expect(recencyWeight(-0.6, 366)).toBeLessThan(1);
    expect(recencyWeight(-0.6, 365 + half)).toBe(0.5);
  });

  it.each([1, -1])('never rises with age (engagement %s)', (value) => {
    for (let age = 0; age < 2000; age++) {
      expect(recencyWeight(value, age + 1)).toBeLessThanOrEqual(recencyWeight(value, age));
    }
  });

  it('ages a watchlist title from the day it was added', () => {
    const added = item({ ctime: daysAgo(200), lastWatched: daysAgo(100) });
    expect(engagementAgeDays(added, 'watchlist', today)).toBe(200);
    expect(engagementAgeDays(added, 'watched', today)).toBe(100);
  });
});
