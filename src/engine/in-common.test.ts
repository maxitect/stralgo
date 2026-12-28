import { describe, expect, it } from 'vitest';
import type { opinion } from '../db/schema/index.js';
import { askedOfOthers, PAIR_GROUPS, pairGroup, sortPairs, standOut, takeTurns } from './in-common.js';

const [alex, sam, robin] = [1, 2, 3];
type Opinion = (typeof opinion.enumValues)[number];
const EVERY = ['favourite', 'loved', 'liked', 'fine', 'disliked', 'interested', 'not_interested', 'skip'] satisfies Opinion[];
const answer = (titleId: string, viewerId: number, given: Opinion) => ({ titleId, viewerId, opinion: given });

describe('what another rated', () => {
  const votes = new Map([['fine', 900], ['liked', 800], ['loved', 700], ['disliked', 500], ['favourite', 600], ['liked-better-known', 850]]);
  const theirs = (['fine', 'liked', 'loved', 'disliked', 'favourite'] as const).map((id) => answer(id, sam, id));

  it('gives the favourites and the disliked first, then loved, liked and fine, and among each the best known', () => {
    const answers = [...theirs, answer('liked-better-known', sam, 'liked')];
    expect(askedOfOthers(answers, alex, votes)).toEqual(['favourite', 'disliked', 'loved', 'liked-better-known', 'liked', 'fine']);
  });

  it('leaves out what the viewer answered or skipped, and what the other would only watch or skipped', () => {
    const answers = [
      answer('favourite', sam, 'favourite'),
      answer('loved', sam, 'loved'),
      answer('liked', sam, 'liked'),
      answer('would', sam, 'interested'),
      answer('wouldnt', sam, 'not_interested'),
      answer('skipped', sam, 'skip'),
      answer('favourite', alex, 'not_interested'),
      answer('loved', alex, 'skip'),
    ];
    expect(askedOfOthers(answers, alex, votes)).toEqual(['liked']);
    // Sam has answered each of their own
    expect(askedOfOthers(answers, sam, votes)).toEqual([]);
  });

  it('takes the most telling answer of several others', () => {
    const answers = [answer('a', sam, 'fine'), answer('a', robin, 'favourite'), answer('b', sam, 'loved')];
    expect(askedOfOthers(answers, alex, new Map())).toEqual(['a', 'b']);
  });

  it('has nothing to ask a household of one', () => {
    expect(askedOfOthers([answer('a', alex, 'loved')], alex, new Map())).toEqual([]);
  });
});

describe('taking turns', () => {
  it('gives every second card to the others, first of all, and fills in from whatever is left', () => {
    expect(takeTurns(['a', 'b', 'c'], ['1'], 2, 0)).toEqual(['a', '1', 'b', 'c']);
    expect(takeTurns(['a'], ['1', '2', '3'], 2, 0)).toEqual(['a', '1', '2', '3']);
    expect(takeTurns([], ['1', '2'], 2, 0)).toEqual(['1', '2']);
    expect(takeTurns(['a'], [], 2, 1)).toEqual(['a']);
  });

  it('goes on where the cards already held left off', () => {
    expect(takeTurns(['a', 'b'], ['1', '2'], 2, 3)).toEqual(['1', 'a', '2', 'b']);
  });
});

describe('two answers about one title', () => {
  const likes = ['favourite', 'loved', 'liked'];
  const expected = (first: Opinion, second: Opinion) => {
    if (first === 'skip' || second === 'skip') return undefined;
    if (likes.includes(first) && likes.includes(second)) return 'bothLiked';
    if (first === 'disliked' && second === 'disliked') return 'bothDisliked';
    if (likes.includes(first) && ['fine', 'disliked'].includes(second)) return 'firstLikedSecondNot';
    if (likes.includes(second) && ['fine', 'disliked'].includes(first)) return 'secondLikedFirstNot';
    if (likes.includes(first) && second === 'interested') return 'firstLikedSecondWould';
    if (likes.includes(second) && first === 'interested') return 'secondLikedFirstWould';
    return 'rest';
  };

  it.each(EVERY.flatMap((first) => EVERY.map((second) => [first, second] as const)))(
    'puts %s and %s in its group',
    (first, second) => expect(pairGroup(first, second)).toBe(expected(first, second)),
  );

  it('sorts the titles both answered, each once, so that the groups add up to them', () => {
    const answers = EVERY.flatMap((first) =>
      EVERY.flatMap((second) => {
        const id = `${first}+${second}`;
        return [answer(id, alex, first), answer(id, sam, second)];
      }),
    );
    answers.push(answer('only-alex', alex, 'loved'), answer('only-sam', sam, 'loved'), answer('third', robin, 'loved'));
    const groups = sortPairs(answers, alex, sam);
    const sorted = PAIR_GROUPS.flatMap((group) => groups[group].map(({ titleId }) => titleId));
    // Every pair of answers but those with a skip
    expect(sorted).toHaveLength((EVERY.length - 1) ** 2);
    expect(new Set(sorted).size).toBe(sorted.length);
    expect(groups.firstLikedSecondWould).toContainEqual({ titleId: 'loved+interested', first: 'loved', second: 'interested' });
  });

  it('puts the most telling pair of a group first, then the best known', () => {
    const pair = (id: string, first: Opinion, second: Opinion) => [answer(id, alex, first), answer(id, sam, second)];
    const answers = [...pair('a', 'liked', 'liked'), ...pair('b', 'favourite', 'loved'), ...pair('c', 'liked', 'liked')];
    expect(sortPairs(answers, alex, sam, new Map([['c', 5]])).bothLiked.map(({ titleId }) => titleId)).toEqual(['b', 'c', 'a']);
  });
});

describe('what stands out', () => {
  const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, at) => `${prefix}${at}`);
  const group = ids('g', 10);
  const rated = [...group, ...ids('r', 30)];

  it('names what is more common in the group than among all the two rated', () => {
    const features = new Map([
      // Everywhere, so it says nothing
      ['everywhere', new Set(rated)],
      // 4 of the group's 10, and 4 of 40 in all
      ['here', new Set(group.slice(0, 4))],
      // 6 of 10, and 8 of 40
      ['more', new Set([...group.slice(0, 6), 'r0', 'r1'])],
      // Too few to say anything of
      ['two', new Set(group.slice(0, 2))],
    ]);
    expect(standOut(group, rated, features)).toEqual(['more', 'here']);
  });

  it('says nothing of a small group', () => {
    expect(standOut(group.slice(0, 9), rated, new Map([['here', new Set(group)]]))).toEqual([]);
  });

  it('names only the further above of two that say the same more widely or narrowly', () => {
    const features = new Map([
      ['wide', new Set(group.slice(0, 7))],
      ['narrow', new Set(group.slice(0, 5))],
      ['other', new Set(group.slice(5, 9))],
    ]);
    const akin = (one: string, other: string) => one !== 'other' && other !== 'other';
    expect(standOut(group, rated, features)).toEqual(['wide', 'narrow', 'other']);
    expect(standOut(group, rated, features, { akin })).toEqual(['wide', 'other']);
  });

  it('counts a franchise once', () => {
    const franchise = (id: string) => (['g0', 'g1', 'g2', 'g3'].includes(id) ? 'g0' : id);
    const features = new Map([['cast', new Set(['g0', 'g1', 'g2', 'g3'])]]);
    expect(standOut([...group, ...ids('h', 3)], rated, features, { countedAs: franchise })).toEqual([]);
  });
});
