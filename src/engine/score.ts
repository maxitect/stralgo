import type { imdbRatings, titles } from '../db/schema/index.js';
import type { engagement } from './engagement.js';
import { params } from './params.js';

type Title = typeof titles.$inferSelect;
type Rating = Pick<typeof imdbRatings.$inferSelect, 'averageRating' | 'voteCount'>;
type Dated = Pick<Title, 'type' | 'releaseDate' | 'homeReleaseDate'>;

const DAY_MS = 86_400_000;
const clamp = (value: number) => Math.min(1, Math.max(0, value));

/**
 * A rating `R` of `n` votes, pulled towards the pool mean `C` the fewer votes it has.
 */
export function weightedRating(R: number, n: number, C: number, type: Title['type']): number {
  const m = type === 'movie' ? params.quality_m_film : params.quality_m_series;
  // SPEC §6.3
  return (n / (n + m)) * R + (m / (n + m)) * C;
}

/**
 * The day, as `YYYY-MM-DD`, from which a title can be watched at home, or null when nothing dates it. For a film it
 * is its home release, or the day the window after its first release ends, whichever comes first (SPEC §6.1).
 */
export function watchableDate({ type, releaseDate, homeReleaseDate }: Dated): string | null {
  if (type === 'series') return releaseDate;
  // More than `film_home_window_days` ago, so the day after the window
  const fallback =
    releaseDate &&
    new Date(Date.parse(releaseDate) + (params.film_home_window_days + 1) * DAY_MS).toISOString().slice(0, 10);
  return [homeReleaseDate, fallback].filter((date) => date !== null).sort()[0] ?? null;
}

/** An unrated title has none. `C` is the pool mean of its type. */
export function quality(rating: Rating | undefined, C: number, type: Title['type']): number {
  if (!rating) return 0;
  // SPEC §6.3
  return clamp((weightedRating(rating.averageRating, rating.voteCount, C, type) - 5) / 4);
}

export function freshness(title: Dated, date: Date): number {
  const since = watchableDate(title);
  if (!since) return 0;
  const age = (Date.parse(date.toISOString().slice(0, 10)) - Date.parse(since)) / DAY_MS;
  // SPEC §6.3
  return clamp((params.fresh_zero_days - age) / (params.fresh_zero_days - params.fresh_full_days));
}

/** Whether the title is on the watchlist. `library` holds the engagement kind of each library title. */
export function intent(titleId: string, library: ReadonlyMap<string, ReturnType<typeof engagement>['kind']>): number {
  return library.get(titleId) === 'watchlist' ? 1 : 0;
}
