import type { imdbRatings, recommendationItems, titles } from '../db/schema/index.js';
import type { Candidate, Context } from './eligibility.js';
import type { engagement } from './engagement.js';
import { params } from './params.js';
import type { ViewerPeople } from './people.js';
import type { buildProfile } from './profile.js';
import type { ViewerConcepts } from './tastes.js';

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

export type Profile = Pick<ReturnType<typeof buildProfile>, 'exemplars' | 'antiExemplars'>;
/** By title id. The exemplars' and anti-exemplars' vectors are looked up here; one without a vector does not count. */
export type Vectors = ReadonlyMap<string, ArrayLike<number>>;

export function unit(vector: ArrayLike<number>): Float32Array {
  const copy = Float32Array.from(vector);
  let squares = 0;
  for (let i = 0; i < copy.length; i++) squares += copy[i]! * copy[i]!;
  const length = Math.sqrt(squares) || 1;
  for (let i = 0; i < copy.length; i++) copy[i] = copy[i]! / length;
  return copy;
}

// The cosine of two unit vectors
export function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}

export const embedded = (entries: Profile['exemplars'], vectors: Vectors) =>
  entries.flatMap(({ titleId, weight }) => {
    const vector = vectors.get(titleId);
    return vector ? [{ titleId, weight, vector: unit(vector) }] : [];
  });

type Embedded = ReturnType<typeof embedded>;

