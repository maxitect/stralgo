import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { seeded } from '../engine/clusters.js';
import { withSettings } from './compare.js';
import { type FullData, hiddenRanks, orderFigures, orderRanks } from './full.js';
import { rowCounts } from './full-rows.js';
import { foldOf } from './opinion-order.js';
import {
  appendTrial,
  bestOf,
  drawSettings,
  FRESH_SINCE,
  freshPoint,
  innerEvaluator,
  outerPoints,
  readTrials,
  type SearchSettings,
  settingsOf,
  splitAnswers,
  startTrials,
  type Trial,
} from './search.js';
import { windows } from './splits.js';
import { answer, day, inputs, viewers } from './test-history.js';
import { engine, FIVES } from './trial.js';

const date = day(70);
const candidates = Array.from({ length: 400 }, (_, index) => `c${index}`);
const answered = candidates.slice(0, 240);
/** Answers of every quarter that stand for T126's sealed list, and some given after T128. */
const sealedList = new Set(answered.filter((_, index) => index % 7 === 0));
const freshList = new Set(answered.filter((_, index) => index % 11 === 1));
const isSealed = (titleId: string) => sealedList.has(titleId);

type Opinion = 'liked' | 'disliked';
const plain = (titleId: string): Opinion => (Number(titleId.slice(1)) % 3 ? 'liked' : 'disliked');
const turned = (matches: (titleId: string) => boolean) => (titleId: string) =>
  matches(titleId) ? (plain(titleId) === 'liked' ? 'disliked' : 'liked') : plain(titleId);
const held = (titleId: string) => isSealed(titleId) || freshList.has(titleId) || foldOf(titleId) % 2 === 1;

/** 60 finished films and 240 answered candidates among 400, with vectors that say something of the answer. */
function data(viewerCount = 2, opinion: (titleId: string) => Opinion = plain): FullData {
  const history = inputs(60, viewerCount);
  const titles = [
    ...history.titles,
    ...answered.map((titleId) => ({
      titleId,
      snapshots: [],
      episodes: [],
      seen: [],
      opinions: viewers.slice(0, viewerCount).map((viewer) => ({
        ...answer(viewer.id, opinion(titleId)),
        updatedAt: freshList.has(titleId) ? new Date(FRESH_SINCE.getTime() + 1000) : day(30),
      })),
    })),
  ];
  const all = [...history.titles.map((title) => title.titleId), ...candidates];
  const random = seeded(3);
  const vectors = new Map(
    all.map((titleId) => {
      const lean = titleId.startsWith('c') && plain(titleId) === 'disliked' ? -0.3 : 0.3;
      return [titleId, Float32Array.of(1, lean + random() - 0.5, random() - 0.5, random() - 0.5)];
    }),
  );
  return {
    inputs: { ...history, titles: titles.map((title) => ({ ...title, vector: Array.from(vectors.get(title.titleId)!) })) },
    vectors,
    ratings: new Map(all.map((titleId, index) => [titleId, { averageRating: 7 + (index % 13) / 10, voteCount: 5000 + index }])),
    means: { movie: 7, series: 7 },
    links: [],
    credits: [],
    titles: all.map((imdbId) => ({
      imdbId,
      type: 'movie' as const,
      name: `Name of ${imdbId}`,
      releaseDate: '2015-01-01',
      homeReleaseDate: null,
    })),
    byConcept: new Map(),
    dismissals: [],
    never: new Map(),
  };
}

const settings: SearchSettings = {
  learned_l2: 0.01,
  w_learned: 0.4,
  w_taste: 0.2,
  learned_plain_weights: 1,
  learned_negatives: 1,
};

const answersOf = (given: FullData) =>
  given.inputs.titles.flatMap((title) => (title.opinions ?? []).map((one) => `${title.titleId},${one.viewerId}`));

describe('the three parts of the answers', () => {
  const { inner, open, isOuter, isFresh } = splitAnswers(data(), isSealed);

  it('keeps every outer and fresh answer out of the inner part', () => {
    const left = answersOf(inner).map((key) => key.split(',')[0]!);
    expect(left.length).toBeGreaterThan(20);
    expect(left.filter(held)).toEqual([]);
  });

  it('keeps the fresh ones out of the outer part too, and calls none of them outer', () => {
    expect(answersOf(open).some((key) => freshList.has(key.split(',')[0]!))).toBe(false);
    expect([...freshList].every((titleId) => isFresh(titleId, 1) && !isOuter(titleId, 1))).toBe(true);
    expect([...sealedList].filter((titleId) => !freshList.has(titleId)).every((titleId) => isOuter(titleId, 1))).toBe(true);
  });
});

describe('the inner evaluator', () => {
  const evaluated = (given: FullData) => {
    const evaluator = innerEvaluator(splitAnswers(given, isSealed).inner, date);
    return [evaluator.engine(), evaluator.trial(settings), evaluator.trial({ ...settings, learned_negatives: 0 })];
  };

  it('reads no outer or fresh answer: turning every one of them changes nothing', () => {
    expect(evaluated(data(2, turned(held)))).toEqual(evaluated(data()));
    expect(evaluated(data(2, turned((titleId) => !held(titleId))))).not.toEqual(evaluated(data()));
  });

  it.each([1, 2])('gives the places of the whole backtest to the last bit, with %i viewers', (count) => {
    const { inner } = splitAnswers(data(count), isSealed);
    const evaluator = innerEvaluator(inner, date);
    // Weights under which next watches are not lost, so that a figure is worked out
    const kind = { ...settings, w_learned: 0.05, w_taste: 0.55 };
    let figures = 0;
    for (const one of [kind, settings]) {
      const variant = { name: 'trial', settings: one };
      const hits = inner.inputs.viewers
        .flatMap((viewer) => hiddenRanks(inner, viewer, variant, windows(inner.inputs, viewer, FIVES).slice(4)))
        .filter((hidden) => (hidden.rank ?? Infinity) <= 100).length;
      const figure = inner.inputs.viewers.reduce((sum, viewer) => {
        const order = orderRanks(inner, viewer, [engine, variant], 'all', date);
        return sum + orderFigures(inner, order, 1)[0]!.other!.value;
      }, 0);
      const outcome = withSettings(one, () => evaluator.trial(one));
      expect(outcome.hits).toBe(hits);
      if (!outcome.refused) expect(outcome.figure).toBe(figure);
      if (!outcome.refused) figures++;
    }
    expect(figures).toBeGreaterThan(0);
    expect(evaluator.hidden).toBe(30 * count);
  });
});

