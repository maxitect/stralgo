// SPEC §8.3, "What you keep turning down": the groups of titles a viewer turns down nearly always.

import type { conceptTastes, tasteOffers, titleOpinions, titles } from '../db/schema/index.js';
import { params } from './params.js';
import { isWider, narrowed } from './placed.js';

type Key = (typeof conceptTastes.$inferSelect)['concept'];
type Answer = Pick<typeof titleOpinions.$inferSelect, 'titleId' | 'opinion' | 'updatedAt'>;
type Offer = Pick<typeof tasteOffers.$inferSelect, 'offeredOn' | 'rateAt' | 'tastesAt' | 'keptAt'> & { concept: Key };

export type RefusalInputs = {
  /** What the viewer said of titles. */
  answers: readonly Answer[];
  /** The titles of every category and keyword that can be offered. Of two that are as good, the earlier is offered. */
  groups: ReadonlyMap<Key, ReadonlySet<string>>;
  /** What they said of the groups themselves. */
  said: readonly Pick<typeof conceptTastes.$inferSelect, 'concept' | 'answer'>[];
  /** The titles that a `never` of theirs keeps out already. */
  never: ReadonlySet<string>;
  /** What they were told already, and whether they asked to go on being asked. */
  offers: readonly Offer[];
  /** The titles that can be asked about: those with `min_votes`. */
  askable: ReadonlySet<string>;
  franchises: ReadonlyMap<string, NonNullable<(typeof titles.$inferSelect)['collectionId']>>;
};

/** `refused` of the `asked` titles were turned down. A `never` would keep out `titleIds`. */
export type Refused = { key: Key; refused: number; asked: number; titleIds: string[] };

/** Whether an answer turns the title down. */
export const against = ({ opinion }: Pick<Answer, 'opinion'>) => opinion === 'not_interested' || opinion === 'disliked';

/** Wilson's interval for a share. */
function interval(hits: number, of: number) {
  const z = params.refused_interval_z;
  const share = hits / of;
  const middle = (share + z ** 2 / (2 * of)) / (1 + z ** 2 / of);
  const half = (z / (1 + z ** 2 / of)) * Math.sqrt((share * (1 - share)) / of + z ** 2 / (4 * of ** 2));
  return { share, low: middle - half, high: middle + half };
}

/** The least that the first share is above the second, by Newcombe's interval for the difference of two. */
function leastAbove(inside: Tally, outside: Tally) {
  if (!outside.asked) return 0;
  const [a, b] = [interval(inside.refused, inside.asked), interval(outside.refused, outside.asked)];
  return a.share - b.share - Math.hypot(a.share - a.low, b.high - b.share);
}

type Tally = { refused: number; asked: number };

/** The groups the viewer turns down nearly always, the one to offer first. */
export function refusedGroups({ answers, groups, said, never, offers, askable, franchises }: RefusalInputs): Refused[] {
  const given = answers.filter(({ opinion }) => opinion !== 'skip');
  const spoken = said.filter(({ answer }) => answer !== 'skip');
  const answered = new Set(spoken.map(({ concept }) => concept));
  const held = spoken.filter(({ answer }) => answer === 'never' || answer === 'less').map(({ concept }) => concept);
  const left = narrowed(answered, groups);
  const kept = new Map<Key, Date>();
  for (const { concept, keptAt } of offers) if (keptAt && !(keptAt < (kept.get(concept) ?? keptAt))) kept.set(concept, keptAt);

  // A franchise counts once, and against only where all that was answered of it is
  const tally = (list: readonly Answer[]): Tally => {
    const units = Map.groupBy(list, ({ titleId }) => franchises.get(titleId) ?? titleId);
    return { asked: units.size, refused: [...units.values()].filter((unit) => unit.every(against)).length };
  };
  // A refusal says nothing new once a `never` keeps the title out, or the viewer heard of it and asked to go on
  const spent = (answer: Answer, key: Key) =>
    against(answer) &&
    (never.has(answer.titleId) ||
      [...kept].some(([concept, at]) => concept !== key && answer.updatedAt <= at && groups.get(concept)?.has(answer.titleId)));

  return [...left]
    .flatMap(([key, titleIds]) => {
      if (answered.has(key) || held.some((wider) => isWider(wider, key))) return [];
      const mine = given.filter(({ titleId }) => titleIds.has(titleId));
      if (mine.length < params.refused_min_titles) return [];
      if (mine.some(({ opinion }) => opinion === 'loved' || opinion === 'favourite')) return [];
      const inside = tally(mine.filter((one) => !spent(one, key)));
      const since = kept.get(key);
      const fresh = since ? tally(mine.filter(({ updatedAt }) => updatedAt > since)).asked : inside.asked;
      if (fresh < params.refused_min_titles || inside.asked < params.refused_min_titles) return [];
      if (inside.refused / inside.asked < params.refused_min_share) return [];
      if (leastAbove(inside, tally(given.filter(({ titleId }) => !titleIds.has(titleId)))) <= 0) return [];
      const asked = new Set(mine.map(({ titleId }) => titleId));
      const unasked = [...titleIds].filter((titleId) => askable.has(titleId) && !asked.has(titleId) && !never.has(titleId)).length;
      return [
        {
          one: {
            key,
            refused: mine.filter(against).length,
            asked: mine.length,
            titleIds: [...titleIds].filter((titleId) => !never.has(titleId)),
          },
          worth: inside.refused / (inside.asked + unasked) ** params.refused_size_power,
        },
      ];
    })
    .sort((a, b) => b.worth - a.worth)
    .map(({ one }) => one);
}

type Page = 'rate' | 'tastes';

/** Whether the page has told of the day's offer, or it was declined. */
export const isTold = (page: Page, { keptAt, rateAt, tastesAt }: Pick<Offer, 'keptAt' | 'rateAt' | 'tastesAt'>) =>
  !!keptAt || !!(page === 'rate' ? rateAt : tastesAt);

/**
 * What one page offers the viewer, such as what they keep turning down, on the day `today`: one a day, once on each page, and
 * the same on both. `fitting` is what fits now, the first to offer first.
 */
export function offerFor<One extends { key: Key }>(page: Page, today: string, offers: readonly Offer[], fitting: readonly One[]): One | undefined {
  const told = offers.find(({ offeredOn }) => offeredOn === today);
  if (!told) return fitting[0];
  if (isTold(page, told)) return undefined;
  return fitting.find(({ key }) => key === told.concept);
}
