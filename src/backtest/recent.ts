import { seeded } from '../engine/clusters.js';
import { lastPlayed, wasPlayed } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { hash } from '../engine/rotation.js';
import { dislikeThreshold, dot, embedded, rescaleTaste, type ViewerTaste } from '../engine/score.js';
import { estimate } from './compare.js';
import { type Hidden, noAnswers, type TasteBuilder, type Variant } from './full.js';
import { RECALL_K } from './run.js';

// The test of recent watching beside the ratings (SPEC §9.2). Its values are not the engine's, so not in params.ts
export const RECENT_COUNT = 20;
const KEPT_PLACES = 3;
const BONUS_WEIGHT = 0.1;
const BONUS_FROM = 0.95;
const KERNEL_PERCENTILE = 0.99;
const KERNEL_WIDTH = 1 / 3;
const KERNEL_PRIOR = 1;
export const RANDOM_DRAWS = 8;

type Given = Parameters<TasteBuilder>[0];
type Entry = ReturnType<typeof embedded>[number];
type Near = Entry & { similarity: number };

/** The viewer's exemplars with the latest play, dated by the play, the latest first. */
export function recentWatches({ visible, profile, viewer, today }: Omit<Given, 'vectors'>, count = RECENT_COUNT): Set<string> {
  const titles = new Map(visible.titles.map((title) => [title.titleId, title]));
  const played = profile.exemplars.flatMap(({ titleId }) => {
    const { item, episodes, audience } = titles.get(titleId)!;
    if (!item || !wasPlayed(item, episodes, today)) return [];
    const confirmed = visible.viewers.length > 1 && audience && audience.source !== 'guess';
    return confirmed && !audience.viewerIds.includes(viewer.id) ? [] : [{ titleId, at: lastPlayed(item).getTime() }];
  });
  played.sort((a, b) => b.at - a.at || a.titleId.localeCompare(b.titleId));
  return new Set(played.slice(0, count).map(({ titleId }) => titleId));
}

const nearestFirst = (entries: readonly Entry[], candidate: Float32Array, titleId: string): Near[] =>
  entries
    .filter((entry) => entry.titleId !== titleId)
    .map((entry) => ({ ...entry, similarity: dot(candidate, entry.vector) }))
    .sort((a, b) => b.similarity - a.similarity);

function weightedMean(near: readonly Near[]) {
  const total = near.reduce((sum, { weight }) => sum + weight, 0);
  const shares = near.map(({ titleId, weight, similarity }) => ({ titleId, share: total ? (weight * similarity) / total : 0 }));
  return { mean: shares.reduce((sum, { share }) => sum + share, 0), shares };
}

type Match = ReturnType<typeof weightedMean>['shares'];

const unitVector = (vector: ArrayLike<number>) => embedded([{ titleId: '', kind: 'opinion', weight: 1 }], new Map([['', vector]]))[0]!.vector;

function tasteFrom(
  { vectors }: Given,
  candidateIds: Iterable<string>,
  match: (candidate: Float32Array, titleId: string) => { taste: number; shares: Match },
): ViewerTaste {
  const matches = [...candidateIds].flatMap((titleId) => {
    const vector = vectors.get(titleId);
    return vector ? [{ titleId, ...match(unitVector(vector), titleId) }] : [];
  });
  const rescaled = rescaleTaste(new Map(matches.map(({ titleId, taste }) => [titleId, taste])));
  return new Map(
    matches.map(({ titleId, shares }) => [
      titleId,
      { taste: rescaled.get(titleId)!, exemplars: shares.toSorted((a, b) => b.share - a.share) },
    ]),
  );
}

/** The engine's taste (SPEC §6.2) with other places for its nearest exemplars, given the nearest first. */
export const withPlaces =
  (places: (given: Given) => (near: readonly Near[]) => readonly Near[]): TasteBuilder =>
  (given, candidateIds) => {
    const exemplars = embedded(given.profile.exemplars, given.vectors);
    const antiExemplars = embedded(given.profile.antiExemplars, given.vectors);
    const threshold = dislikeThreshold(given.profile, given.vectors);
    const choose = places(given);
    return tasteFrom(given, candidateIds, (candidate, titleId) => {
      const like = weightedMean(choose(nearestFirst(exemplars, candidate, titleId)));
      const dislikes = nearestFirst(antiExemplars, candidate, titleId).slice(0, params.dislike_neighbours);
      const excess = dislikes.length ? Math.max(0, weightedMean(dislikes).mean - threshold) : 0;
      return { taste: like.mean - params.anti_weight * excess, shares: like.shares };
    });
  };

const plain = withPlaces(() => (near) => near.slice(0, params.like_neighbours));

