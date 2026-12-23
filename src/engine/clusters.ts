import { params } from './params.js';

type Point = { titleId: string; vector: readonly number[] };

// Mulberry32: a small seeded generator, so that equal inputs give equal clusters
export function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const squaredDistance = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, i) => sum + (value - b[i]!) ** 2, 0);

export const unit = (vector: readonly number[]) => {
  const length = Math.hypot(...vector) || 1;
  return vector.map((value) => value / length);
};

const mean = (vectors: readonly (readonly number[])[]) =>
  vectors[0]!.map((_, i) => vectors.reduce((sum, vector) => sum + vector[i]!, 0) / vectors.length);

export const nearest = (vector: readonly number[], centroids: readonly (readonly number[])[]) =>
  centroids.reduce(
    (best, centroid, i) => (squaredDistance(vector, centroid) < squaredDistance(vector, centroids[best]!) ? i : best),
    0,
  );

// k-means++: each further centroid is drawn in proportion to its squared distance from those chosen
function initialCentroids(vectors: readonly (readonly number[])[], k: number, random: () => number) {
  const centroids = [vectors[Math.floor(random() * vectors.length)]!];
  while (centroids.length < k) {
    const distances = vectors.map((vector) => squaredDistance(vector, centroids[nearest(vector, centroids)]!));
    let target = random() * distances.reduce((sum, distance) => sum + distance, 0);
    const index = distances.findIndex((distance) => (target -= distance) < 0);
    centroids.push(vectors[Math.max(0, index)]!);
  }
  return centroids;
}

/** The cluster of each vector, and the sum of squared distances to the centroids. */
function kMeans(vectors: readonly (readonly number[])[], k: number, random: () => number) {
  let centroids = initialCentroids(vectors, k, random);
  let labels = vectors.map((vector) => nearest(vector, centroids));
  for (let i = 0; i < params.cluster_max_iterations; i++) {
    centroids = centroids.map((centroid, cluster) => {
      const members = vectors.filter((_, index) => labels[index] === cluster);
      return members.length ? mean(members) : centroid;
    });
    const next = vectors.map((vector) => nearest(vector, centroids));
    const settled = next.every((label, index) => label === labels[index]);
    labels = next;
    if (settled) break;
  }
  const inertia = vectors.reduce((sum, vector, i) => sum + squaredDistance(vector, centroids[labels[i]!]!), 0);
  return { labels, inertia };
}

/** The mean silhouette width. A point alone in its cluster scores 0. */
function silhouette(distances: readonly (readonly number[])[], labels: readonly number[]) {
  const clusters = [...new Set(labels)];
  const total = labels.reduce((sum, own, i) => {
    const toCluster = (cluster: number) => {
      const others = distances[i]!.filter((_, j) => j !== i && labels[j] === cluster);
      return others.length ? others.reduce((a, b) => a + b, 0) / others.length : undefined;
    };
    const within = toCluster(own);
    if (within === undefined) return sum;
    const between = Math.min(...clusters.filter((cluster) => cluster !== own).map((cluster) => toCluster(cluster)!));
    return sum + (between - within) / (Math.max(within, between) || 1);
  }, 0);
  return total / labels.length;
}

function chooseLabels(vectors: readonly (readonly number[])[]) {
  const distances = vectors.map((a) => vectors.map((b) => Math.sqrt(squaredDistance(a, b))));
  let best: { labels: number[]; score: number } | undefined;
  for (let k = params.cluster_k_min; k <= Math.min(params.cluster_k_max, vectors.length - 1); k++) {
    const random = seeded(params.cluster_seed + k);
    const { labels } = Array.from({ length: params.cluster_restarts }, () => kMeans(vectors, k, random)).reduce((a, b) =>
      b.inertia < a.inertia ? b : a,
    );
    // Repeated vectors can leave a cluster empty, which puts `k` below the range
    if (new Set(labels).size < params.cluster_k_min) continue;
    const score = silhouette(distances, labels);
    if (!best || score > best.score) best = { labels, score };
  }
  return best?.labels ?? vectors.map(() => 0);
}

/**
 * k-means over the unit vectors, with `k` chosen by silhouette score in the SPEC §5.3 range. Too few vectors to
 * compare give one cluster. Largest cluster first.
 */
export function clusterTaste(points: readonly Point[]) {
  if (!points.length) return [];
  const sorted = [...points].sort((a, b) => a.titleId.localeCompare(b.titleId));
  const vectors = sorted.map((point) => unit(point.vector));
  const labels = chooseLabels(vectors);
  return [...new Set(labels)]
    .map((cluster) => ({
      centroid: mean(vectors.filter((_, i) => labels[i] === cluster)),
      titleIds: sorted.filter((_, i) => labels[i] === cluster).map((point) => point.titleId),
    }))
    .sort((a, b) => b.titleIds.length - a.titleIds.length || a.titleIds[0]!.localeCompare(b.titleIds[0]!));
}
