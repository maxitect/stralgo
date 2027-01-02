import { describe, expect, it } from 'vitest';
import { answerOf, differenceOf, type Figure, fullness, placeOf, reachOf } from './figures';

const figure = (given: Partial<Figure>): Figure => ({
  measure: 'order', name: 'Liked above disliked', engine: 0.6, strategy: 0.64, share: true, lower: false, low: 0.01, high: 0.07, verdict: 'better', ...given,
});

describe('the bar of a limit', () => {
  it('is as full as the limit is spent, never more, and is none without one', () => {
    expect([fullness(5, 20), fullness(20, 20), fullness(30, 20), fullness(0, 20)]).toEqual([25, 100, 100, 0]);
    expect([fullness(5, null), fullness(5, 0)]).toEqual([null, null]);
  });
});

describe('a figure against the engine', () => {
  const lowerIsBetter = { lower: true, share: false, engine: 9, strategy: 8 };
  const cases: [Partial<Figure>, 'right' | 'left' | 'across'][] = [
    [{}, 'right'],
    [{ strategy: 0.55, low: -0.09, high: -0.01, verdict: 'worse' }, 'left'],
    [{ low: -0.02, high: 0.1, verdict: 'no clear difference' }, 'across'],
    [{ ...lowerIsBetter, low: -1.5, high: -0.5, verdict: 'better' }, 'right'],
    [{ ...lowerIsBetter, strategy: 10, low: 0.5, high: 1.5, verdict: 'worse' }, 'left'],
  ];
  it.each(cases)('stands on the side that its words say: %j', (given, side) => {
    const one = figure(given);
    const { dot, from, to } = placeOf(one, reachOf([one]));
    expect(from! > 50 ? 'right' : to! < 50 ? 'left' : 'across').toBe(side);
    expect(from!).toBeLessThan(to!);
    for (const at of [dot, from!, to!]) expect(at).toSatisfy((x: number) => x >= 0 && x <= 100);
  });

  it('has no bar without an interval, and a scale with nothing to show', () => {
    const none = figure({ low: null, high: null, verdict: null });
    expect(placeOf(none, 1)).toEqual({ dot: 52, from: undefined, to: undefined });
    expect(differenceOf(none)).toBe('+4.0 points');
    const same = figure({ strategy: 0.6, low: 0, high: 0 });
    expect(placeOf(same, reachOf([same]))).toEqual({ dot: 50, from: 50, to: 50 });
  });

  it('says in words what is drawn', () => {
    expect(differenceOf(figure({ low: -0.012, high: 0.07 }))).toBe('+4.0 points, between −1.2 and +7.0');
    expect(differenceOf(figure({ ...lowerIsBetter, low: -1.5, high: -0.001 }))).toBe('−1.00, between −1.50 and 0.00');
  });
});

describe('the answer of the page', () => {
  const strategy = (name: string, verdicts: Figure['verdict'][][], measure: Figure['measure'] = 'order') => ({
    id: 'linear' as const, name, about: '', learner: null,
    versions: verdicts.map((ofVersion, at) => ({
      version: String(at),
      households: [{ name: 'Alex and Sam', results: [{ id: at, source: 'test' as const, day: '', said: null, tooFew: 0, people: [{ person: 1, answers: 200, watches: null, figures: ofVersion.map((verdict) => figure({ verdict, measure })) }] }] }],
    })),
  });

  it('tells of each way how its latest version did, by the figures shown first', () => {
    expect(answerOf([strategy('A', [['better', 'no clear difference'], ['worse']]), strategy('B', [['better', 'worse']]), strategy('C', [['worse', null]]), strategy('D', [['no clear difference']]), strategy('E', [])])).toBe(
      'A does better than the engine for somebody, and worse for nobody. B does better than the engine on some figures, and worse on others. ' +
        'C does worse than the engine for somebody, and better for nobody. D shows no clear difference from the engine.',
    );
  });

  it('is that nothing is measured, without a figure to go by', () => {
    for (const none of [[], [strategy('A', [])], [strategy('A', [[null]])], [strategy('A', [['better']], 'rows_liked')]]) expect(answerOf(none)).toBe('Nothing is measured yet.');
  });
});
