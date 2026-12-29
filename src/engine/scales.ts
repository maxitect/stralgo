import { type LearnedOf, viewerLearned } from './learned.js';
import { params } from './params.js';
import type { buildProfile } from './profile.js';
import { rescaleTaste, tasteMatcher, type ViewerTaste } from './score.js';

// The scales of taste that can be tried beside the percentile rank (SPEC §9.2). The rows that are served use none
const MAX_STEPS = 100;

type Profile = ReturnType<typeof buildProfile>;
type Vectors = ReadonlyMap<string, ArrayLike<number>>;
type Raw = ReadonlyMap<string, number>;
/** From the raw taste of the candidates to the taste the score takes. */
type Scale = (raw: Raw, profile: Profile, vectors: Vectors) => Map<string, number>;

/** How a viewer's taste for the candidates is worked out: `viewerTaste`, or one on another scale. */
export type TasteOf = (profile: Profile, vectors: Vectors, candidateIds: Iterable<string>) => ViewerTaste;

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

function spread(values: readonly number[]) {
  const middle = mean(values);
  return { middle, deviation: Math.sqrt(mean(values.map((value) => (value - middle) ** 2))) };
}

/** The mean and the spread of a percentile rank, with the gaps of the raw taste. */
const standard: Scale = (raw) => {
  const { middle, deviation } = spread([...raw.values()]);
  if (!deviation) return rescaleTaste(raw);
  return new Map([...raw].map(([titleId, value]) => [titleId, 0.5 + (value - middle) / deviation / Math.sqrt(12)]));
};

/** The chance of a like by raw taste, the likes and the dislikes counting alike in all. Nothing where it cannot be fitted. */
export function likeCurve(likes: readonly number[], dislikes: readonly number[]): ((raw: number) => number) | undefined {
  if (Math.min(likes.length, dislikes.length) < params.chance_min_answers) return undefined;
  const { middle, deviation } = spread([...likes, ...dislikes]);
  if (!deviation) return undefined;
  const points = [
    ...likes.map((value) => ({ x: (value - middle) / deviation, target: (likes.length + 1) / (likes.length + 2), weight: 0.5 / likes.length })),
    ...dislikes.map((value) => ({ x: (value - middle) / deviation, target: 1 / (dislikes.length + 2), weight: 0.5 / dislikes.length })),
  ];
  const chance = (a: number, b: number, x: number) => 1 / (1 + Math.exp(-(a + b * x)));
  // log(1 + e^s) − target × s, without overflow
  const loss = (a: number, b: number) =>
    points.reduce((sum, { x, target, weight }) => {
      const s = a + b * x;
      return sum + weight * (Math.max(s, 0) + Math.log1p(Math.exp(-Math.abs(s))) - target * s);
    }, 0);
  let [a, b] = [0, 0];
  for (let step = 0; step < MAX_STEPS; step++) {
    let [ga, gb, haa, hab, hbb] = [0, 0, 0, 0, 0];
    for (const { x, target, weight } of points) {
      const p = chance(a, b, x);
      const [slope, curve] = [weight * (p - target), weight * p * (1 - p)];
      ga += slope;
      gb += slope * x;
      haa += curve;
      hab += curve * x;
      hbb += curve * x * x;
    }
    const determinant = haa * hbb - hab * hab;
    if (Math.abs(ga) + Math.abs(gb) < 1e-10 || !(determinant > 0)) break;
    const [da, db] = [(hbb * ga - hab * gb) / determinant, (haa * gb - hab * ga) / determinant];
    const now = loss(a, b);
    let size = 1;
    while (size > 1e-6 && loss(a - size * da, b - size * db) > now) size /= 2;
    a -= size * da;
    b -= size * db;
  }
  return b > 0 ? (raw) => chance(a, b, (raw - middle) / deviation) : undefined;
}

const chance: Scale = (raw, profile, vectors) => {
  const match = tasteMatcher(profile, vectors);
  // Each title is read without itself, as a candidate is
  const rawOf = (entries: typeof profile.exemplars) =>
    entries.flatMap(({ titleId }) => {
      const vector = vectors.get(titleId);
      return vector ? [match(vector, titleId).taste] : [];
    });
  const curve = likeCurve(rawOf(profile.exemplars), rawOf(profile.antiExemplars));
  return curve ? new Map([...raw].map(([titleId, value]) => [titleId, curve(value)])) : rescaleTaste(raw);
};

/** The engine's taste (SPEC §6.2) on another scale. Its rank is kept for what asks for the closest of a pool. */
const withScale =
  (scale: Scale): TasteOf =>
  (profile, vectors, candidateIds) => {
    const match = tasteMatcher(profile, vectors);
    const matches = new Map(
      [...candidateIds].flatMap((titleId) => {
        const vector = vectors.get(titleId);
        return vector ? [[titleId, match(vector, titleId)] as const] : [];
      }),
    );
    const raw = new Map([...matches].map(([titleId, { taste }]) => [titleId, taste]));
    const [scaled, rank] = [scale(raw, profile, vectors), rescaleTaste(raw)];
    return new Map(
      [...matches].map(([titleId, { exemplars }]) => [
        titleId,
        { taste: scaled.get(titleId)!, rank: rank.get(titleId)!, exemplars },
      ]),
    );
  };

/** What sets a version of the engine apart from the one that is served: settings, another taste, another learner. */
export type Version = {
  settings?: Partial<Record<'w_taste' | 'w_learned', number>>;
  taste?: TasteOf;
  learned?: LearnedOf;
};

/** A learner as a version: the part `learned` with the weight of the trial, and everything else the engine's (SPEC §9.7). */
export const learnerVersion = (learned: LearnedOf): Version => ({
  settings: { w_learned: params.learned_trial_weight },
  learned,
});

/** The versions of the engine that its rows can be compared with (SPEC §9.7). `engine` is the one that is served. */
export const versions = {
  standard: { taste: withScale(standard) },
  chance: { taste: withScale(chance) },
  engine: {},
  linear: learnerVersion(viewerLearned),
  // Its values come from the learner service, which the engine never calls: what runs it gives them as `learned`
  tabpfn: learnerVersion(() => {
    throw new Error('The tabpfn version needs the values of the learner service');
  }),
} satisfies Record<string, Version>;

export type VersionName = keyof typeof versions;
