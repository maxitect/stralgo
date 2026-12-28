import type { titleOpinions, viewers } from '../db/schema/index.js';
import { params } from './params.js';
import { isSeenAnswer, type SEEN_ANSWERS } from './seen.js';

type ViewerId = (typeof viewers.$inferSelect)['id'];
type Opinion = (typeof titleOpinions.$inferSelect)['opinion'];
type Answer = Pick<typeof titleOpinions.$inferSelect, 'titleId' | 'viewerId' | 'opinion'>;

/** The most telling first: what was loved all-time or disliked, then loved, liked and fine. */
const telling: Record<(typeof SEEN_ANSWERS)[number], number> = { favourite: 0, disliked: 0, loved: 1, liked: 2, fine: 3 };

/**
 * The titles the other viewers have rated as seen and this one has not answered, a skip being an answer: the most
 * telling first, and among those the best known (SPEC §8.3).
 */
export function askedOfOthers(answers: readonly Answer[], viewerId: ViewerId, votes: ReadonlyMap<string, number>): string[] {
  const own = new Set(answers.flatMap((one) => (one.viewerId === viewerId ? [one.titleId] : [])));
  const best = new Map<string, number>();
  for (const { titleId, opinion } of answers) {
    if (own.has(titleId) || !isSeenAnswer(opinion)) continue;
    best.set(titleId, Math.min(telling[opinion], best.get(titleId) ?? Infinity));
  }
  return [...best]
    .sort(([a, tierA], [b, tierB]) => tierA - tierB || (votes.get(b) ?? 0) - (votes.get(a) ?? 0) || a.localeCompare(b))
    .map(([titleId]) => titleId);
}

/**
 * Every `every`th card is one of `others`, the rest come from `rest`, and either fills in once the other is used up.
 * `before` is how many cards the viewer already holds, so that the turns go on where they were.
 */
export function takeTurns<Card>(others: readonly Card[], rest: readonly Card[], every: number, before: number): Card[] {
  const found: Card[] = [];
  let other = 0;
  let next = 0;
  while (other < others.length || next < rest.length) {
    const theirTurn = (before + found.length) % every === 0;
    found.push(other < others.length && (theirTurn || next >= rest.length) ? others[other++]! : rest[next++]!);
  }
  return found;
}

/**
 * The groups of two viewers' answers to one title, in the order the page shows them. `rest` holds every other pair, such
 * as two who found it fine, or one who saw it and one who would not watch it.
 */
export const PAIR_GROUPS = [
  'bothLiked',
  'bothDisliked',
  'firstLikedSecondNot',
  'secondLikedFirstNot',
  'firstLikedSecondWould',
  'secondLikedFirstWould',
  'rest',
] as const;
export type PairGroup = (typeof PAIR_GROUPS)[number];

const likes = (opinion: Opinion) => opinion === 'favourite' || opinion === 'loved' || opinion === 'liked';
const not = (opinion: Opinion) => opinion === 'disliked' || opinion === 'fine';

/** Where a title answered by both stands. A skip is no answer about it. */
export function pairGroup(first: Opinion, second: Opinion): PairGroup | undefined {
  if (first === 'skip' || second === 'skip') return undefined;
  if (likes(first) && likes(second)) return 'bothLiked';
  if (first === 'disliked' && second === 'disliked') return 'bothDisliked';
  if (likes(first) && not(second)) return 'firstLikedSecondNot';
  if (likes(second) && not(first)) return 'secondLikedFirstNot';
  if (likes(first) && second === 'interested') return 'firstLikedSecondWould';
  if (likes(second) && first === 'interested') return 'secondLikedFirstWould';
  return 'rest';
}

export type Pair = { titleId: string; first: Opinion; second: Opinion };

/** The titles both viewers answered, each in its group with both answers, the most telling pair first. */
export function sortPairs(
  answers: readonly Answer[],
  firstId: ViewerId,
  secondId: ViewerId,
  votes: ReadonlyMap<string, number> = new Map(),
): Record<PairGroup, Pair[]> {
  const of = (viewerId: ViewerId) =>
    new Map(answers.flatMap((one) => (one.viewerId === viewerId ? [[one.titleId, one.opinion] as const] : [])));
  const second = of(secondId);
  const weight = (opinion: Opinion) => (isSeenAnswer(opinion) ? telling[opinion] : Object.keys(telling).length);
  const groups = Object.fromEntries(PAIR_GROUPS.map((group) => [group, [] as Pair[]])) as Record<PairGroup, Pair[]>;
  const pairs = [...of(firstId)]
    .flatMap(([titleId, first]) => (second.has(titleId) ? [{ titleId, first, second: second.get(titleId)! }] : []))
    .sort(
      (a, b) =>
        weight(a.first) + weight(a.second) - weight(b.first) - weight(b.second) ||
        (votes.get(b.titleId) ?? 0) - (votes.get(a.titleId) ?? 0) ||
        a.titleId.localeCompare(b.titleId),
    );
  for (const pair of pairs) {
    const group = pairGroup(pair.first, pair.second);
    if (group) groups[group].push(pair);
  }
  return groups;
}

/**
 * The features, such as genres or people, that are more common among the titles of a group than among all that the two
 * rated, the furthest above that first. A small group says nothing, nor does a feature few of its titles have.
 * `countedAs` gives titles that count as one, such as a franchise, and `akin` says which features say the same more
 * widely or narrowly: only the first of those is named.
 */
export function standOut<Feature>(
  group: readonly string[],
  rated: readonly string[],
  features: ReadonlyMap<Feature, ReadonlySet<string>>,
  {
    countedAs = (titleId) => titleId,
    akin = () => false,
  }: { countedAs?: (titleId: string) => string; akin?: (one: Feature, other: Feature) => boolean } = {},
): Feature[] {
  const all = new Set(rated.map(countedAs)).size;
  const within = new Set(group.map(countedAs)).size;
  if (within < params.common_stand_out_min_group) return [];
  return [...features]
    .flatMap(([feature, titles]) => {
      const counted = (ids: readonly string[]) => new Set(ids.filter((id) => titles.has(id)).map(countedAs)).size;
      const here = counted(group);
      const expected = (within * counted(rated)) / all;
      if (here < params.common_stand_out_min_titles || here < expected * params.common_stand_out_lift) return [];
      return [{ feature, above: here - expected }];
    })
    .sort((a, b) => b.above - a.above || String(a.feature).localeCompare(String(b.feature)))
    .map(({ feature }) => feature)
    .reduce<Feature[]>((named, feature) => (named.some((one) => akin(one, feature)) ? named : [...named, feature]), [])
    .slice(0, params.common_stand_out_shown);
}
