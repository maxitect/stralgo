import type { titles } from '../db/schema/index.js';
import { nearest, unit } from './clusters.js';
import { params } from './params.js';

type Vector = ArrayLike<number>;
type Scored = { titleId: string; total: number };
type Capped = { titleId: string; type: (typeof titles.$inferSelect)['type']; vector?: Vector };
type Cluster = { centroid: readonly number[] };

const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, i) => sum + value * b[i]!, 0);

/**
 * Maximal marginal relevance (SPEC §6.7): `size` titles from `candidates`, which come best first. A title with no
 * vector is similar to nothing.
 */
export function mmr<T extends Scored>(
  candidates: readonly T[],
  vectors: ReadonlyMap<string, Vector>,
  lambda: number,
  size: number,
): T[] {
  const left = candidates.slice(0, Math.max(params.mmr_window, size)).map((candidate) => {
    const vector = vectors.get(candidate.titleId);
    return { candidate, vector: vector && unit(Array.from(vector)), similarity: -Infinity };
  });
  const selected: T[] = [];
  while (selected.length < size && left.length) {
    const value = ({ candidate, similarity }: (typeof left)[number]) =>
      lambda * candidate.total - (1 - lambda) * (similarity === -Infinity ? 0 : similarity);
    let best = 0;
    for (let i = 1; i < left.length; i++) if (value(left[i]!) > value(left[best]!)) best = i;
    const [picked] = left.splice(best, 1);
    selected.push(picked!.candidate);
    // Each pair is compared once: a title keeps its highest similarity to those selected
    if (!picked!.vector || selected.length === size) continue;
    for (const other of left) {
      if (other.vector) other.similarity = Math.max(other.similarity, dot(other.vector, picked!.vector));
    }
  }
  return selected;
}

const clusterOf = ({ vector }: Pick<Capped, 'vector'>, clusters: readonly Cluster[]) =>
  vector && clusters.length
    ? nearest(
        unit(Array.from(vector)),
        clusters.map(({ centroid }) => centroid),
      )
    : undefined;

/** Whether `draw` can join the top of `row` without taking its taste cluster past the cap (SPEC §6.7). */
export function fitsCaps(
  row: readonly Pick<Capped, 'vector'>[],
  draw: Pick<Capped, 'vector'>,
  clusters: readonly Cluster[],
): boolean {
  const cluster = clusterOf(draw, clusters);
  if (cluster === undefined) return true;
  // The draw takes one of the capped places itself
  const others = row.slice(0, params.cap_top_n - 1).filter((item) => clusterOf(item, clusters) === cluster);
  return others.length < params.cluster_cap;
}

/**
 * `row` with its first `cap_top_n` positions brought within the caps of SPEC §6.7, as far as its titles allow.
 * The head and the rest each keep the order they came in.
 */
export function applyCaps<T extends Capped>(row: readonly T[], clusters: readonly Cluster[]): T[] {
  const clusterByItem = new Map(row.map((item) => [item, clusterOf(item, clusters)]));
  const head = new Set<T>();
  const counts = new Map<number, number>();
  const underCap = (item: T) => (counts.get(clusterByItem.get(item)!) ?? 0) < params.cluster_cap;
  const fill = (limit: number, wanted: (item: T) => boolean) => {
    let room = Math.min(limit, params.cap_top_n - head.size);
    for (const item of row) {
      if (room <= 0) break;
      if (head.has(item) || !wanted(item)) continue;
      head.add(item);
      room--;
      const cluster = clusterByItem.get(item);
      if (cluster !== undefined) counts.set(cluster, (counts.get(cluster) ?? 0) + 1);
    }
  };

  const ofType = (type: T['type']) => row.filter((item) => item.type === type).length;
  const types = [...new Set(row.map((item) => item.type))].sort((a, b) => ofType(a) - ofType(b));
  // The type floor is met first, the scarcer type before the other, so that it takes its clusters' places
  if (types.length > 1) {
    for (const type of types) {
      const held = () => [...head].filter((item) => item.type === type).length;
      fill(params.type_floor - held(), (item) => item.type === type && underCap(item));
      fill(params.type_floor - held(), (item) => item.type === type);
    }
  }
  fill(params.cap_top_n, underCap);
  fill(params.cap_top_n, () => true);
  return [...row.filter((item) => head.has(item)), ...row.filter((item) => !head.has(item))];
}

/**
 * The `size` titles of a row from `candidates`, which come best first: re-ranked by MMR, then held to the caps.
 * The caps see all of the MMR window, so that they can bring a title up from below the row.
 */
export function diversify<T extends Scored>(
  candidates: readonly T[],
  vectors: ReadonlyMap<string, Vector>,
  clusters: readonly Cluster[],
  typeOf: (candidate: T) => Capped['type'],
  size: number,
): T[] {
  const ranked = mmr(candidates, vectors, params.mmr_lambda, params.mmr_window).map((item) => ({
    item,
    titleId: item.titleId,
    type: typeOf(item),
    vector: vectors.get(item.titleId),
  }));
  return applyCaps(ranked, clusters)
    .slice(0, size)
    .map(({ item }) => item);
}
