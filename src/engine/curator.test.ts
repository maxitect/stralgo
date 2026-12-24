import { describe, expect, it } from 'vitest';
import { aboveMedian } from './curator.js';

const pool = new Map([
  [1, [0.1, 0.2, 0.3, 0.4, 0.5]],
  [2, [0.6, 0.8]],
  [null, [0.5]],
]);

describe('aboveMedian', () => {
  it('drops a pick at the median and one below it, and keeps one above it', () => {
    const picks = [
      { audience: 1, score: 0.3 },
      { audience: 1, score: 0.2 },
      { audience: 1, score: 0.31 },
    ];
    expect(aboveMedian(picks, pool)).toEqual([picks[2]]);
  });

  it('compares each pick with the median of its own audience, the mean of the middle two for an even pool', () => {
    const picks = [
      { audience: 2, score: 0.69 },
      { audience: 2, score: 0.71 },
      { audience: null, score: 0.6 },
      { audience: 3, score: 1 },
    ];
    expect(aboveMedian(picks, pool)).toEqual([picks[1], picks[2]]);
  });

  it('only ever returns picks it was given, in their order', () => {
    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let round = 0; round < 500; round++) {
      const scores = () => Array.from({ length: Math.floor(random() * 9) }, random);
      const picks = Array.from({ length: Math.floor(random() * 19) }, () => ({
        audience: random() < 0.5 ? 1 : null,
        score: random(),
      }));
      const kept = aboveMedian(picks, new Map([[1, scores()], [null, scores()]]));
      expect(picks.filter((pick) => kept.includes(pick))).toEqual(kept);
    }
  });
});
