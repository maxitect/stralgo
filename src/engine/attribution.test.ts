import { describe, expect, it } from 'vitest';
import { accuracyAt, attribute, attributionConfidence, guessAudience, leaveOneOut, ownExemplars } from './attribution.js';
import { params } from './params.js';
import type { ProfileInputs } from './profile.js';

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

const jo = 3;

/** One exemplar per viewer at the given cosine similarity to the title [1, 0]. */
const atSimilarity = (...similarities: number[]) =>
  similarities.map((similarity, index) => ({
    viewerId: index + 1,
    exemplars: [{ titleId: `tt990300${index}`, vector: [similarity, Math.sqrt(1 - similarity ** 2)], weight: 1 }],
  }));

/** A viewer's exemplars close to one axis of its own. */
const around = (viewerId: number, axis: number) => ({
  viewerId,
  exemplars: Array.from({ length: 4 }, (_, index) => {
    const vector = [0, 0, 0, 0];
    vector[axis] = 1;
    vector[3] = index / 20;
    return { titleId: `tt990400${viewerId}${index}`, vector, weight: 1 };
  }),
});
const two = [around(alex, 0), around(sam, 1)];
const three = [...two, around(jo, 2)];

describe('attribute', () => {
  it("returns the viewer whose own exemplars are close, with confidence", () => {
    const found = attribute({ vector: [1, 0.05, 0, 0] }, two);
    expect(found.viewerIds).toEqual([alex]);
    expect(found.confidence).toBeGreaterThanOrEqual(params.attribution_confidence);
  });

  it('returns both viewers when each is within the margin', () => {
    expect(attribute({ vector: [1, 0.98, 0, 0] }, two).viewerIds).toEqual([alex, sam]);
  });

  it('has little confidence in a title far from every exemplar', () => {
    expect(attribute({ vector: [0, 0, 1, 0] }, two).confidence).toBeLessThan(params.attribution_confidence);
  });

  it('returns exactly the two of three viewers within the margin', () => {
    expect(attribute({ vector: [1, 0.98, 0.2, 0] }, three).viewerIds).toEqual([alex, sam]);
  });

  it('returns all three viewers when all are within the margin', () => {
    expect(attribute({ vector: [1, 0.98, 0.96, 0] }, three).viewerIds).toEqual([alex, sam, jo]);
  });

  it('keeps the audience whatever the order of the viewers', () => {
    for (const vector of [[1, 0.05, 0, 0], [1, 0.98, 0.2, 0], [1, 0.98, 0.96, 0]]) {
      const found = attribute({ vector }, three);
      const reordered = attribute({ vector }, three.toReversed());
      expect(reordered.viewerIds.toSorted()).toEqual(found.viewerIds);
      expect(reordered.confidence).toBeCloseTo(found.confidence, 12);
    }
  });

  it('weighs the nearest exemplars by their weight', () => {
    const exemplars = (near: number, far: number) => [
      { titleId: 'tt9905001', vector: [1, 0], weight: near },
      { titleId: 'tt9905002', vector: [0, 1], weight: far },
    ];
    const found = (near: number, far: number) =>
      attribute({ vector: [1, 0] }, [{ viewerId: alex, exemplars: exemplars(near, far) }, atSimilarity(0.8, 0.8)[1]!]);
    expect(found(1, 0.1).viewerIds).toEqual([alex]);
    expect(found(0.1, 1).viewerIds).toEqual([sam]);
  });

  it('counts only the nearest exemplars', () => {
    const at = (similarity: number, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        titleId: `tt99060${similarity * 10}${index}`,
        vector: [similarity, Math.sqrt(1 - similarity ** 2)],
        weight: 1,
      }));
    const many = [...at(0.9, params.attribution_neighbours), ...at(0.1, 20)];
    expect(attribute({ vector: [1, 0] }, [{ viewerId: alex, exemplars: many }, atSimilarity(0.5, 0.5)[1]!]).viewerIds).toEqual([alex]);
  });

  it('returns every viewer with no confidence while one of them has no exemplar of their own', () => {
    const profiles = [around(alex, 0), { viewerId: sam, exemplars: [] }];
    expect(attribute({ vector: [1, 0, 0, 0] }, profiles)).toEqual({ viewerIds: [alex, sam], confidence: 0 });
  });
});

