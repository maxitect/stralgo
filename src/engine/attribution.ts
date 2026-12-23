import { params } from './params.js';

interface Labelled {
  titleId: string;
  vector: number[];
  viewerIds: number[];
}

export function cosine(a: readonly number[], b: readonly number[]) {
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