/** The weighted mean similarity of the `count` entries nearest to the candidate, and each one's share of it. */
function nearest(entries: Embedded, candidate: Float32Array, count: number) {
  const neighbours = entries
    .map(({ titleId, weight, vector }) => ({ titleId, weight, similarity: dot(candidate, vector) }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, count);
  const total = neighbours.reduce((sum, neighbour) => sum + neighbour.weight, 0);
  const shares = neighbours.map(({ titleId, weight, similarity }) => ({
    titleId,
    share: total ? (weight * similarity) / total : 0,
  }));
  return { mean: shares.reduce((sum, neighbour) => sum + neighbour.share, 0), shares };
}

function percentile(exemplars: Embedded, antiExemplars: Embedded): number {
  const similarities = Float64Array.from(
    exemplars.flatMap((exemplar) => antiExemplars.map((anti) => dot(exemplar.vector, anti.vector))),
  ).sort();
  // Nearest rank. With no pair there is nothing to be unusually close to
  return similarities[Math.ceil(params.dislike_threshold_percentile * similarities.length) - 1] ?? Infinity;
}

/** The similarity above which an anti-exemplar counts against a candidate (SPEC §6.2). */
export function dislikeThreshold(profile: Profile, vectors: Vectors): number {
  return percentile(embedded(profile.exemplars, vectors), embedded(profile.antiExemplars, vectors));
}

/**
 * One viewer's taste, as a function of a candidate's vector. It returns the raw `taste` and the nearest exemplars
 * behind it, largest share first; the shares sum to `like`. `likeNeighbours` is `Infinity` for every exemplar. A
 * candidate named by `titleId` is not its own neighbour.
 */
export function tasteMatcher(profile: Profile, vectors: Vectors, likeNeighbours: number = params.like_neighbours) {
  const exemplars = embedded(profile.exemplars, vectors);
  const antiExemplars = embedded(profile.antiExemplars, vectors);
  const threshold = percentile(exemplars, antiExemplars);

  return (vector: ArrayLike<number>, titleId?: string) => {
    if (!exemplars.length) return { taste: 0, exemplars: [] };
    const candidate = unit(vector);
    const others = (entries: Embedded) => entries.filter((entry) => entry.titleId !== titleId);
    const like = nearest(others(exemplars), candidate, likeNeighbours);
    const dislike = nearest(others(antiExemplars), candidate, params.dislike_neighbours);
    // SPEC §6.2
    const excess = dislike.shares.length ? Math.max(0, dislike.mean - threshold) : 0;
    return {
      taste: like.mean - params.anti_weight * excess,
      exemplars: like.shares.sort((a, b) => b.share - a.share),
    };
  };
}

/** Each title's percentile rank among the raw values, in `[0, 1]`. Equal values get the same rank. */
export function rescaleTaste(taste: ReadonlyMap<string, number>): Map<string, number> {
  const ordered = Float64Array.from(taste.values()).sort();
  const ranks = new Map<number, number>();
  // The share of the other titles that are strictly lower
  ordered.forEach((value, index) => {
    if (!ranks.has(value)) ranks.set(value, ordered.length > 1 ? index / (ordered.length - 1) : 1);
  });
  return new Map([...taste].map(([titleId, value]) => [titleId, ranks.get(value)!]));
}

/**
 * One viewer's taste for each candidate that has a vector, rescaled over those candidates. The scores take this,
 * never the raw taste of `tasteMatcher`.
 */
export function viewerTaste(
  profile: Profile,
  vectors: Vectors,
  candidateIds: Iterable<string>,
  likeNeighbours?: number,
): ViewerTaste {
  const match = tasteMatcher(profile, vectors, likeNeighbours);
  const matches = new Map(
    [...candidateIds].flatMap((titleId) => {
      const vector = vectors.get(titleId);
      return vector ? [[titleId, match(vector, titleId)] as const] : [];
    }),
  );
  const rescaled = rescaleTaste(new Map([...matches].map(([titleId, { taste }]) => [titleId, taste])));
  return new Map([...matches].map(([titleId, { taste, exemplars }]) => [titleId, { taste: rescaled.get(titleId)!, raw: taste, exemplars }]));
}

type Item = typeof recommendationItems.$inferSelect;

/**
 * What each component adds to a score. The entries sum to the total, so `decay` is zero or below. `concept` has no
 * column: it is the total less the stored ones. Nor has `learned`, which adds 0 while `w_learned` is 0.
 */
export type Breakdown = {
  [K in 'taste' | 'quality' | 'freshness' | 'intent' | 'curator' | 'people' | 'decay']: NonNullable<Item[K]>;
} & { concept: number; learned: number };

export type Exemplar = ReturnType<ReturnType<typeof tasteMatcher>>['exemplars'][number];

/** One viewer's taste for each candidate that has a vector, rescaled over the pool to [0, 1]. */
export type ViewerTaste = ReadonlyMap<string, TasteEntry>;
/** `rank` is the percentile among the candidates, set where `taste` is on another scale. `raw`: before any scale. */
type TasteEntry = { taste: number; rank?: number; raw?: number; exemplars: readonly Exemplar[] };

/** The viewer score. `curator` and `decay` are the components before their weights and sign. */
export function score(
  viewer: { taste: ViewerTaste; people: ViewerPeople; concepts?: ViewerConcepts; learned?: ReadonlyMap<string, number> },
  candidate: Candidate,
  { library, poolMeans }: Pick<Context, 'library' | 'poolMeans'>,
  date: Date,
  { curator = 0, decay = 0 }: Partial<Pick<Breakdown, 'curator' | 'decay'>> = {},
): { total: number; breakdown: Breakdown } {
  const { imdbId, type, rating } = candidate;
  // SPEC §6.4
  const breakdown = {
    taste: params.w_taste * (viewer.taste.get(imdbId)?.taste ?? 0),
    // A rated title puts its type among the means, and an unrated one has no use for them
    quality: params.w_quality * quality(rating, poolMeans[type]!, type),
    freshness: params.w_fresh * freshness(candidate, date),
    intent: params.w_intent * intent(imdbId, library),
    curator: params.w_curator * curator,
    people: params.w_people * (viewer.people.get(imdbId)?.value ?? 0),
    concept: params.w_concept * (viewer.concepts?.get(imdbId)?.value ?? 0),
    learned: params.w_learned * (viewer.learned?.get(imdbId) ?? 0),
    decay: 0 - decay,
  };
  return { total: Object.values(breakdown).reduce((sum, value) => sum + value, 0), breakdown };
}

/** The shared score, from each viewer's total. Their order does not matter. */
export function scoreUs(totals: readonly number[]): number {
  // Summed in one order, so that rounding cannot tell viewers apart
  const sorted = totals.toSorted((a, b) => a - b);
  // SPEC §6.5
  return sorted[0]! + (params.shared_bonus * sorted.reduce((sum, total) => sum + total, 0)) / sorted.length;
}
