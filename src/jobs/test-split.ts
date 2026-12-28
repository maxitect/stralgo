import { vi } from 'vitest';
import type { fetchSeriesMeta } from '../sources/stremio.js';
import { externalIdsSchema, seasonListSchema, seasonSchema, seriesPageSchema } from '../sources/tmdb.js';

// A synthetic revived series: TMDB keeps two entries, IMDb and Stremio one

export const WHOLE = { tmdbId: 501, imdbId: 'tt9000501' };
export const REST = { tmdbId: 502 };
export const NAME = 'Tower Court';

/** Season by season, as the one series numbers them, with each episode's day. */
export const AIRED = {
  1: ['2011-10-31', '2011-11-01', '2011-11-02'],
  2: ['2013-08-20', '2013-08-27'],
  3: ['2019-09-13', '2019-09-13'],
  4: ['2022-03-18', '2022-03-18'],
  5: ['2023-09-07', '2023-09-07'],
};

const season = (number: number, days: string[]) =>
  seasonSchema.parse({ episodes: days.map((air_date, i) => ({ season_number: number, episode_number: i + 1, air_date })) });

const SEASONS: Record<number, ReturnType<typeof season>[]> = {
  [WHOLE.tmdbId]: [season(1, AIRED[1]), season(2, AIRED[2])],
  [REST.tmdbId]: [season(1, AIRED[3]), season(2, AIRED[4]), season(3, AIRED[5])],
};

export const videos = Object.entries(AIRED).flatMap(([number, days]) =>
  days.map((day, i) => ({
    id: `${WHOLE.imdbId}:${number}:${i + 1}`,
    season: Number(number),
    episode: i + 1,
    released: `${day}T00:00:00.000Z`,
  })),
);

export const entry = (id: number, name = NAME, first = '2011-10-31') => ({ id, name, first_air_date: first, popularity: 1 });

export const results = (...found: object[]) =>
  seriesPageSchema.parse({ page: 1, total_pages: 1, total_results: found.length, results: found });

export const splitStub = () => ({
  searchSeries: vi.fn(async () => results(entry(REST.tmdbId, NAME, '2019-09-13'), entry(WHOLE.tmdbId))),
  fetchExternalIds: vi.fn(async (_type: string, id: number) =>
    externalIdsSchema.parse({ id, imdb_id: id === WHOLE.tmdbId ? WHOLE.imdbId : '' }),
  ),
  fetchSeasonList: vi.fn(async (id: number) =>
    seasonListSchema.parse({ seasons: (SEASONS[id] ?? []).map(({ episodes }) => ({ season_number: episodes[0]!.season_number })) }),
  ),
  fetchSeasons: vi.fn(async (id: number) => SEASONS[id] ?? []),
  fetchSeriesMeta: vi.fn<typeof fetchSeriesMeta>(async () => ({ releaseInfo: '2011–2023', videos })),
});
