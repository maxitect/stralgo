import { createHash } from 'node:crypto';
import { seeded } from './clusters.js';
import { params } from './params.js';
import { embedded, type Profile, rescaleTaste, unit, type Vectors } from './score.js';

const inTitleOrder = <T extends { titleId: string }>(rows: T[]) =>
  rows.sort((a, b) => (a.titleId < b.titleId ? -1 : a.titleId > b.titleId ? 1 : 0));

/** A title's place among eight, by its hash. Its parity is the half that titles are drawn by (SPEC §6.3). */
export const eighthOf = (titleId: string) => createHash('sha256').update(titleId).digest().readUInt32BE(0) % 8;

const halfOf = (titleId: string) => eighthOf(titleId) % 2;

/**
 * What a model learns from: the profile's exemplars as liked and its anti-exemplars as not, each with its weight and
 * unit vector. A title with no vector is left out. In title order, so that sums do not depend on the order of reading.
 */
export function learnedRows(profile: Profile, vectors: Vectors) {
  const side = (entries: Profile['exemplars'], liked: boolean) =>
    embedded(entries, vectors).map((entry) => ({
      ...entry,
      weight: params.learned_plain_weights > 0 ? 1 : entry.weight,
      liked,
    }));
  return inTitleOrder([...side(profile.exemplars, true), ...side(profile.antiExemplars, false)]);
}

type Rows = ReturnType<typeof learnedRows>;

/** A value for each candidate, higher for a likelier like. */
export type RawLearner = (rows: Rows, candidateIds: readonly string[], vectors: Vectors) => ReadonlyMap<string, number>;

function dot(a: Float64Array, offset: number, b: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < b.length; i++) sum += a[offset + i]! * b[i]!;
  return sum;
}

const length = (vector: Float64Array) => Math.sqrt(dot(vector, 0, vector));

/**
 * The regularised logistic fit of the rows, with each side weighing a half (SPEC §6.3). `gradient` is the length of
 * the gradient where the fit ended, above `learned_tolerance` if the steps ran out.
 */
export function fitLinear(rows: Rows) {
  const l2 = params.learned_l2;
  const count = rows.length;
  const size = (rows[0]?.vector.length ?? 0) + 1;

  const mean = new Float64Array(size - 1);
  for (const { vector } of rows) for (let i = 0; i < mean.length; i++) mean[i]! += vector[i]! / count;

  const features = new Float64Array(count * size);
  let largest = 0;
  rows.forEach(({ vector }, row) => {
    const at = row * size;
    for (let i = 0; i < mean.length; i++) features[at + i] = vector[i]! - mean[i]!;
    features[at + mean.length] = 1;
    const x = features.subarray(at, at + size);
    largest = Math.max(largest, dot(x, 0, x));
  });

  const sides = [false, true].map((liked) =>
    rows.reduce((sum, row) => (row.liked === liked ? sum + row.weight : sum), 0),
  );
  const shares = Float64Array.from(rows, (row) => (0.5 * row.weight) / sides[Number(row.liked)]!);

  const gradientAt = (theta: Float64Array, out: Float64Array) => {
    for (let i = 0; i < size; i++) out[i] = l2 * theta[i]!;
    for (let row = 0; row < count; row++) {
      const at = row * size;
      const chance = 1 / (1 + Math.exp(-dot(features, at, theta)));
      const slope = shares[row]! * (chance - (rows[row]!.liked ? 1 : 0));
      for (let i = 0; i < size; i++) out[i]! += slope * features[at + i]!;
    }
    return out;
  };

  const smooth = 0.25 * largest + l2;
  const momentum = (Math.sqrt(smooth) - Math.sqrt(l2)) / (Math.sqrt(smooth) + Math.sqrt(l2));
  const theta = new Float64Array(size);
  const previous = new Float64Array(size);
  const ahead = new Float64Array(size);
  const slopes = new Float64Array(size);
  let steps = 0;
  let gradient = length(gradientAt(theta, slopes));
  while (gradient >= params.learned_tolerance && steps < params.learned_max_steps) {
    for (let i = 0; i < size; i++) ahead[i] = theta[i]! + momentum * (theta[i]! - previous[i]!);
    previous.set(theta);
    gradientAt(ahead, slopes);
    for (let i = 0; i < size; i++) theta[i] = ahead[i]! - slopes[i]! / smooth;
    steps++;
    gradient = length(gradientAt(theta, slopes));
  }
  return { mean, theta, gradient, steps };
}

