import { params } from './params.js';
import { buildProfile, type ProfileInputs } from './profile.js';

interface Labelled {
  titleId: string;
  vector: number[];
  viewerIds: number[];
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>) {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i]! * b[i]!;
    aa += a[i]! * a[i]!;
    bb += b[i]! * b[i]!;
  }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
}

/**
 * The labelling pass's guess: the most common manual audience among the nearest labelled titles, else every
 * viewer (SPEC §4.5). `viewerIds` is in configuration order, and so is the result.
 */
export function guessAudience(vector: number[] | undefined, labelled: readonly Labelled[], viewerIds: number[]): number[] {
  if (!vector || !labelled.length) return viewerIds;
  const nearest = labelled
    .map((title) => ({ ...title, similarity: cosine(vector, title.vector) }))
    .sort((a, b) => b.similarity - a.similarity || a.titleId.localeCompare(b.titleId))
    .slice(0, params.guess_neighbours);

  const votes = new Map<string, { audience: number[]; count: number }>();
  for (const neighbour of nearest) {
    const audience = viewerIds.filter((id) => neighbour.viewerIds.includes(id));
    if (!audience.length) continue;
    const key = audience.join();
    votes.set(key, { audience, count: (votes.get(key)?.count ?? 0) + 1 });
  }
  const positions = (audience: number[]) => audience.map((id) => viewerIds.indexOf(id));
  const inConfigurationOrder = (a: number[], b: number[]) => {
    const [first, second] = [positions(a), positions(b)];
    const differs = first.findIndex((position, index) => position !== second[index]);
    return differs < 0 ? 0 : first[differs]! - second[differs]!;
  };
  const [winner] = [...votes.values()].sort(
    (a, b) => b.count - a.count || b.audience.length - a.audience.length || inConfigurationOrder(a.audience, b.audience),
  );
  return winner?.audience ?? viewerIds;
}

/** A viewer's exemplars from titles labelled for that viewer alone (SPEC §5.4). */
export function ownExemplars(inputs: ProfileInputs, today: Date) {
  const titles = new Map(inputs.titles.map((title) => [title.titleId, title]));
  return inputs.viewers.map((viewer) => ({
    viewerId: viewer.id,
    exemplars: buildProfile(viewer, inputs, today).exemplars.flatMap(({ titleId, weight }) => {
      const { audience, vector } = titles.get(titleId)!;
      const alone = audience && audience.source !== 'guess' && audience.viewerIds.join() === String(viewer.id);
      return alone && vector ? [{ titleId, vector, weight }] : [];
    }),
  }));
}

type Profile = ReturnType<typeof ownExemplars>[number];

function affinity(vector: readonly number[], exemplars: Profile['exemplars']) {
  const nearest = exemplars
    .map((exemplar) => ({ ...exemplar, similarity: cosine(vector, exemplar.vector) }))
    .sort((a, b) => b.similarity - a.similarity || a.titleId.localeCompare(b.titleId))
    .slice(0, params.attribution_neighbours);
  const weight = nearest.reduce((sum, exemplar) => sum + exemplar.weight, 0);
  return nearest.reduce((sum, exemplar) => sum + exemplar.similarity * exemplar.weight, 0) / weight;
}

/**
 * SPEC §5.4, step 3. `level` is the highest affinity; `gap` is the lowest affinity kept less the highest left out,
 * and 0 when every viewer is kept.
 */
export function attributionConfidence(level: number, gap = 0): number {
  const score =
    params.attribution_level_slope * (level - params.attribution_level_midpoint) + params.attribution_gap_slope * gap;
  return 1 / (1 + Math.exp(-score));
}

/**
 * Who a new title is for (SPEC §5.4), as viewer ids in the order of `profiles`. A viewer with no exemplar of their
 * own cannot be compared, so the answer is then every viewer, with no confidence.
 */
export function attribute({ vector }: { vector: readonly number[] }, profiles: readonly Profile[]) {
  const everyone = profiles.map(({ viewerId }) => viewerId);
  if (!profiles.length || profiles.some(({ exemplars }) => !exemplars.length)) return { viewerIds: everyone, confidence: 0 };

  const affinities = profiles.map(({ viewerId, exemplars }) => ({ viewerId, value: affinity(vector, exemplars) }));
  const level = Math.max(...affinities.map(({ value }) => value));
  const isKept = ({ value }: (typeof affinities)[number]) => value >= level - params.attribution_margin;
  const kept = affinities.filter(isKept);
  const left = affinities.filter((one) => !isKept(one));
  const gap = left.length
    ? Math.min(...kept.map(({ value }) => value)) - Math.max(...left.map(({ value }) => value))
    : undefined;
  return { viewerIds: kept.map(({ viewerId }) => viewerId), confidence: attributionConfidence(level, gap) };
}

/** Each manually labelled title with a vector, attributed from profiles that do not hold it. */
export function leaveOneOut(inputs: ProfileInputs, today: Date) {
  // An exemplar's weight comes from its own title alone, so dropping it is building the profiles without the title
  const profiles = ownExemplars(inputs, today);
  return inputs.titles.flatMap(({ titleId, vector, audience }) => {
    if (audience?.source !== 'manual' || !vector) return [];
    const without = profiles.map(({ viewerId, exemplars }) => ({
      viewerId,
      exemplars: exemplars.filter((exemplar) => exemplar.titleId !== titleId),
    }));
    return [{ titleId, truth: audience.viewerIds, ...attribute({ vector }, without) }];
  });
}

/**
 * The share of cases answered at or above `confidence`, and the share of those whose audience is exactly right.
 * Accuracy is absent when none is answered.
 */
export function accuracyAt(cases: ReturnType<typeof leaveOneOut>, confidence: number) {
  const answered = cases.filter((one) => one.confidence >= confidence);
  const right = answered.filter(({ truth, viewerIds }) => truth.join() === viewerIds.join());
  return {
    answered: answered.length,
    coverage: cases.length ? answered.length / cases.length : 0,
    accuracy: answered.length ? right.length / answered.length : undefined,
  };
}
