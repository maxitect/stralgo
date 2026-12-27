import { describe, expect, it } from 'vitest';
import { meanLog2Rank, meanSimilarity, medianRank, recallAtK } from './metrics.js';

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

describe('meanSimilarity', () => {
  it('is the mean over every pair, whatever the lengths', () => {
    expect(meanSimilarity([[2, 0], [1, 0], [0, 3]])).toBeCloseTo(1 / 3, 10);
    expect(meanSimilarity([[1, 0]])).toBeUndefined();
  });
});

describe('mean log2 rank', () => {
  it('is the mean of log2 of the ranks, a title with none counting as one past the pool', () => {
    // log2 of 1, 8 and 64 is 0, 3 and 6
    expect(meanLog2Rank([1, 8, 64], 100)).toBe(3);
    // Unranked in a pool of 31 is rank 32, so 5, and with 2 gives 3
    expect(meanLog2Rank([2, undefined], 31)).toBe(3);
  });
});