/** `θ·x` for each candidate, which has a vector. */
export function linearValues(
  { mean, theta }: Pick<ReturnType<typeof fitLinear>, 'mean' | 'theta'>,
  candidateIds: readonly string[],
  vectors: Vectors,
): Map<string, number> {
  return new Map(
    candidateIds.map((titleId) => {
      const vector = unit(vectors.get(titleId)!);
      let value = theta[mean.length]!;
      for (let i = 0; i < mean.length; i++) value += theta[i]! * (vector[i]! - mean[i]!);
      return [titleId, value];
    }),
  );
}

export const linear: RawLearner = (rows, candidateIds, vectors) => linearValues(fitLinear(rows), candidateIds, vectors);

/** One viewer's learned part for each candidate that has a vector. Empty for a viewer with too little to learn from. */
export type LearnedOf = (
  profile: Profile,
  vectors: Vectors,
  candidateIds: Iterable<string>,
) => ReadonlyMap<string, number>;

const enough = (rows: Rows) => {
  const liked = rows.filter((row) => row.liked).length;
  return Math.min(liked, rows.length - liked) >= params.learned_min_answers;
};

/**
 * The rows, with titles drawn from `drawable` as not liked, `learned_negatives` for each liked row. Together they
 * weigh as much as the anti-exemplars.
 */
export function withDrawn(rows: Rows, drawable: readonly string[], vectors: Vectors): Rows {
  const liked = rows.filter((row) => row.liked).length;
  const left = drawable.toSorted();
  const count = Math.min(Math.round(params.learned_negatives * liked), left.length);
  const random = seeded(params.learned_seed);
  for (let i = 0; i < count; i++) {
    const at = i + Math.floor(random() * (left.length - i));
    [left[i], left[at]] = [left[at]!, left[i]!];
  }
  const weight = rows.reduce((sum, row) => (row.liked ? sum : sum + row.weight), 0) / count;
  const drawn = left.slice(0, count).map((titleId) => ({ titleId, weight, vector: unit(vectors.get(titleId)!), liked: false }));
  return inTitleOrder([...rows, ...drawn]);
}

/** The raw values of the targets. With titles drawn, each half is scored by a model that drew from the other. */
function valuesOf(raw: RawLearner, rows: Rows, drawable: readonly string[], targets: readonly string[], vectors: Vectors) {
  if (params.learned_negatives === 0) return raw(rows, targets, vectors);
  return new Map(
    [0, 1].flatMap((half) => {
      const theirs = targets.filter((titleId) => halfOf(titleId) !== half);
      if (!theirs.length) return [];
      const from = drawable.filter((titleId) => halfOf(titleId) === half);
      return [...raw(withDrawn(rows, from, vectors), theirs, vectors)];
    }),
  );
}

/** The learner's values as percentile ranks among the candidates, where no title teaches its own. */
export function learnedWith(raw: RawLearner): LearnedOf {
  return (profile, vectors, candidateIds) => {
    const rows = learnedRows(profile, vectors);
    if (!enough(rows)) return new Map();
    const ids = [...candidateIds].filter((titleId) => vectors.has(titleId));
    const candidates = new Set(ids);
    const own = new Set(rows.flatMap(({ titleId }) => (candidates.has(titleId) ? [titleId] : [])));
    if (!own.size) return rescaleTaste(valuesOf(raw, rows, ids, ids, vectors));

    // A watchlist title is a row and a candidate at once: a fit that holds it would score it too high
    const rest = rows.filter((row) => !own.has(row.titleId));
    const others = ids.filter((titleId) => !own.has(titleId));
    return rescaleTaste(
      new Map([
        ...valuesOf(raw, rows, others, others, vectors),
        ...(enough(rest) ? valuesOf(raw, rest, others, ids.filter((titleId) => own.has(titleId)), vectors) : []),
      ]),
    );
  };
}

export const viewerLearned: LearnedOf = learnedWith(linear);
