import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

const API_URL = 'https://api.themoviedb.org/3';
const TIMEOUT_MS = 30_000;
const ATTEMPTS = 5;

/** TMDB writes an unknown date as `""`, or leaves it out. */
const date = z
  .union([z.literal(''), z.iso.date()])
  .nullish()
  .transform((value) => value || null);

const id = z.number().int().positive();
const count = z.number().int().nonnegative();
const named = z.object({ id, name: z.string() });
// A person as a title's credits name them: their portrait comes with them
const credited = { id, name: z.string(), profile_path: z.string().nullish() };

export const findSchema = z.object({
  movie_results: z.array(z.object({ id })),
  tv_results: z.array(z.object({ id })),
  tv_episode_results: z.array(z.object({ id, show_id: id })),
});

// SPEC §4.1: on the details of films and series alike, without an appended request
const companies = z.array(named);
const popularity = z.number().nonnegative();

const detailsShape = {
  id,
  original_language: z.string(),
  origin_country: z.array(z.string()),
  overview: z.string().nullable(),
  tagline: z.string().nullable(),
  genres: z.array(named),
  vote_average: z.number(),
  vote_count: count,
  popularity: popularity.optional(),
  production_companies: companies,
  external_ids: z.object({ imdb_id: z.string().nullable() }),
};

export const releaseDatesSchema = z.object({
  results: z.array(
    z.object({
      iso_3166_1: z.string(),
      // Release types: 1 premiere, 2 limited, 3 theatrical, 4 digital, 5 physical, 6 TV
      release_dates: z.array(
        z.object({ type: z.number().int().min(1).max(6), release_date: z.iso.datetime({ offset: true }) }),
      ),
    }),
  ),
});

const HOME_RELEASE_TYPES = [4, 5, 6];

/** The earliest digital, physical or TV release in each country that has one, as `YYYY-MM-DD` (SPEC §6.1). */
export function homeReleases({ results }: z.output<typeof releaseDatesSchema>) {
  const earliest = new Map<string, string>();
  for (const { iso_3166_1: countryCode, release_dates } of results) {
    if (!/^[A-Z]{2}$/.test(countryCode)) continue;
    for (const { type, release_date } of release_dates) {
      const releasedOn = release_date.slice(0, 10);
      if (HOME_RELEASE_TYPES.includes(type) && !(releasedOn >= earliest.get(countryCode)!)) earliest.set(countryCode, releasedOn);
    }
  }
  return [...earliest].map(([countryCode, releasedOn]) => ({ countryCode, releasedOn }));
}

/** The earliest of them in any of the regions. */
export const homeReleaseDate = (releases: ReturnType<typeof homeReleases>, regions: readonly string[]): string | null =>
  releases.flatMap(({ countryCode, releasedOn }) => (regions.includes(countryCode) ? [releasedOn] : [])).sort()[0] ?? null;

export const movieSchema = z.object({
  ...detailsShape,
  title: z.string(),
  release_date: date,
  runtime: count.nullable(),
  keywords: z.object({ keywords: z.array(named) }),
  credits: z.object({
    cast: z.array(z.object({ ...credited, order: count })),
    crew: z.array(z.object({ ...credited, job: z.string() })),
  }),
  release_dates: releaseDatesSchema,
  belongs_to_collection: named.nullable(),
});

export const seriesSchema = z.object({
  ...detailsShape,
  name: z.string(),
  first_air_date: date,
  // Usually empty: the last episode's runtime is the one to fall back on
  episode_run_time: z.array(count),
  last_episode_to_air: z.object({ runtime: count.nullable() }).nullable(),
  number_of_seasons: count,
  number_of_episodes: count,
  networks: z.array(named),
  created_by: z.array(z.object(credited)),
  keywords: z.object({ results: z.array(named) }),
  aggregate_credits: z.object({ cast: z.array(z.object({ ...credited, order: count })) }),
});

