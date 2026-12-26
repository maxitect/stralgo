import { describe, expect, it } from 'vitest';
import { meanOverCategories, score, scoreByCategory, wilson, type Label } from './categories.js';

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