const kept: TasteBuilder = withPlaces((given) => {
  const recent = recentWatches(given);
  return (near) => {
    const first = near.filter(({ titleId }) => recent.has(titleId)).slice(0, KEPT_PLACES);
    const taken = new Set(first.map(({ titleId }) => titleId));
    return [...first, ...near.filter(({ titleId }) => !taken.has(titleId)).slice(0, params.like_neighbours - first.length)];
  };
});

/** `taste` with the term for closeness to a recent watch added, in units of `w_taste` so that the score holds it as is. */
const withBonus =
  (taste: TasteBuilder): TasteBuilder =>
  (given, candidateIds) => {
    const recent = recentWatches(given);
    const watches = embedded(given.profile.exemplars, given.vectors).filter(({ titleId }) => recent.has(titleId));
    const base = taste(given, candidateIds);
    if (!watches.length) return base;
    const ranks = rescaleTaste(
      new Map([...base.keys()].map((titleId) => [titleId, nearestFirst(watches, unitVector(given.vectors.get(titleId)!), titleId)[0]?.similarity ?? -1])),
    );
    return new Map(
      [...base].map(([titleId, match]) => {
        const term = Math.max(0, (ranks.get(titleId)! - BONUS_FROM) / (1 - BONUS_FROM));
        return [titleId, { ...match, taste: match.taste + (BONUS_WEIGHT * term) / params.w_taste }];
      }),
    );
  };

/** The scale of the kernel: the similarity counted as near, and how far from it a title's say falls by `e`. */
export function kernelScale(entries: readonly Pick<Entry, 'vector'>[]) {
  const similarities = Float64Array.from(
    entries.flatMap((one, index) => entries.slice(index + 1).map((other) => dot(one.vector, other.vector))),
  ).sort();
  const mean = similarities.reduce((sum, value) => sum + value, 0) / similarities.length;
  const deviation = Math.sqrt(similarities.reduce((sum, value) => sum + (value - mean) ** 2, 0) / similarities.length);
  return {
    near: similarities[Math.ceil(KERNEL_PERCENTILE * similarities.length) - 1] ?? 0,
    // Fewer than two different similarities give no spread
    width: deviation * KERNEL_WIDTH || 1,
  };
}

const kernel: TasteBuilder = (given, candidateIds) => {
  const likes = embedded(given.profile.exemplars, given.vectors);
  const dislikes = embedded(given.profile.antiExemplars, given.vectors);
  const { near, width } = kernelScale([...likes, ...dislikes]);
  const say = (entries: readonly Entry[], candidate: Float32Array, titleId: string) =>
    entries
      .filter((entry) => entry.titleId !== titleId)
      .map((entry) => ({ titleId: entry.titleId, share: entry.weight * Math.exp((dot(candidate, entry.vector) - near) / width) }));
  const sum = (shares: Match) => shares.reduce((total, { share }) => total + share, 0);
  return tasteFrom(given, candidateIds, (candidate, titleId) => {
    const liked = say(likes, candidate, titleId);
    const [like, dislike] = [sum(liked), sum(say(dislikes, candidate, titleId))];
    const total = KERNEL_PRIOR + like + dislike;
    const strongest = liked.toSorted((a, b) => b.share - a.share).slice(0, params.like_neighbours);
    return { taste: (like - dislike) / total, shares: strongest.map((one) => ({ ...one, share: one.share / total })) };
  });
};

/** The four candidates, in the order of their table in SPEC §9.2. */
export const candidates: Variant[] = [
  { name: 'places', taste: kept },
  { name: 'bonus', taste: withBonus(plain) },
  { name: 'kernel', taste: kernel },
  { name: 'kernel and bonus', taste: withBonus(kernel) },
];

const libraryIds = ({ visible }: Given) => new Set(visible.titles.flatMap(({ titleId, item }) => (item ? [titleId] : [])));

/** Takes the nearest from as many exemplars as the library holds, chosen at random. */
const randomPick = (draw: number): Variant => ({
  name: `random pick, draw ${draw}`,
  taste: withPlaces((given) => {
    const library = libraryIds(given);
    const ids = given.profile.exemplars.map(({ titleId }) => titleId).sort();
    const random = seeded(hash(`pick:${draw}:${given.viewer.id}`));
    const count = ids.filter((titleId) => library.has(titleId)).length;
    const chosen = new Set(Array.from({ length: count }, () => ids.splice(Math.floor(random() * ids.length), 1)[0]!));
    return (near) => near.filter(({ titleId }) => chosen.has(titleId)).slice(0, params.like_neighbours);
  }),
});

