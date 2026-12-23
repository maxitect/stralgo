import { describe, expect, it } from 'vitest';
import type { RankerInput } from './baselines.js';
import { holdOut, isHeldOut, MIN_PAIRS, orderedPairs, pairOrder } from './opinion-order.js';
import { backtest, type Data, rankers } from './run.js';
import { day, inputs } from './test-history.js';

type Opinion = NonNullable<Data['inputs']['titles'][number]['opinions']>[number];

const [alex, sam] = [1, 2];
const said = (opinion: Opinion['opinion'], viewerId = alex): Opinion => ({ viewerId, opinion, updatedAt: day(30) });
const date = day(31);

/** Ids the measure holds out, and ids it keeps */
const ids = Array.from({ length: 400 }, (_, index) => `c${index}`);
const held = ids.filter(isHeldOut);
const kept = ids.filter((titleId) => !isHeldOut(titleId));

/** 20 finished films, and the other answered titles as candidates of the catalogue. */
function data(answers: Record<string, Opinion[]> = {}): Data {
  const history = inputs(20);
  const films = history.titles.map((title) => ({ ...title, opinions: answers[title.titleId] ?? [] }));
  const others = Object.entries(answers)
    .filter(([titleId]) => !films.some((title) => title.titleId === titleId))
    .map(([titleId, opinions]) => ({ titleId, snapshots: [], episodes: [], seen: [], opinions }));
  const titles = [...films, ...others];
  const all = titles.map((title) => title.titleId);
  return {
    inputs: { ...history, titles },
    vectors: new Map(all.map((titleId) => [titleId, Float32Array.of(1)])),
    ratings: new Map(all.map((titleId) => [titleId, { averageRating: 7, voteCount: 5000 }])),
    means: { movie: 7, series: 7 },
    links: [],
    titles: all.map((imdbId) => ({
      imdbId,
      type: 'movie' as const,
      name: `Name of ${imdbId}`,
      releaseDate: '2015-01-01',
      homeReleaseDate: null,
    })),
  };
}

const spy = (seen: RankerInput[], order: (input: RankerInput) => string[] = () => []) => [
  { name: 'spy', rank: (input: RankerInput) => (seen.push(input), order(input)) },
];

/** What a ranker can read of the history */
const shown = ({ visible, profile, links }: RankerInput) => JSON.stringify([visible, profile, links]);

describe('a hidden title', () => {
  // f20 is the latest, so it is hidden. f01 is before the cutoff
  const answers = { f20: [said('disliked'), said('liked', sam)], f01: [said('liked')] };

  it('reaches no ranker through its answers, whoever gave them', () => {
    const seen: RankerInput[] = [];
    backtest(data(answers), { date, rankers: spy(seen) });
    const [first] = seen;
    expect(shown(first!)).not.toContain('f20');
    expect(first!.visible.titles.find((title) => title.titleId === 'f01')!.opinions).toHaveLength(1);
    expect(first!.pool.has('f20')).toBe(true);
  });

  it('leaves an answered candidate out of the answering viewer\'s ranking, and a skipped one in it', () => {
    const seen: RankerInput[] = [];
    backtest(data({ [kept[0]!]: [said('disliked')], [kept[1]!]: [said('skip')] }), { date, rankers: spy(seen) });
    const [mine, theirs] = seen;
    expect([mine!.pool.has(kept[0]!), mine!.pool.has(kept[1]!)]).toEqual([false, true]);
    expect([theirs!.pool.has(kept[0]!), theirs!.pool.has(kept[1]!)]).toEqual([true, true]);
  });
});

describe('holdOut', () => {
  it('takes about a quarter of the answers, the same ones every time', () => {
    expect(held.length).toBeGreaterThan(70);
    expect(held.length).toBeLessThan(130);
    const answers = Object.fromEntries(ids.map((titleId) => [titleId, [said('liked'), said('disliked', sam)]]));
    const split = holdOut(data(answers).inputs, alex);
    expect(split.held.map(({ titleId }) => titleId)).toEqual(held);
    expect(split.answered).toBe(ids.length);
    expect(split.visible.titles.some((title) => held.includes(title.titleId))).toBe(false);
  });

  it('counts no skip as an answer', () => {
    expect(holdOut(data({ [held[0]!]: [said('skip')] }).inputs, alex).answered).toBe(0);
  });
});

describe('pairOrder', () => {
  const opinions = ['favourite', 'liked', 'interested', 'liked', 'liked', 'disliked', 'not_interested'] as const;
  const pairs = orderedPairs(opinions.map((opinion, index) => ({ titleId: 'abcdefg'[index]!, opinion })));
  const placed = (order: string) => new Map([...order].map((titleId, index) => [titleId, index + 1]));

  it('pairs the liked with the disliked, and a favourite with the merely liked apart', () => {
    expect(pairs.liked).toHaveLength(10);
    expect(pairs.favourite).toHaveLength(3);
  });

  it('gives 1 for a perfect order, 0 for a reversed one and a half for none', () => {
    expect(pairOrder(pairs.liked, placed('abcdefg'))).toBe(1);
    expect(pairOrder(pairs.liked, placed('gfedcba'))).toBe(0);
    expect(pairOrder(pairs.liked, new Map())).toBe(0.5);
  });

  it('gives nothing for too few pairs', () => {
    expect(pairOrder(pairs.liked.slice(0, MIN_PAIRS - 1), placed('abcdefg'))).toBeUndefined();
  });
});

describe('the opinion order of the backtest', () => {
  const likes = held.slice(0, 5);
  const dislikes = held.slice(5, 7);
  const answers = Object.fromEntries([
    ...likes.map((titleId): [string, Opinion[]] => [titleId, [said('liked')]]),
    ...dislikes.map((titleId): [string, Opinion[]] => [titleId, [said('disliked')]]),
  ]);
  const first = (top: string[]) => (input: RankerInput) => [...top, ...[...input.pool].filter((id) => !top.includes(id))];

  it.each([
    [likes, '1.000'],
    [dislikes, '0.000'],
  ])('reports the share of pairs a ranker orders, for each viewer', (top, share) => {
    const [mine, theirs] = backtest(data(answers), { date, rankers: spy([], first(top)) }).split('\n\n');
    expect(mine).toContain('opinion order: 7 of 7 answers held out, 0 of them outside the pool');
    expect(mine).toContain('liked over disliked 10, favourite over liked 0');
    expect(mine).toMatch(new RegExp(`spy +${share} +n/a$`));
    expect(theirs).toContain('opinion order: 0 of 0 answers held out');
    expect(theirs).toMatch(/spy +n\/a +n\/a$/);
  });

  it('gives a ranker a profile without the held out answers, and their titles as candidates', () => {
    const seen: RankerInput[] = [];
    backtest(data(answers), { date, rankers: spy(seen) });
    const order = seen[1]!;
    for (const titleId of held.slice(0, 7)) {
      expect(shown(order)).not.toContain(`"${titleId}"`);
      expect(order.pool.has(titleId)).toBe(true);
    }
    expect(order.today).toEqual(date);
  });

  it('prints n/a for every ranker with no answers', () => {
    const [mine] = backtest(data(), { date, rankers }).split('\n\n');
    for (const { name } of rankers) expect(mine).toMatch(new RegExp(`${name} +n/a +n/a$`, 'm'));
  });
});
