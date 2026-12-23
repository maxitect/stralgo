import type { titles } from '../db/schema/index.js';
import { clusterTaste, nearest, unit } from './clusters.js';
import { params } from './params.js';

type Vector = ArrayLike<number>;
type Scored = { titleId: string; total: number };
type Type = (typeof titles.$inferSelect)['type'];
type Capped = { titleId: string; type: Type; vector?: Vector };
type Cluster = { centroid: readonly number[] };

const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, i) => sum + value * b[i]!, 0);

/**
 * Maximal marginal relevance (SPEC §6.7): `size` titles from `candidates`, which come best first. A title with no
 * vector counts as like the selected titles as the most alike of those left, so that it gains nothing by it.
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
    const highest = left.reduce((max, { similarity }) => Math.max(max, similarity), -Infinity);
    const value = ({ candidate, vector, similarity }: (typeof left)[number]) => {
      const alike = vector ? similarity : highest;
      return lambda * candidate.total - (1 - lambda) * (alike === -Infinity ? 0 : alike);
    };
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

const clusterFinder = (clusters: readonly Cluster[]) => {
  const centroids = clusters.map(({ centroid }) => centroid);
  return (vector: Vector | undefined) =>
    vector && centroids.length ? nearest(unit(Array.from(vector)), centroids) : undefined;
};

/**
 * `row` with its first `cap_top_n` positions brought within the caps of SPEC §6.7, as far as its titles allow.
 * The head and the rest each keep the order they came in.
 */
export function applyCaps<T extends Capped>(row: readonly T[], clusters: readonly Cluster[]): T[] {
  const find = clusterFinder(clusters);
  const clusterOf = new Map(row.map((item) => [item, find(item.vector)]));
  const head = new Set<T>();
  const counts = new Map<number, number>();
  const underCap = (item: T) => (counts.get(clusterOf.get(item)!) ?? 0) < params.cluster_cap;
  const fill = (limit: number, wanted: (item: T) => boolean) => {
    let room = Math.min(limit, params.cap_top_n - head.size);
    for (const item of row) {
      if (room <= 0) break;
      if (head.has(item) || !wanted(item)) continue;
      head.add(item);
      room--;
      const cluster = clusterOf.get(item);
      if (cluster !== undefined) counts.set(cluster, (counts.get(cluster) ?? 0) + 1);
    }
  };

  const ofType = (type: Type) => row.filter((item) => item.type === type).length;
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
 * `row` with an explored `draw` put at index `place` (SPEC §6.7). Below the top `cap_top_n` it is inserted there.
 * Within it, it takes the place of the last title of its own cluster if that is at the cap, or else of the fullest
 * cluster, and the title it replaces goes just below the top. No title in `keep` is replaced, and a mixed row keeps
 * its type floor. With no title to replace, the draw itself goes just below the top.
 */
export function placeDraw<T extends { titleId: string }>(
  row: readonly T[],
  draw: T,
  place: number,
  vectors: ReadonlyMap<string, Vector>,
  clusters: readonly Cluster[],
  typeOf: (item: T) => Type,
  keep: ReadonlySet<string> = new Set(),
): T[] {
  const placed = row.filter((item) => item.titleId !== draw.titleId);
  if (place >= params.cap_top_n || placed.length < params.cap_top_n) {
    placed.splice(place, 0, draw);
    return placed;
  }
  const find = clusterFinder(clusters);
  const head = placed.slice(0, params.cap_top_n).map((item) => ({ item, cluster: find(vectors.get(item.titleId)) }));
  const size = (cluster: number | undefined) =>
    cluster === undefined ? 0 : head.filter((entry) => entry.cluster === cluster).length;
  const own = find(vectors.get(draw.titleId));
  const mixed = new Set(placed.map(typeOf)).size > 1;
  const spare = head.filter(({ item }) => {
    const type = typeOf(item);
    const floored = mixed && type !== typeOf(draw);
    return !keep.has(item.titleId) && (!floored || head.filter((e) => typeOf(e.item) === type).length > params.type_floor);
  });
  const fullest = Math.max(...spare.map((entry) => size(entry.cluster)));
  // At the cap only a title of its own cluster makes room for it
  const victim = spare
    .filter((entry) => (size(own) >= params.cluster_cap ? entry.cluster === own : size(entry.cluster) === fullest))
    .at(-1);
  if (!victim) {
    placed.splice(params.cap_top_n, 0, draw);
    return placed;
  }
  placed.splice(placed.indexOf(victim.item), 1, draw);
  placed.splice(params.cap_top_n, 0, victim.item);
  return placed;
}

/** The taste clusters of one viewer's exemplars of each title type, which cap the split rows (SPEC §6.7). */
export function typeClusters(
  exemplars: readonly { titleId: string }[],
  typeOf: (titleId: string) => Type | undefined,
  vectors: ReadonlyMap<string, Vector>,
) {
  const of = (type: Type) =>
    clusterTaste(
      exemplars.flatMap(({ titleId }) => {
        const vector = vectors.get(titleId);
        return vector && typeOf(titleId) === type ? [{ titleId, vector: Array.from(vector) }] : [];
      }),
    );
  return { movie: of('movie'), series: of('series') };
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
