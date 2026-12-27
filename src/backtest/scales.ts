import { rescaleTaste, tasteMatcher } from '../engine/score.js';
import type { TasteBuilder, Variant } from './full.js';

// The scales of taste tried in place of the percentile rank (SPEC §9.2). Their values are not the engine's, so not in params.ts
const MIN_ON_A_SIDE = 10;
const MAX_STEPS = 100;

type Given = Parameters<TasteBuilder>[0];
type Raw = ReadonlyMap<string, number>;
/** From the raw taste of the candidates to the taste the score takes. */
type Scale = (raw: Raw, given: Given) => Map<string, number>;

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
  if (Math.min(likes.length, dislikes.length) < MIN_ON_A_SIDE) return undefined;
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

const chance: Scale = (raw, { profile, vectors }) => {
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

/** The engine's taste (SPEC §6.2) on another scale. */
export const withScale =
  (scale: Scale): TasteBuilder =>
  (given, candidateIds) => {
    const match = tasteMatcher(given.profile, given.vectors);
    const matches = new Map(
      [...candidateIds].flatMap((titleId) => {
        const vector = given.vectors.get(titleId);
        return vector ? [[titleId, match(vector, titleId)] as const] : [];
      }),
    );
    const scaled = scale(new Map([...matches].map(([titleId, { taste }]) => [titleId, taste])), given);
    return new Map([...matches].map(([titleId, { exemplars }]) => [titleId, { taste: scaled.get(titleId)!, exemplars }]));
  };

/** The two scales, in the order of their table in SPEC §9.2. */
export const scales: Variant[] = [
  { name: 'standard', taste: withScale(standard) },
  { name: 'chance', taste: withScale(chance) },
];