/** The part of the details that the backfill of titles already stored asks for (SPEC §4.1). */
export const movieProductionSchema = z.object({ belongs_to_collection: named.nullable(), production_companies: companies });
export const seriesProductionSchema = z.object({ production_companies: companies });

const page = <T extends z.ZodType>(result: T) =>
  z.object({ page: count, total_pages: count, total_results: count, results: z.array(result) });

export const moviePageSchema = page(
  z.object({
    id,
    title: z.string(),
    original_title: z.string().optional(),
    release_date: date,
    popularity,
    poster_path: z.string().nullish(),
  }),
);
export const seriesPageSchema = page(
  z.object({
    id,
    name: z.string(),
    original_name: z.string().optional(),
    first_air_date: date,
    popularity,
    poster_path: z.string().nullish(),
  }),
);

// The titles TMDB names a person for, films by `title` and series by `name`
const knownFor = z.object({
  title: z.string().optional(),
  name: z.string().optional(),
  release_date: date,
  first_air_date: date,
});
export const personPageSchema = page(
  z.object({
    id,
    name: z.string(),
    popularity,
    known_for_department: z.string().nullish(),
    profile_path: z.string().nullish(),
    known_for: z.array(knownFor).default([]),
  }),
);

// What a person's roles are worked out from: no names, and only what says which credits count (SPEC §4.1)
const roleCredit = {
  id,
  media_type: z.enum(['movie', 'tv']),
  // Left out of some credits, which then weigh nothing
  vote_count: count.default(0),
  genre_ids: z.array(id).default([]),
  episode_count: count.optional(),
};

export const personSchema = z.object({
  id,
  name: z.string(),
  profile_path: z.string().nullable(),
  // TMDB writes none as `null` or `""`
  imdb_id: z
    .string()
    .nullish()
    .transform((value) => (value && /^nm\d+$/.test(value) ? value : null)),
  known_for_department: z
    .string()
    .nullish()
    .transform((value) => value || null),
  combined_credits: z.object({
    cast: z.array(z.object({ ...roleCredit, character: z.string().nullish(), order: count.optional() })),
    crew: z.array(z.object({ ...roleCredit, job: z.string() })),
  }),
});

export const externalIdsSchema = z.object({ id, imdb_id: z.string().nullish() });

const workCredit = { id, popularity, vote_count: count };

const personCredit = <T extends z.ZodRawShape>(shape: T) =>
  z.discriminatedUnion('media_type', [
    z.object({ media_type: z.literal('movie'), title: z.string(), ...workCredit, ...shape }),
    z.object({ media_type: z.literal('tv'), name: z.string(), ...workCredit, ...shape }),
  ]);

export const personCreditsSchema = z.object({
  // Films give the billing, series do not
  cast: z.array(personCredit({ order: count.optional() })),
  crew: z.array(personCredit({ job: z.string() })),
});

export const seasonListSchema = z.object({ seasons: z.array(z.object({ season_number: count })) });

export const seasonSchema = z.object({
  episodes: z.array(z.object({ season_number: count, episode_number: count, air_date: date })),
});

// TMDB refuses more appended requests than this in one call
const APPEND_LIMIT = 20;

type Request = {
  apiKey: string;
  /** Such as `en-US`. */
  language: string;
  /** Two-letter country code, for the endpoints that localise by region. */
  region?: string;
  /** Receives the unparsed body before it is validated, for captures. */
  onPayload?: (payload: unknown) => void;
};

async function get<T extends z.ZodType>(
  schema: T,
  path: string,
  { apiKey, language, region, onPayload }: Request,
  query: Record<string, string> = {},
): Promise<z.output<T>> {
  const params = new URLSearchParams({ ...query, language, ...(region && { region }) });
  // The key stays out of `params`, so no message below can carry it
  const url = `${API_URL}${path}?${params}&api_key=${encodeURIComponent(apiKey)}`;
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.status === 429 && attempt < ATTEMPTS) {
      await sleep(1000 * (Number(response.headers.get('retry-after')) || attempt));
      continue;
    }
    if (!response.ok) {
      throw new Error(`TMDB ${path} returned HTTP ${response.status}`);
    }
    const payload: unknown = await response.json();
    onPayload?.(payload);
    return schema.parse(payload);
  }
}

