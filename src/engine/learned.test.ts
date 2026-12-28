import { describe, expect, it, vi } from 'vitest';
import { answer, day, entry, film, inputs } from '../backtest/test-history.js';
import { fitLinear, learnedRows, learnedWith, linear, linearValues, type RawLearner, viewerLearned } from './learned.js';
import { params } from './params.js';
import { buildProfile } from './profile.js';
import type { Profile } from './score.js';

/** A repeatable stream of numbers in [0, 1). */
function stream(seed: number) {
  let state = seed;
  return () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
}

/** A vector of 8 dimensions near `towards` on the first axis. */
function near(towards: number, next: () => number) {
  return Float32Array.from({ length: 8 }, (_, i) => (i === 0 ? towards : 0) + next() - 0.5);
}

/** `l1…` around one direction and `d1…` around its opposite, and a candidate in each, `up` and `down`. */
function history(liked = 15, disliked = 12) {
  const next = stream(7);
  const vectors = new Map<string, Float32Array>();
  const entries = (prefix: string, count: number, towards: number) =>
    Array.from({ length: count }, (_, i) => {
      const titleId = `${prefix}${String(i + 1).padStart(2, '0')}`;
      vectors.set(titleId, near(towards, next));
      return { titleId, weight: 0.5 + next(), kind: 'answer' as const };
    });
  const profile = {
    exemplars: entries('l', liked, 1),
    antiExemplars: entries('d', disliked, -1),
  } as unknown as Profile;
  vectors.set('up', near(1, next));
  vectors.set('down', near(-1, next));
  return { profile, vectors };
}

const bits = (values: ReadonlyMap<string, number>) => [...values].sort(([a], [b]) => a.localeCompare(b));

describe('learnedRows', () => {
  it('takes both sides in title order, with unit vectors, and drops a title with none', () => {
    const { profile, vectors } = history(3, 2);
    vectors.delete('l02');
    const rows = learnedRows(profile, vectors);
    expect(rows.map((row) => [row.titleId, row.liked])).toEqual([
      ['d01', false],
      ['d02', false],
      ['l01', true],
      ['l03', true],
    ]);
    expect(Math.hypot(...rows[0]!.vector)).toBeCloseTo(1, 6);
  });
});

describe('the linear fit', () => {
  it('ends where the gradient is below the tolerance, and ranks the liked side above the other', () => {
    const { profile, vectors } = history();
    const fit = fitLinear(learnedRows(profile, vectors));
    expect(fit.gradient).toBeLessThan(params.learned_tolerance);
    expect(fit.steps).toBeLessThan(params.learned_max_steps);
    const values = linearValues(fit, ['up', 'down'], vectors);
    expect(values.get('up')).toBeGreaterThan(values.get('down')!);
  });

  it('has a shorter θ with more regularisation', () => {
    const { profile, vectors } = history();
    const rows = learnedRows(profile, vectors);
    const before = params.learned_l2;
    const lengths = [0.001, 0.01, 0.1].map((l2) => {
      Object.assign(params, { learned_l2: l2 });
      try {
        return Math.hypot(...fitLinear(rows).theta);
      } finally {
        Object.assign(params, { learned_l2: before });
      }
    });
    expect(lengths[1]).toBeLessThan(lengths[0]!);
    expect(lengths[2]).toBeLessThan(lengths[1]!);
  });

  it('gives equal rows equal values to the last bit, in any order they are read', () => {
    const { profile, vectors } = history();
    const reversed = {
      exemplars: profile.exemplars.toReversed(),
      antiExemplars: profile.antiExemplars.toReversed(),
    };
    const values = (given: Profile) => bits(linear(learnedRows(given, vectors), ['up', 'down', 'l01'], vectors));
    expect(values(profile)).toEqual(values(profile));
    expect(values(reversed)).toEqual(values(profile));
  });

  it('weighs the two sides the same', () => {
    const { profile, vectors } = history();
    const doubled = {
      ...profile,
      antiExemplars: profile.antiExemplars.map((one) => ({ ...one, weight: 2 * one.weight })),
    };
    const values = (given: Profile) => bits(linear(learnedRows(given, vectors), ['up', 'down', 'l01'], vectors));
    expect(values(doubled)).toEqual(values(profile));
  });
});

describe('learnedWith', () => {
  const { profile, vectors } = history();
  const all = learnedRows(profile, vectors);
  const spied = () => vi.fn<RawLearner>(linear);

  it('fits once where no candidate is a row', () => {
    const raw = spied();
    const values = learnedWith(raw)(profile, vectors, ['up', 'down', 'unknown']);
    expect(raw).toHaveBeenCalledTimes(1);
    expect(values).toEqual(
      new Map([
        ['up', 1],
        ['down', 0],
      ]),
    );
  });

  it('gives a candidate that is a row the value of a fit made without the rows that are candidates', () => {
    const raw = spied();
    const candidates = ['up', 'down', 'l01', 'd01'];
    const values = learnedWith(raw)(profile, vectors, candidates);

    const rest = all.filter((row) => row.titleId !== 'l01' && row.titleId !== 'd01');
    expect(raw.mock.calls.map(([rows, ids]) => [rows.length, ids])).toEqual([
      [all.length, ['up', 'down']],
      [rest.length, ['l01', 'd01']],
    ]);
    const expected = new Map([...linear(all, ['up', 'down'], vectors), ...linear(rest, ['l01', 'd01'], vectors)]);
    const order = (map: ReadonlyMap<string, number>) => [...map].sort((a, b) => a[1] - b[1]).map(([id]) => id);
    expect(order(values)).toEqual(order(expected));
  });

  it('leaves such a candidate out where the other rows are too few', () => {
    const few = history(params.learned_min_answers, params.learned_min_answers);
    const values = learnedWith(linear)(few.profile, few.vectors, ['up', 'down', 'l01']);
    expect([...values.keys()]).toEqual(['up', 'down']);
  });

  it.each([
    [params.learned_min_answers - 1, 20],
    [20, params.learned_min_answers - 1],
  ])('has no model with %i liked and %i not', (liked, disliked) => {
    const few = history(liked, disliked);
    const raw = spied();
    expect(learnedWith(raw)(few.profile, few.vectors, ['up', 'down']).size).toBe(0);
    expect(raw).not.toHaveBeenCalled();
  });
});

describe("a viewer's model", () => {
  const liked = Array.from({ length: 10 }, (_, i) => `a${i}`);
  const disliked = Array.from({ length: 10 }, (_, i) => `b${i}`);

  it.each([1, 2])('reads their own rows alone, with %i configured', (count) => {
    const household = inputs(0, count);
    const titles = household.viewers.flatMap(({ id }) =>
      [...liked, ...disliked].map((name) =>
        entry(film(`${name}-${id}`, 1), {
          opinions: [answer(id, name.startsWith('a') ? 'liked' : 'disliked')],
          audience: { viewerIds: [id], source: 'manual' },
        }),
      ),
    );
    const vectors = new Map(titles.map((title, i) => [title.titleId, Float32Array.of(1, i)]));
    vectors.set('new', Float32Array.of(1, 0));
    for (const viewer of household.viewers) {
      const profile = buildProfile(viewer, { ...household, titles }, day(40));
      const rows = learnedRows(profile, vectors);
      expect(rows.map((row) => row.titleId)).toEqual(
        [...liked, ...disliked].map((name) => `${name}-${viewer.id}`).sort(),
      );
      expect([...viewerLearned(profile, vectors, ['new']).keys()]).toEqual(['new']);
    }
  });
});
