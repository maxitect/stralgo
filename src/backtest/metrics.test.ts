import { describe, expect, it } from 'vitest';
import { medianRank, recallAtK } from './metrics.js';

const ranks = [101, 1, undefined, 100, 50];

describe('metrics', () => {
  it('counts the hidden titles in the top 100', () => {
    expect(recallAtK(ranks, 100)).toEqual({ hits: 3, total: 5, recall: 3 / 5 });
  });

  it('takes the middle rank, an unranked title counting as one past the pool', () => {
    expect(medianRank(ranks, 1000)).toBe(100);
    expect(medianRank([undefined, undefined, 1], 1000)).toBe(1001);
  });

  it('averages the two middle ranks of an even number', () => {
    expect(medianRank([1, 2, 5, 9], 10)).toBe(3.5);
  });
});
