import { describe, expect, it } from 'vitest';
import { guessAudience } from './attribution.js';
import { params } from './params.js';

const alex = 1;
const sam = 2;
const both = [alex, sam];

// Two groups of synthetic titles, far apart
const groups = {
  first: [[1, 0.1], [1, 0.2], [1, 0], [1, 0.15]],
  second: [[0.1, 1], [0.2, 1], [0, 1], [0.15, 1]],
};
const titles = Object.entries(groups).flatMap(([group, vectors]) =>
  vectors.map((vector, index) => ({ titleId: `tt99000${group === 'first' ? 1 : 2}${index}`, group, vector })),
);
const unlabelled = [titles[3]!, titles[7]!];
const labelled = titles
  .filter((title) => !unlabelled.includes(title))
  .map((title) => ({ ...title, viewerIds: title.group === 'first' ? [alex] : [sam] }));

const neighbour = (index: number, viewerIds: number[]) => ({ titleId: `tt990100${index}`, vector: [1, 0], viewerIds });

describe('guessAudience', () => {
  it('guesses every viewer when nothing is labelled', () => {
    for (const { vector } of titles) expect(guessAudience(vector, [], both)).toEqual(both);
  });

  it("takes the audience of the title's group", () => {
    expect(unlabelled.map(({ vector }) => guessAudience(vector, labelled, both))).toEqual([[alex], [sam]]);
  });

  it('gives the same answer whatever the order of the labels', () => {
    for (const { vector } of unlabelled) {
      expect(guessAudience(vector, labelled.toReversed(), both)).toEqual(guessAudience(vector, labelled, both));
    }
  });

  it('counts only the nearest neighbours', () => {
    const near = Array.from({ length: params.guess_neighbours }, (_, index) => neighbour(index, [sam]));
    const far = Array.from({ length: params.guess_neighbours + 1 }, (_, index) => ({
      ...neighbour(index + 50, [alex]),
      vector: [0, 1],
    }));
    expect(guessAudience([1, 0], [...far, ...near], both)).toEqual([sam]);
  });

  it('breaks a tie by the larger audience, then by configuration order', () => {
    expect(guessAudience([1, 0], [neighbour(1, [alex]), neighbour(2, both)], both)).toEqual(both);
    expect(guessAudience([1, 0], [neighbour(1, [sam]), neighbour(2, [alex])], both)).toEqual([alex]);
    expect(guessAudience([1, 0], [neighbour(1, [sam]), neighbour(2, [alex])], [sam, alex])).toEqual([sam]);
  });

  it('guesses every viewer for a title with no vector', () => {
    expect(guessAudience(undefined, labelled, both)).toEqual(both);
  });

  it('works with one viewer', () => {
    expect(guessAudience([1, 0], [neighbour(1, [alex])], [alex])).toEqual([alex]);
  });
});