/** Where the lost next watches come from (SPEC §9.2). */
export const mechanism = {
  noAnswers,
  libraryPick: {
    name: 'library pick',
    taste: withPlaces((given) => {
      const library = libraryIds(given);
      return (near) => near.filter(({ titleId }) => library.has(titleId)).slice(0, params.like_neighbours);
    }),
  },
  random: Array.from({ length: RANDOM_DRAWS }, (_, index) => randomPick(index + 1)),
  others: [
    {
      name: 'recent watches alone',
      taste: withPlaces((given) => {
        const recent = recentWatches(given);
        return (near) => near.filter(({ titleId }) => recent.has(titleId)).slice(0, params.like_neighbours);
      }),
    },
    {
      name: '10 places each',
      taste: withPlaces((given) => {
        const library = libraryIds(given);
        return (near) =>
          [true, false].flatMap((own) => near.filter(({ titleId }) => library.has(titleId) === own).slice(0, params.like_neighbours));
      }),
    },
    {
      name: 'every weight 1',
      taste: (given, candidateIds) => {
        const same = <T extends { weight: number }>(entries: T[]) => entries.map((entry) => ({ ...entry, weight: 1 }));
        const profile = { ...given.profile, exemplars: same(given.profile.exemplars), antiExemplars: same(given.profile.antiExemplars) };
        return plain({ ...given, profile }, candidateIds);
      },
    },
  ],
} satisfies { noAnswers: Variant; libraryPick: Variant; random: Variant[]; others: Variant[] };

/** How many of a title's nearest exemplars are recent watches, and its percentile by closeness to the nearest one. */
export function placesOfRecent(given: Given, titleIds: readonly string[], pool: readonly string[]) {
  const recent = recentWatches(given);
  const exemplars = embedded(given.profile.exemplars, given.vectors);
  const watches = exemplars.filter(({ titleId }) => recent.has(titleId));
  const closeness = (titleId: string) => nearestFirst(watches, unitVector(given.vectors.get(titleId)!), titleId)[0]?.similarity ?? -1;
  const ranks = rescaleTaste(new Map([...new Set([...pool, ...titleIds])].map((titleId) => [titleId, closeness(titleId)])));
  return titleIds.map((titleId) => ({
    places: nearestFirst(exemplars, unitVector(given.vectors.get(titleId)!), titleId)
      .slice(0, params.like_neighbours)
      .filter((entry) => recent.has(entry.titleId)).length,
    closeness: ranks.get(titleId)!,
    expected: (params.like_neighbours * watches.length) / exemplars.length,
  }));
}

/** The chance of a split at least as uneven as this one, both ways. */
export function signTest(gained: number, lost: number): number {
  const count = gained + lost;
  let [ways, tail] = [1, 0];
  for (let i = 0; i <= Math.min(gained, lost); i++) {
    tail += ways;
    ways = (ways * (count - i)) / (i + 1);
  }
  return Math.min(1, (2 * tail) / 2 ** count);
}

const inTop = ({ rank }: Hidden) => (rank !== undefined && rank <= RECALL_K ? 1 : 0);
const log2Rank = ({ rank, poolSize }: Hidden) => Math.log2(rank ?? poolSize + 1);

/**
 * A variant against the base over the hidden titles of every viewer. A title hidden for two viewers is one watch: it
 * is drawn whole, and counts as gained or lost once, by the sum of its changes.
 */
export function watchFigures(base: readonly Hidden[], other: readonly Hidden[]) {
  const titles = [...Map.groupBy(base.map((one, index) => ({ one, other: other[index]! })), ({ one }) => one.titleId).values()];
  const changes = titles.map((pairs) => pairs.reduce((sum, pair) => sum + inTop(pair.other) - inTop(pair.one), 0));
  const mean = (of: (hidden: Hidden) => number) => (drawn: Uint32Array): [number, number] => {
    let [count, first, second] = [0, 0, 0];
    titles.forEach((pairs, index) => {
      for (const pair of pairs) {
        count += drawn[index]!;
        first += drawn[index]! * of(pair.one);
        second += drawn[index]! * of(pair.other);
      }
    });
    return [first / count, second / count];
  };
  const gained = changes.filter((change) => change > 0).length;
  const lost = changes.filter((change) => change < 0).length;
  const hits = (side: readonly Hidden[]) => side.reduce((sum, hidden) => sum + inTop(hidden), 0);
  return {
    hidden: base.length,
    titles: titles.length,
    hits: [hits(base), hits(other)] as const,
    gained,
    lost,
    p: signTest(gained, lost),
    recall: estimate(`recall@${RECALL_K}`, titles.length, mean(inTop)),
    logRank: estimate('mean log2 rank', titles.length, mean(log2Rank)),
  };
}
