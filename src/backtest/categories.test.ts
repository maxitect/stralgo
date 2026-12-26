import { describe, expect, it } from 'vitest';
import { disputed, labelsForToday, meanOverCategories, namedForLabels, score, scoreByCategory, wilson, type Label } from './categories.js';

const label = (titleId: string, category: string, about: boolean): Label => ({ titleId, category, about });

describe('score', () => {
  const labels = [
    label('tt1', 'sport', true),
    label('tt1', 'drama', false),
    label('tt2', 'sport', true),
    label('tt2', 'drama', true),
    label('tt3', 'sport', false),
    label('tt4', 'sport', true),
  ];
  const named = new Map([
    // Food was never judged for the title, so it counts neither way
    ['tt1', new Set(['sport', 'drama', 'food'])],
    ['tt2', new Set(['drama'])],
    ['tt3', new Set<string>()],
  ]);

  it('counts labelled pairs alone, and no title without an answer', () => {
    expect(score(labels, named)).toMatchObject({
      precision: { hits: 2, total: 3 },
      recall: { hits: 2, total: 3 },
    });
  });

  it('works for each category and as a mean over them', () => {
    const scores = scoreByCategory(labels, named);
    expect(scores.get('sport')).toMatchObject({ precision: { hits: 1, total: 1 }, recall: { hits: 1, total: 2 } });
    expect(scores.get('drama')).toMatchObject({ precision: { hits: 1, total: 2 }, recall: { hits: 1, total: 1 } });
    expect(meanOverCategories(labels, named)).toEqual({ precision: 0.75, recall: 0.75 });
  });

  it('leaves a category that was never named out of the mean precision', () => {
    const none = new Map([['tt1', new Set(['sport'])], ['tt2', new Set<string>()]]);
    expect(meanOverCategories(labels, none)).toEqual({ precision: 1, recall: 0.25 });
  });
});

it('gives the Wilson interval', () => {
  const { share, low, high } = wilson(8, 10);
  expect(share).toBe(0.8);
  expect(low).toBeCloseTo(0.4902, 4);
  expect(high).toBeCloseTo(0.9433, 4);
});

describe('labels made before the list changed', () => {
  const known = new Set(['sport', 'fantasy', 'true-stories', 'growing-up', 'disasters', 'survival-stories']);
  const today = (...labels: [string, boolean][]) =>
    labelsForToday(labels.map(([category, about]) => label('tt1', category, about)), known).map(({ category, about }) => `${category} ${about}`);

  it('count for the category that took theirs in', () => {
    expect(today(['biography', true], ['true-story', false], ['sport', false])).toEqual(['true-stories true', 'sport false']);
    expect(today(['magic', true])).toEqual(['fantasy true']);
  });

  it('say that a title is not in a merged one only when both halves said so', () => {
    expect(today(['biography', false])).toEqual([]);
    expect(today(['school', false], ['coming-of-age', false])).toEqual(['growing-up false']);
    expect(today(['magic', false])).toEqual([]);
    expect(today(['fantasy', false], ['magic', false])).toEqual(['fantasy false']);
  });

  it('are left out where the category is gone, and score a split one as it was', () => {
    expect(today(['slapstick', true], ['black-and-white', false], ['survival', false])).toEqual(['survival false']);
    const named = namedForLabels(new Map([['tt1', new Set(['disasters'])], ['tt2', new Set(['sport'])]]));
    expect(named.get('tt1')).toContain('survival');
    expect(named.get('tt2')).not.toContain('survival');
  });
});

it('lists the pairs on which label and model differ', () => {
  const labels = [label('tt1', 'sport', true), label('tt1', 'drama', false), label('tt2', 'sport', true), label('tt3', 'sport', true)];
  const named = new Map([['tt1', new Set(['drama', 'sport'])], ['tt2', new Set<string>()]]);
  expect(disputed(labels, named)).toEqual([labels[1], labels[2]]);
});