export const findByImdbId = (imdbId: string, request: Request) =>
  get(findSchema, `/find/${encodeURIComponent(imdbId)}`, request, { external_source: 'imdb_id' });

export const fetchMovie = (tmdbId: number, request: Request) =>
  get(movieSchema, `/movie/${tmdbId}`, request, {
    append_to_response: 'keywords,credits,release_dates,external_ids',
  });

export const fetchReleaseDates = (tmdbId: number, request: Request) =>
  get(releaseDatesSchema, `/movie/${tmdbId}/release_dates`, request);

export const fetchSeries = (tmdbId: number, request: Request) =>
  get(seriesSchema, `/tv/${tmdbId}`, request, { append_to_response: 'keywords,aggregate_credits,external_ids' });

export const fetchMovieProduction = (tmdbId: number, request: Request) =>
  get(movieProductionSchema, `/movie/${tmdbId}`, request);

export const fetchSeriesProduction = (tmdbId: number, request: Request) =>
  get(seriesProductionSchema, `/tv/${tmdbId}`, request);

export const fetchSeasonList = (tmdbId: number, request: Request) =>
  get(seasonListSchema, `/tv/${tmdbId}`, request);

/** Several seasons to a request, appended to the series. TMDB omits a season it does not have. */
export async function fetchSeasons(tmdbId: number, seasonNumbers: number[], request: Request) {
  const seasons: z.output<typeof seasonSchema>[] = [];
  for (let start = 0; start < seasonNumbers.length; start += APPEND_LIMIT) {
    const keys = seasonNumbers.slice(start, start + APPEND_LIMIT).map((number) => `season/${number}`);
    const schema = z.object(Object.fromEntries(keys.map((key) => [key, seasonSchema.optional()])));
    const response = await get(schema, `/tv/${tmdbId}`, request, { append_to_response: keys.join(',') });
    seasons.push(...Object.values(response).filter((season) => season !== undefined));
  }
  return seasons;
}

export const fetchExternalIds = (type: 'movie' | 'series', tmdbId: number, request: Request) =>
  get(externalIdsSchema, `/${type === 'movie' ? 'movie' : 'tv'}/${tmdbId}/external_ids`, request);

export const fetchMovieRecommendations = (tmdbId: number, request: Request) =>
  get(moviePageSchema, `/movie/${tmdbId}/recommendations`, request);

export const fetchSimilarMovies = (tmdbId: number, request: Request) =>
  get(moviePageSchema, `/movie/${tmdbId}/similar`, request);

export const fetchSeriesRecommendations = (tmdbId: number, request: Request) =>
  get(seriesPageSchema, `/tv/${tmdbId}/recommendations`, request);

export const fetchSimilarSeries = (tmdbId: number, request: Request) =>
  get(seriesPageSchema, `/tv/${tmdbId}/similar`, request);

/** `filters` are TMDB's discover parameters. The region picks the release dates a film is filtered by. */
export const discoverMovies = (region: string, filters: Record<string, string>, page: number, request: Request) =>
  get(moviePageSchema, '/discover/movie', { ...request, region }, { ...filters, page: String(page) });

export const discoverSeries = (filters: Record<string, string>, page: number, request: Request) =>
  get(seriesPageSchema, '/discover/tv', request, { ...filters, page: String(page) });

export const fetchTrendingMovies = (page: number, request: Request) =>
  get(moviePageSchema, '/trending/movie/week', request, { page: String(page) });

export const fetchTrendingSeries = (page: number, request: Request) =>
  get(seriesPageSchema, '/trending/tv/week', request, { page: String(page) });

export const fetchPerson = (personId: number, request: Request) =>
  get(personSchema, `/person/${personId}`, request, { append_to_response: 'combined_credits' });

