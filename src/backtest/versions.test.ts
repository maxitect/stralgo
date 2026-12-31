import { describe, expect, it } from 'vitest';
import { seeded } from '../engine/clusters.js';
import { params } from '../engine/params.js';
import { answersNeeded, seenFrom, sharesOfYes, tell, versionAnswers } from './versions.js';

type Answer = Parameters<typeof sharesOfYes>[0][number];
const many = (side: Answer['side'], yes: number, count: number, viewerId = 1): Answer[] =>
  Array.from({ length: count }, (_, i) => ({
    viewerId,
    version: 'standard',
    titleId: `${side}${i}`,
    side,
    verdict: i < yes ? 'yes' : 'no',
  }));

describe('the report on a version', () => {
  it('gives the share of yes of each side and their difference, with intervals', () => {
    const found = sharesOfYes([...many('present', 30, 40), ...many('version', 10, 40)]);
    expect(found.shares.served!.value).toBeCloseTo(0.75);
    expect(found.shares.version!.value).toBeCloseTo(0.25);
    expect(found.difference!.value).toBeCloseTo(-0.5);
    expect(found.difference!.high).toBeLessThan(0);
    expect(tell(found)).toBe('served');
    expect(tell(sharesOfYes([...many('present', 10, 40), ...many('version', 30, 40)]))).toBe('version');
  });

  it('counts “don’t know it” as not a yes', () => {
    const answers = [...many('present', 1, 2), { ...many('present', 0, 1)[0]!, titleId: 'u', verdict: 'unknown' as const }];
    expect(sharesOfYes(answers).shares.served!.value).toBeCloseTo(1 / 3);
  });

  it('counts “seen” for neither side, and says how many each side had', () => {
    const answers = [...many('present', 1, 2), ...many('version', 1, 2)];
    const seen = (side: Answer['side'], titleId: string) => ({ ...many(side, 0, 1)[0]!, titleId, verdict: 'seen' as const });
    const with_ = [...answers, seen('present', 'x'), seen('present', 'y'), seen('version', 'z')];
    const report = versionAnswers([{ id: 1 }], with_);
    const shares = (text: string) => text.split('\n').find((one) => one.startsWith('viewer-1'));
    expect(shares(report)).toBe(shares(versionAnswers([{ id: 1 }], answers)));
    expect(report).toContain('already seen, counted for neither: 2 served, 1 standard');
  });

  it('says too few to tell under the answers each side needs, however far apart', () => {
    const under = params.version_min_answers - 1;
    const found = sharesOfYes([...many('present', under, under), ...many('version', 0, under)]);
    expect(tell(found)).toBe('too few answers');
    expect(versionAnswers([{ id: 1 }], many('present', 3, 4))).toContain('too few to tell');
    expect(versionAnswers([{ id: 1 }], [])).toContain('too few to tell');
  });

  it('says too few to tell where the interval of the difference holds zero', () => {
    expect(tell(sharesOfYes([...many('present', 21, 40), ...many('version', 19, 40)]))).toBe('no difference seen');
  });

  it('resamples titles, so two viewers’ answers on one title widen the interval', () => {
    // The second viewer repeats the first on the same titles: no more is known than from one
    const one = [...many('present', 15, 30), ...many('version', 15, 30)];
    const both = [...one, ...one.map((answer) => ({ ...answer, viewerId: 2 }))];
    const width = (found: ReturnType<typeof sharesOfYes>) => found.difference!.high - found.difference!.low;
    expect(width(sharesOfYes(both))).toBeCloseTo(width(sharesOfYes(one)));
  });

  it('gives the answers needed for a difference', () => {
    expect([10, 15, 20].map(answersNeeded)).toEqual([200, 89, 50]);
    expect(seenFrom(100, 100)).toBeCloseTo(14.14, 1);
    expect(versionAnswers([{ id: 1 }], [])).toContain('10 points 200, 15 points 89, 20 points 50');
  });

  it('warns of being read again and again, with answers or without', () => {
    expect(versionAnswers([{ id: 1 }], [])).toContain('before you read this');
    expect(versionAnswers([{ id: 1 }], many('present', 3, 4))).toContain('before you read this');
  });

  it.each([
    [1, 0.3, 0.7],
    [2, 0.7, 0.9],
  ])('sees a difference of 15 points as often as said with %i times the answers', (times, least, most) => {
    const random = seeded(3);
    const drawn = (side: Answer['side'], share: number) => {
      const count = times * answersNeeded(15);
      return many(side, 0, count).map((one) => ({ ...one, verdict: random() < share ? ('yes' as const) : ('no' as const) }));
    };
    const trials = 40;
    let seen = 0;
    for (let i = 0; i < trials; i++) {
      if (tell(sharesOfYes([...drawn('present', 0.575), ...drawn('version', 0.425)])) === 'served') seen++;
    }
    expect(seen / trials).toBeGreaterThan(least);
    expect(seen / trials).toBeLessThan(most);
  });
});
