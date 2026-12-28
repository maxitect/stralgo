import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { doneWatching, engagement } from '../engine/engagement.js';
import { externalIdsSchema, resolveTitle } from '../sources/tmdb.js';
import { AIRED, entry, NAME, REST, results, splitStub, videos, WHOLE } from './test-split.js';
import { episodesPast, findRest, findWhole } from './split-series.js';

const request = { apiKey: 'synthetic-key', language: 'en-GB' };
const NOW = new Date('2026-12-28T00:00:00.000Z');
const later = { tmdbId: REST.tmdbId, name: NAME };

describe('findWhole', () => {
  it('finds the one series of the name whose Stremio record holds the episodes after its own', async () => {
    const whole = await findWhole(later, request, splitStub(), NOW);
    expect(whole).toMatchObject({ ...WHOLE, name: NAME, years: { startYear: 2011, endYear: 2023 } });
    expect([...new Set(whole!.episodes.map((episode) => episode.seasonNumber))]).toEqual([1, 2, 3, 4, 5]);
  });

  it('takes none of the same name whose record holds other days', async () => {
    const client = splitStub();
    client.fetchSeriesMeta.mockResolvedValue({ videos: videos.map((video) => ({ ...video, released: video.released.replace('2019', '2018') })) });
    expect(await findWhole(later, request, client, NOW)).toBeUndefined();
  });

  it('takes none where the record stops at the first entry’s seasons', async () => {
    const client = splitStub();
    client.fetchSeriesMeta.mockResolvedValue({ videos: videos.filter((video) => video.season <= 2) });
    expect(await findWhole(later, request, client, NOW)).toBeUndefined();
  });

  it('takes none of another name', async () => {
    const client = splitStub();
    client.searchSeries.mockResolvedValue(results(entry(WHOLE.tmdbId, `${NAME} Nights`)));
    expect(await findWhole(later, request, client, NOW)).toBeUndefined();
    expect(client.fetchSeriesMeta).not.toHaveBeenCalled();
  });

  it('takes none where two of the name have an IMDb id', async () => {
    const client = splitStub();
    client.searchSeries.mockResolvedValue(results(entry(WHOLE.tmdbId), entry(503)));
    client.fetchExternalIds.mockImplementation(async (_type, id) => externalIdsSchema.parse({ id, imdb_id: `tt9000${id}` }));
    expect(await findWhole(later, request, client, NOW)).toBeUndefined();
  });
});

describe('episodesPast', () => {
  const list = (season: number, days: (string | null)[]) => [
    { episodes: days.map((air_date, i) => ({ season_number: season, episode_number: i + 1, air_date })) },
  ];
  const match = (other: ReturnType<typeof list>, last = 2) => episodesPast(last, other, videos, NOW) !== undefined;

  it.each([
    ['the same days', list(1, ['2019-09-13', '2019-09-13']), true],
    ['days beside them', list(1, ['2019-09-12', '2019-09-14']), true],
    ['days two apart', list(1, ['2019-09-11', '2019-09-13']), false],
    ['an episode the record lacks', list(1, ['2019-09-13', '2019-09-13', '2019-09-13']), false],
    ['one still to come, which the record lacks', list(1, ['2019-09-13', '2019-09-13', '2027-01-01']), true],
    ['a single aired episode', list(1, ['2019-09-13']), false],
    ['no days at all', list(1, [null, null]), false],
    ['specials alone', list(0, ['2019-09-13', '2019-09-13']), false],
  ])('%s', (_, other, expected) => {
    expect(match(other)).toBe(expected);
  });

  it('takes none where the first entry has no season to follow', () => {
    expect(match(list(1, AIRED[1]), 0)).toBe(false);
  });
});

describe('a series TMDB splits in two, in the engine', () => {
  const rest = async () => (await findRest({ ...WHOLE, name: NAME }, request, splitStub(), NOW))!;
  const firstEntry = videos.filter((video) => video.season <= 2);
  const episodes = async () =>
    [
      ...firstEntry.map((video) => ({ seasonNumber: video.season, episodeNumber: video.episode, airDate: video.released.slice(0, 10) })),
      ...(await rest()),
    ].map((episode) => ({ ...episode, titleId: WHOLE.imdbId }));

  /** A library item with the episodes of these seasons watched, as Stremio's bitfield holds them. */
  const item = (seasons: number[]) => {
    const bytes = Buffer.alloc(2);
    videos.forEach((video, i) => {
      if (seasons.includes(video.season)) bytes[i >> 3]! |= 1 << (i & 7);
    });
    const last = videos.findLast((video) => seasons.includes(video.season))!;
    const day = new Date(last.released);
    return {
      titleId: WHOLE.imdbId,
      stremioType: 'series',
      removed: false,
      ctime: day,
      mtime: day,
      lastWatched: day,
      timeWatched: 1000,
      timeOffset: 0,
      duration: 3000,
      overallTimeWatched: 30_000,
      timesWatched: 0,
      flaggedWatched: 0,
      videoId: last.id,
      watched: `${last.id}:${videos.indexOf(last) + 1}:${deflateSync(bytes).toString('base64')}`,
    };
  };

  it('has the later seasons, numbered as Stremio numbers them', async () => {
    expect((await rest()).map((episode) => `${episode.seasonNumber}x${episode.episodeNumber}`)).toEqual(
      Object.entries(AIRED)
        .slice(2)
        .flatMap(([season, days]) => days.map((_, i) => `${season}x${i + 1}`)),
    );
  });

  it.each([
    ['the first half alone', [1, 2], 'completed'],
    ['the second alone', [3, 4, 5], 'committed'],
    ['both', [1, 2, 3, 4, 5], 'committed'],
  ])('counts %s', async (_, seasons, kind) => {
    const all = await episodes();
    expect(engagement(item(seasons), [], all, NOW).kind).toBe(kind);
    expect(doneWatching(item(seasons), all, NOW)).toEqual(item(seasons).lastWatched);
  });

  it('does not call it finished part way into the later half', async () => {
    const half = item([3]);
    const first = { ...half, videoId: `${WHOLE.imdbId}:3:1`, lastWatched: NOW, mtime: NOW };
    expect(engagement({ ...first, watched: null }, [], await episodes(), NOW).kind).not.toBe('completed');
    // With the first entry's episodes alone, one later episode passes for the whole series
    const short = (await episodes()).filter((episode) => episode.seasonNumber <= 2);
    expect(engagement(first, [], short, NOW).kind).toBe('committed');
  });
});

describe('a curator’s pick of the later half', () => {
  const resolve = (year: number, client = splitStub()) =>
    resolveTitle({ title: NAME, year, type: 'series' }, request, {
      searchMovies: async () => {
        throw new Error('no film is asked for');
      },
      searchSeries: client.searchSeries,
      fetchExternalIds: client.fetchExternalIds,
      findWhole: (picked) => findWhole(picked, request, client, NOW),
    });

  it('resolves by the name and the later year to the one title', async () => {
    expect(await resolve(2019)).toMatchObject(WHOLE);
  });

  it('stays unresolved where nothing covers it', async () => {
    const client = splitStub();
    client.fetchSeriesMeta.mockResolvedValue({ videos: [] });
    expect(await resolve(2019, client)).toBeUndefined();
  });
});