export const fetchPersonCredits = (personId: number, request: Request) =>
  get(personCreditsSchema, `/person/${personId}/combined_credits`, request);

export const searchMovies = (query: string, request: Request, filters: Record<string, string> = {}) =>
  get(moviePageSchema, '/search/movie', request, { include_adult: 'false', ...filters, query });

export const searchSeries = (query: string, request: Request, filters: Record<string, string> = {}) =>
  get(seriesPageSchema, '/search/tv', request, { include_adult: 'false', ...filters, query });

export const searchPersons = (query: string, request: Request) =>
  get(personPageSchema, '/search/person', request, { include_adult: 'false', query });

export const comparable = (title: string) =>
  title.normalize('NFKD').toLowerCase().replaceAll('&', 'and').replaceAll(/[^\p{L}\p{N}]/gu, '');

// How many matches are asked for an IMDb id before the title is given up
const MAX_MATCHES = 3;

/**
 * The film or series a title, year and type name, with its IMDb id (SPEC §7.2 step 4): the same title, or original
 * title, first released within a year of the one given. The nearest year first, then the most popular. Undefined when
 * there is none.
 */
export async function resolveTitle(
  { title, year, type }: { title: string; year: number; type: 'movie' | 'series' },
  request: Request,
  client: {
    searchMovies: typeof searchMovies;
    searchSeries: typeof searchSeries;
    fetchExternalIds: typeof fetchExternalIds;
    /** The series that covers one with no IMDb id of its own (SPEC §4.1). */
    findWhole?: (entry: { tmdbId: number; name: string }) => Promise<{ tmdbId: number; imdbId: string; name: string; popularity: number } | undefined>;
  } = { searchMovies, searchSeries, fetchExternalIds },
) {
  const search = async (filtered: boolean) => {
    if (type === 'movie') {
      const filters: Record<string, string> = filtered ? { primary_release_year: String(year) } : {};
      const { results } = await client.searchMovies(title, request, filters);
      return results.map(({ id, title, original_title, release_date, popularity }) => ({
        tmdbId: id, names: [title, original_title], date: release_date, name: title, popularity,
      }));
    }
    const filters: Record<string, string> = filtered ? { first_air_date_year: String(year) } : {};
    const { results } = await client.searchSeries(title, request, filters);
    return results.map(({ id, name, original_name, first_air_date, popularity }) => ({
      tmdbId: id, names: [name, original_name], date: first_air_date, name, popularity,
    }));
  };
  const wanted = comparable(title);
  if (!wanted) return undefined;
  const matching = (results: Awaited<ReturnType<typeof search>>) =>
    results.flatMap(({ date, names, ...found }) => {
      const gap = date ? Math.abs(Number(date.slice(0, 4)) - year) : Infinity;
      return gap <= 1 && names.some((name) => name && comparable(name) === wanted) ? [{ ...found, gap }] : [];
    });

  let matches = matching(await search(false));
  // A common title may not have the wanted one on the first page, so without an exact year it is asked again with it
  if (!matches.some(({ gap }) => gap === 0)) matches = [...matches, ...matching(await search(true))];
  const best = [...new Map(matches.map((match) => [match.tmdbId, match])).values()].sort(
    (a, b) => a.gap - b.gap || b.popularity - a.popularity,
  );
  for (const { tmdbId, name, popularity } of best.slice(0, MAX_MATCHES)) {
    const { imdb_id: imdbId } = await client.fetchExternalIds(type, tmdbId, request);
    if (imdbId) return { tmdbId, imdbId, name, popularity };
  }
  if (type === 'movie' || !client.findWhole) return undefined;
  for (const match of best.slice(0, MAX_MATCHES)) {
    const whole = await client.findWhole(match);
    if (whole) return { tmdbId: whole.tmdbId, imdbId: whole.imdbId, name: whole.name, popularity: whole.popularity };
  }
  return undefined;
}