describe('the draws', () => {
  it('repeats from the seed, and stays in the ranges', () => {
    const drawn = drawSettings(seeded(1), 200);
    expect(drawSettings(seeded(1), 200)).toEqual(drawn);
    for (const one of drawn) {
      expect(one.learned_l2).toBeGreaterThanOrEqual(1e-4);
      expect(one.learned_l2).toBeLessThanOrEqual(1);
      expect(one.w_learned).toBeGreaterThanOrEqual(0.05);
      expect(one.w_learned).toBeLessThanOrEqual(0.55);
      expect(one.w_taste).toBeGreaterThanOrEqual(0);
      expect(one.w_taste).toBeLessThanOrEqual(0.55);
    }
    expect(new Set(drawn.map((one) => one.learned_negatives))).toEqual(new Set([0, 0.5, 1, 2]));
    expect(new Set(drawn.map((one) => one.learned_plain_weights))).toEqual(new Set([0, 1]));
  });

  it('draws the later ones within a fifth of each range around the best', () => {
    const best = { ...settings, learned_l2: 0.5, w_learned: 0.54 };
    for (const one of drawSettings(seeded(1), 100, best)) {
      expect(Math.abs(Math.log10(one.learned_l2) - Math.log10(0.5))).toBeLessThanOrEqual(0.4 + 1e-12);
      expect(one.learned_l2).toBeLessThanOrEqual(1);
      expect(one.w_learned).toBeGreaterThanOrEqual(0.49 - 1e-12);
      expect(one.w_learned).toBeLessThanOrEqual(0.55);
      expect(Math.abs(one.w_taste - 0.2)).toBeLessThanOrEqual(0.055 + 1e-12);
      expect([one.learned_plain_weights, one.learned_negatives]).toEqual([1, 1]);
    }
  });
});

describe('the best trial', () => {
  const trial = (number: number, figure: number | undefined, more: Partial<SearchSettings> = {}): Trial => ({
    ...settings,
    ...more,
    trial: number,
    refused: figure === undefined,
    figure,
  });

  it('is the most regularised, then the most sparing, of those within 0.005 of the best figure', () => {
    expect(bestOf([trial(1, 1.5), trial(2, 1.496, { learned_l2: 0.5 }), trial(3, 1.494, { learned_l2: 1 })])?.trial).toBe(2);
    expect(bestOf([trial(1, 1.5), trial(2, 1.5, { learned_negatives: 0.5 })])?.trial).toBe(2);
    expect(bestOf([trial(1, 1.5), trial(2, 1.5, { w_learned: 0.1 })])?.trial).toBe(2);
    expect(bestOf([trial(1, undefined), trial(2, undefined)])).toBeUndefined();
  });

  const dir = mkdtempSync(join(tmpdir(), 'search-'));
  afterAll(() => rmSync(dir, { recursive: true }));

  it('is read back from the trials file as it was written, and the file is not started twice', () => {
    const path = join(dir, 'trials.csv');
    const [drawn] = drawSettings(seeded(5), 1);
    const written = [trial(1, 1 / 3, drawn), trial(2, undefined)];
    startTrials(path);
    for (const one of written) appendTrial(path, one);
    expect(readTrials(path)).toEqual(written.map((one) => ({ ...one, learner: 'linear' })));
    expect(settingsOf(readTrials(path)[0]!)).toEqual(drawn);
    expect(() => startTrials(path)).toThrow(/EEXIST/);
  });
});

describe('the readings of the best', () => {
  const candidate = { name: 'trial', settings };

  it('judges points 1 to 5 on the outer answers', () => {
    const { open, isOuter } = splitAnswers(data(), isSealed);
    const { lines, passed } = outerPoints(open, isOuter, candidate, date);
    const outer = answered.filter((titleId) => !freshList.has(titleId) && held(titleId));
    for (const viewer of ['viewer-1', 'viewer-2']) {
      expect(lines.some((line) => line.startsWith(`${viewer}: ${outer.length} outer answers,`))).toBe(true);
    }
    const counted = rowCounts(open, [engine], viewers[0]!, 'all', date, new Map(), undefined, isOuter);
    expect(counted.held.map((one) => one.titleId).sort()).toEqual(outer.toSorted());
    expect(lines.filter((line) => line.startsWith('point '))).toHaveLength(5);
    expect(passed).toBe(lines.every((line) => !line.endsWith('FAIL')));
  });

  it('does not read the fresh part with too few pairs, and reads it with enough', () => {
    const { isFresh } = splitAnswers(data(), isSealed);
    const read = freshPoint(data(), isFresh, candidate, date);
    expect(read.passed).toBeDefined();
    expect(read.lines.at(-1)).toMatch(/^point 6: /);
    const none = freshPoint(data(), () => false, candidate, date);
    expect(none.passed).toBeUndefined();
    expect(none.lines.at(-1)).toBe('too few to be read');
  });
});
