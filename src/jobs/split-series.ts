import type { z } from 'zod';
import type { seriesEpisodes, titleYears } from '../db/schema/index.js';
import { fetchSeriesMeta, type seriesVideoSchema } from '../sources/stremio.js';
import {
  comparable,
  fetchExternalIds,
  fetchSeasonList,
  fetchSeasons,
  searchSeries,
  type seasonSchema,
} from '../sources/tmdb.js';
import { toEpisodeRows } from './episode-rows.js';

// SPEC §4.1: when two series of TMDB's are one series on IMDb and in Stremio

// More series of one name than this, and none is taken
const MAX_NAMESAKES = 5;
// Fewer aired episodes than this show nothing
const MIN_EPISODES = 2;
const DAY_MS = 86_400_000;

export const splitClient = { searchSeries, fetchExternalIds, fetchSeasonList, fetchSeasons, fetchSeriesMeta };
type Client = typeof splitClient;
type Request = Parameters<typeof searchSeries>[1];
type Episode = Omit<typeof seriesEpisodes.$inferSelect, 'titleId' | 'readAt'>;
type Entry = { tmdbId: number; name: string };

/** The other series TMDB lists under the same name, each with its IMDb id or none. */
async function namesakes({ tmdbId, name }: Entry, request: Request, client: Client) {
  const wanted = comparable(name);
  const { results } = await client.searchSeries(name, request);
  const others = results.filter(
    (other) => other.id !== tmdbId && [other.name, other.original_name].some((one) => one && comparable(one) === wanted),
  );
  if (!wanted || others.length > MAX_NAMESAKES) return [];
  const found: (Entry & { popularity: number; imdbId: string | undefined })[] = [];
  for (const other of others) {
    const { imdb_id: imdbId } = await client.fetchExternalIds('series', other.id, request);
    found.push({ tmdbId: other.id, name: other.name, popularity: other.popularity, imdbId: imdbId || undefined });
  }
  return found;
}

/** An entry's episodes as TMDB numbers them, and its last season, the specials aside. */
async function readEntry(tmdbId: number, request: Request, client: Client) {
  const { seasons } = await client.fetchSeasonList(tmdbId, request);
  const numbers = seasons.map((season) => season.season_number);
  return { last: Math.max(0, ...numbers), seasons: await client.fetchSeasons(tmdbId, numbers, request) };
}

/**
 * Stremio's episodes past the seasons of one entry, when they hold every aired episode of the other under the next
 * numbers, each on the same day or the one beside it.
 */
export function episodesPast(
  last: number,
  other: z.output<typeof seasonSchema>[],
  videos: z.infer<typeof seriesVideoSchema>[],
  now: Date,
): Episode[] | undefined {
  const today = now.toISOString().slice(0, 10);
  const aired = other
    .flatMap(({ episodes }) => episodes)
    .flatMap(({ season_number, episode_number, air_date }) =>
      season_number > 0 && air_date && air_date <= today ? [{ season_number, episode_number, air_date }] : [],
    );
  const released = new Map(videos.map((video) => [`${video.season}:${video.episode}`, video.released?.slice(0, 10)]));
  const held = aired.every(({ season_number, episode_number, air_date }) => {
    const day = released.get(`${last + season_number}:${episode_number}`);
    return day !== undefined && Math.abs(Date.parse(day) - Date.parse(air_date)) <= DAY_MS;
  });
  if (!last || !held || aired.length < MIN_EPISODES) return undefined;
  return videos
    .filter((video) => video.season > last)
    .map((video) => ({
      seasonNumber: video.season,
      episodeNumber: video.episode,
      airDate: video.released?.slice(0, 10) ?? null,
    }));
}

/** Cinemeta writes "2011–2023", "2011–" while it runs, or one year. */
function yearsOf(releaseInfo = ''): Omit<typeof titleYears.$inferInsert, 'titleId'> | undefined {
  const [, start, dash, end] = /^(\d{4})([–-]?)(\d{4})?$/.exec(releaseInfo) ?? [];
  if (!start) return undefined;
  return { startYear: Number(start), endYear: end ? Number(end) : dash ? null : Number(start) };
}

const rowsOf = (seasons: z.output<typeof seasonSchema>[]): Episode[] =>
  toEpisodeRows('', seasons).map(({ seasonNumber, episodeNumber, airDate }) => ({
    seasonNumber,
    episodeNumber,
    airDate: airDate ?? null,
  }));

/**
 * For a series TMDB gives no IMDb id: the one series of the same name that has one, when Stremio's record of that id
 * holds this entry's episodes after its own. Undefined in any doubt.
 */
export async function findWhole(entry: Entry, request: Request, client: Client = splitClient, now = new Date()) {
  const [whole, second] = (await namesakes(entry, request, client)).filter((other) => other.imdbId);
  if (!whole?.imdbId || second) return undefined;
  const first = await readEntry(whole.tmdbId, request, client);
  const rest = await readEntry(entry.tmdbId, request, client);
  const meta = await client.fetchSeriesMeta(whole.imdbId);
  const later = episodesPast(first.last, rest.seasons, meta.videos, now);
  if (!later) return undefined;
  const { tmdbId, name, popularity, imdbId } = whole;
  return { tmdbId, name, popularity, imdbId, years: yearsOf(meta.releaseInfo), episodes: [...rowsOf(first.seasons), ...later] };
}

/** The episodes of a series that TMDB lists under another entry with no IMDb id, numbered as Stremio numbers them. */
export async function findRest(
  title: Entry & { imdbId: string },
  request: Request,
  client: Client = splitClient,
  now = new Date(),
) {
  const bare = (await namesakes(title, request, client)).filter((other) => !other.imdbId);
  if (!bare.length) return undefined;
  const { last } = await readEntry(title.tmdbId, request, client);
  const { videos } = await client.fetchSeriesMeta(title.imdbId);
  for (const other of bare) {
    const later = episodesPast(last, (await readEntry(other.tmdbId, request, client)).seasons, videos, now);
    if (later) return later;
  }
  return undefined;
}
