import type { titleOpinions, titles } from '../db/schema/index.js';
import { params } from './params.js';

type Opinion = (typeof titleOpinions.$inferSelect)['opinion'];
type Vector = ArrayLike<number>;

export type PoolTitle = { titleId: string; type: (typeof titles.$inferSelect)['type']; vector: Vector };

export type Answered = Pick<typeof titleOpinions.$inferSelect, 'titleId' | 'viewerId' | 'opinion'> & {
  /** Where the answer counts when its title has left the pool. */
  vector?: Vector;
};

export type QuestionInputs = {
  /** The titles that can be asked, most IMDb votes first. */
  pool: readonly PoolTitle[];
  answers: readonly Answered[];
  viewerId: number;
  /** Already on the viewer's screen and not yet answered. */
  held?: readonly string[];
  /** Asked in turns of their own, so not picked here. */
  elsewhere?: readonly string[];
  /** The titles of what the viewer never wants (SPEC §6.1), of which none is asked. */
  never?: ReadonlySet<string>;
  count: number;
};

/** How much an answer says for or against a title, to compare the viewers by. */
const polarity: Record<Exclude<Opinion, 'skip'>, number> = {
  favourite: 1,
  loved: 1,
  liked: 1,
  fine: 0,
  interested: 0.5,
  not_interested: -0.5,
  disliked: -1,
};

function unit(vector: Vector) {
  let squares = 0;
  for (let i = 0; i < vector.length; i++) squares += vector[i]! * vector[i]!;
  const length = Math.sqrt(squares) || 1;
  return Float64Array.from(vector, (value) => value / length);
}

function dot(a: Float64Array, b: Float64Array) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}

/** The vector closest to them all: one title joining or leaving the pool hardly moves it. */
function middle(vectors: readonly Float64Array[]) {
  const sum = new Float64Array(vectors[0]?.length ?? 0);
  for (const vector of vectors) for (let i = 0; i < sum.length; i++) sum[i]! += vector[i]!;
  return vectors.reduce((best, vector, i) => (dot(vector, sum) > dot(vectors[best]!, sum) ? i : best), 0);
}

/**
 * The pool cut into `question_spread_count` regions, around centres each as far as possible from the ones before
 * it, starting from the middle of the pool. It reads every vector many times, so a caller keeps it for as long as the pool.
 */
export function questionRegions(pool: readonly PoolTitle[]) {
  const vectors = pool.map(({ vector }) => unit(vector));
  const centres: Float64Array[] = [];
  const region = pool.map(() => 0);
  const similarity = pool.map(() => -Infinity);
  // Not the most voted title: it can enter the library between two viewers' first answers
  let next = middle(vectors);
  while (centres.length < Math.min(params.question_spread_count, pool.length)) {
    const centre = vectors[next]!;
    vectors.forEach((vector, i) => {
      const to = dot(vector, centre);
      if (to > similarity[i]!) {
        similarity[i] = to;
        region[i] = centres.length;
      }
    });
    centres.push(centre);
    for (let i = 0; i < pool.length; i++) if (similarity[i]! < similarity[next]!) next = i;
    // Every title left sits on a centre already
    if (similarity[next]! > 1 - 1e-9) break;
  }
  return { vectors, centres, region };
}

type Regions = ReturnType<typeof questionRegions>;

const nearestCentre = (vector: Float64Array, centres: readonly Float64Array[]) =>
  centres.reduce((best, centre, i) => (dot(vector, centre) > dot(vector, centres[best]!) ? i : best), 0);

/**
 * The next titles to ask one viewer (SPEC §8.3), none that they answered or hold and none of what they never want.
 * First one title of each region, the same for every viewer but where they never want it. Then the regions with few
 * answers from this viewer and where the viewers disagree, and every few questions the closest title to one of the
 * viewer's favourites. Films and series take turns.
 */