describe('confidence', () => {
  const steps = Array.from({ length: 21 }, (_, index) => index / 20);
  const rising = (values: number[]) => values.every((value, index) => index === 0 || value >= values[index - 1]!);
  const within = (value: number) => value >= 0 && value <= 1;

  it.each([2, 3])('never falls as the gap or the level grows, with %i viewers', (count) => {
    // `level` for every viewer kept, and `level - margin - gap` for the one left out
    const found = (level: number, gap: number) =>
      attribute({ vector: [1, 0] }, atSimilarity(...Array<number>(count - 1).fill(level), level - params.attribution_margin - gap))
        .confidence;
    for (const level of [0.3, 0.6, 0.8, 0.9, 1]) {
      const values = steps.map((gap) => found(level, gap / 5));
      expect(rising(values) && values.every(within)).toBe(true);
    }
    for (const gap of [0.001, 0.05, 0.2]) {
      const values = steps.map((step) => found(0.3 + step * 0.7, gap));
      expect(rising(values) && values.every(within)).toBe(true);
    }
  });

  it('never falls as the level rises when every viewer is kept', () => {
    for (const count of [2, 3]) {
      const values = steps.map((level) => attribute({ vector: [1, 0] }, atSimilarity(...Array<number>(count).fill(level))).confidence);
      expect(rising(values) && values.every(within)).toBe(true);
      expect(values.at(-1)).toBeGreaterThan(values[0]!);
    }
  });

  it('comes from the level alone when every viewer is kept', () => {
    expect(attribute({ vector: [1, 0] }, atSimilarity(0.9, 0.9)).confidence).toBeCloseTo(attributionConfidence(0.9), 12);
  });
});

/** A library of films finished on one day, labelled by hand. */
function labelledInputs(labels: [titleId: string, vector: number[], viewerIds: number[]][]): ProfileInputs {
  const watchedAt = new Date(Date.UTC(2026, 0, 1));
  return {
    viewers: [alex, sam].map((id) => ({ id, slug: `v${id}`, name: `v${id}` })),
    titles: labels.map(([titleId, vector, viewerIds]) => ({
      titleId,
      item: {
        titleId,
        stremioType: 'movie',
        removed: false,
        ctime: watchedAt,
        mtime: watchedAt,
        lastWatched: watchedAt,
        timeWatched: 0,
        timeOffset: 0,
        duration: 0,
        overallTimeWatched: 0,
        timesWatched: 1,
        flaggedWatched: 1,
        videoId: null,
        watched: null,
      },
      snapshots: [],
      episodes: [],
      audience: { viewerIds, source: 'manual' as const },
      seen: [],
      vector,
    })),
  };
}

const today = new Date(Date.UTC(2026, 1, 1));

describe('own exemplars', () => {
  it('leaves out shared titles and guesses', () => {
    const inputs = labelledInputs([
      ['tt9907001', [1, 0], [alex]],
      ['tt9907002', [0, 1], [sam]],
      ['tt9907003', [1, 1], [alex, sam]],
      ['tt9907004', [1, 0], [alex]],
    ]);
    inputs.titles[3]!.audience!.source = 'guess';
    expect(ownExemplars(inputs, today).map(({ exemplars }) => exemplars.map(({ titleId }) => titleId))).toEqual([
      ['tt9907001'],
      ['tt9907002'],
    ]);
  });
});

describe('leave-one-out', () => {
  it('attributes each title from the others', () => {
    const own = (viewerId: number, axis: number) =>
      [0, 1, 2].map((index): [string, number[], number[]] => [
        `tt990800${viewerId}${index}`,
        axis === 0 ? [1, index / 20] : [index / 20, 1],
        [viewerId],
      ]);
    // Labelled for Alex but close to Sam's: only its own vector would say Alex
    const inputs = labelledInputs([...own(alex, 0), ...own(sam, 1), ['tt9908999', [0, 1], [alex]]]);
    const cases = leaveOneOut(inputs, today);
    expect(cases).toHaveLength(7);
    expect(cases.find(({ titleId }) => titleId === 'tt9908999')!.viewerIds).toEqual([sam]);
    expect(accuracyAt(cases, 0)).toEqual({ answered: 7, coverage: 1, accuracy: 6 / 7 });
    expect(accuracyAt(cases, 2)).toEqual({ answered: 0, coverage: 0, accuracy: undefined });
  });

  it("gives no confidence for a viewer's only title", () => {
    const [first] = leaveOneOut(labelledInputs([['tt9909001', [1, 0], [alex]], ['tt9909002', [0, 1], [sam]]]), today);
    expect(first).toMatchObject({ viewerIds: [alex, sam], confidence: 0 });
  });
});
