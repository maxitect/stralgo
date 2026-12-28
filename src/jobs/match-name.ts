import { params } from '../engine/params.js';
import { comparable, type searchMovies, type searchSeries } from '../sources/tmdb.js';

type Type = 'movie' | 'series';

export type NameSearch = { searchMovies: typeof searchMovies; searchSeries: typeof searchSeries };

export type Wanted = {
  name: string;
  type: Type;
  /** The day of its latest play, as `YYYY-MM-DD`. */
  latest: string;
  /** Whether a line said which season it is of, which shows where the show's name ends. */
  numbered: boolean;
  /** How many different episodes were played: 0 for a film. */
  episodes: number;
};

export type Candidate = { tmdbId: number; type: Type; name: string; year: number; popularity: number };

/** `none`: nothing of that name had come out. `doubtful`: several had, and none is far ahead. */
export type NameMatch = Candidate | 'none' | 'doubtful';

// The original release is wanted, so no region goes with the search: it would give a region's own release date
type Request = Parameters<typeof searchMovies>[1];

async function search(type: Type, name: string, latest: string, client: NameSearch, request: Request): Promise<NameMatch> {
  const found =
    type === 'movie'
      ? (await client.searchMovies(name, request)).results.map(({ id, title, original_title, release_date, popularity }) => ({
          tmdbId: id, names: [title, original_title], date: release_date, name: title, popularity,
        }))
      : (await client.searchSeries(name, request)).results.map(({ id, name, original_name, first_air_date, popularity }) => ({
          tmdbId: id, names: [name, original_name], date: first_air_date, name, popularity,
        }));
  const wanted = comparable(name);
  // Nobody watched a title before it came out
  const same = found
    .filter(({ names, date }) => date && date <= latest && names.some((one) => one && comparable(one) === wanted))
    .sort((a, b) => b.popularity - a.popularity);
  const [first, second] = same;
  if (!first) return 'none';
  // SPEC §4.7
  if (second && !(first.popularity > 0 && first.popularity >= params.outside_match_lead * second.popularity)) return 'doubtful';
  const { tmdbId, date, popularity } = first;
  return { tmdbId, type, name: first.name, year: Number(date!.slice(0, 4)), popularity };
}

/**
 * The one film or series that a name with no id and no year is, where the name leaves no real doubt (SPEC §4.7). The
 * other type is tried only where the first has nothing of the name, never where it has two. A show is tried as a film
 * only by one episode with no season: several are the films of a franchise, and a number says which of them it was, so
 * a film of the bare name would be one that nobody watched.
 */
export async function matchName(
  { name, type, latest, numbered, episodes }: Wanted,
  client: NameSearch,
  { apiKey, language }: Request,
): Promise<NameMatch> {
  if (!comparable(name)) return 'none';
  const request = { apiKey, language };
  const other = type === 'movie' ? 'series' : 'movie';
  let match = await search(type, name, latest, client, request);
  if (match === 'none' && (type === 'movie' || (!numbered && episodes <= 1))) match = await search(other, name, latest, client, request);
  // A show's name that a colon splits, with no season to say where it ends, may have taken one part too many
  const at = name.lastIndexOf(': ');
  if (match === 'none' && type === 'series' && !numbered && at > 0) {
    match = await search('series', name.slice(0, at), latest, client, request);
  }
  return match;
}