export function pickQuestions(
  { pool, answers, viewerId, held = [], elsewhere = [], never = new Set(), count }: QuestionInputs,
  { vectors, centres, region }: Regions = questionRegions(pool),
): string[] {
  const index = new Map(pool.map(({ titleId }, i) => [titleId, i]));
  const own = answers.filter((answer) => answer.viewerId === viewerId);
  const asked = new Set([...own.map(({ titleId }) => titleId), ...held, ...elsewhere]);

  const regionOf = ({ titleId, vector }: Pick<Answered, 'titleId' | 'vector'>) => {
    const i = index.get(titleId);
    if (i !== undefined) return region[i];
    return vector && centres.length ? nearestCentre(unit(vector), centres) : undefined;
  };

  const answered = centres.map(() => 0);
  const verdicts = centres.map(() => new Map<number, number[]>());
  for (const answer of answers) {
    const r = regionOf(answer);
    if (r === undefined) continue;
    if (answer.viewerId === viewerId) answered[r]! += 1;
    if (answer.opinion === 'skip') continue;
    const list = verdicts[r]!.get(answer.viewerId) ?? [];
    verdicts[r]!.set(answer.viewerId, [...list, polarity[answer.opinion]]);
  }
  for (const titleId of held) {
    const i = index.get(titleId);
    if (i !== undefined) answered[region[i]!]! += 1;
  }
  const disagreement = verdicts.map((byViewer) => {
    const means = [...byViewer.values()].map((list) => list.reduce((a, b) => a + b, 0) / list.length);
    return means.length > 1 ? (Math.max(...means) - Math.min(...means)) / 2 : 0;
  });

  const members = centres.map((_, r) => pool.map((__, i) => i).filter((i) => region[i] === r));
  // Films far outnumber series among the most voted, so each turn has one type and series have theirs
  const every = params.question_series_every;
  const typeOfTurn = (turn: number): PoolTitle['type'] => (turn % every === every - 1 ? 'series' : 'movie');
  const free = (i: number) => !asked.has(pool[i]!.titleId) && !never.has(pool[i]!.titleId);
  const fits = (i: number, type?: PoolTitle['type']) => free(i) && (!type || pool[i]!.type === type);

  const picked: string[] = [];
  const take = (i: number) => {
    picked.push(pool[i]!.titleId);
    asked.add(pool[i]!.titleId);
    answered[region[i]!]! += 1;
  };

  // The opening block reads no answers, so that both viewers get the same titles and can be compared. A region whose
  // title is never wanted gives its next one, unless it had its turn before that was said
  const opens = members.map((list) => list.filter((i) => !never.has(pool[i]!.titleId) || asked.has(pool[i]!.titleId)));
  // Where too few regions hold a series for every second one to give it, each that has one does
  const seriesIn = opens.map((list) => list.find((i) => pool[i]!.type === 'series'));
  let left = seriesIn.filter((i) => i !== undefined).length;
  let given = 0;
  const opening = opens.flatMap((list, r) => {
    const film = list.find((i) => pool[i]!.type === 'movie');
    const series = seriesIn[r];
    if (series !== undefined) {
      const behind = given < Math.floor((r + 1) / every);
      const short = Math.floor(opens.length / every) - given >= left;
      left -= 1;
      if (behind || short || film === undefined) {
        given += 1;
        return [series];
      }
    }
    return film === undefined ? [] : [film];
  });

  const favourites = own
    .filter((answer) => answer.opinion === 'favourite')
    .flatMap((answer) => {
      const i = index.get(answer.titleId);
      const vector = i === undefined ? answer.vector && unit(answer.vector) : vectors[i];
      return vector ? [{ titleId: answer.titleId, vector }] : [];
    })
    .sort((a, b) => a.titleId.localeCompare(b.titleId));

  const nearestTo = (vector: Float64Array, type?: PoolTitle['type']) => {
    let best: number | undefined;
    let similarity = -Infinity;
    vectors.forEach((other, i) => {
      if (!fits(i, type)) return;
      const to = dot(vector, other);
      if (to > similarity) [best, similarity] = [i, to];
    });
    return best;
  };

  const later = (turn: number, type?: PoolTitle['type']) => {
    const favouriteEvery = params.question_favourite_every;
    // Each favourite keeps its place for a film's turn and a series', or an even number of them would split by type
    const place = Math.floor(turn / (favouriteEvery * every));
    const favourite =
      favourites.length && turn % favouriteEvery === favouriteEvery - 1 ? favourites[place % favourites.length] : undefined;
    let next = favourite && nearestTo(favourite.vector, type);
    if (next !== undefined) return next;
    let priority = 0;
    members.forEach((list, r) => {
      const value = (1 + params.question_disagreement_weight * disagreement[r]!) / (1 + answered[r]!);
      if (value <= priority) return;
      const candidate = list.find((i) => fits(i, type));
      if (candidate !== undefined) [next, priority] = [candidate, value];
    });
    return next;
  };

  while (picked.length < count) {
    const turn = own.length + held.length + picked.length;
    const type = typeOfTurn(turn);
    // A new viewer gets the whole block before anything else. Later, what is left of it waits for a turn of its type
    const next =
      opening.find((i) => fits(i, type)) ??
      (turn < opening.length ? opening.find(free) : undefined) ??
      later(turn, type) ??
      opening.find(free) ??
      later(turn);
    if (next === undefined) break;
    take(next);
  }
  return picked;
}
