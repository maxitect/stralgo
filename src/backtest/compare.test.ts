import { describe, expect, it } from 'vitest';
import { params } from '../engine/params.js';
import type { RankerInput } from './baselines.js';
import { compareAll, compareViewer, comparisonReport, parseSettings, type Side } from './compare.js';
import { handedIn } from './shared.js';
import { foldOf, isHeldOut } from './opinion-order.js';
import type { Data } from './run.js';
import { answer, day, inputs, viewers } from './test-history.js';

const date = day(31);
const sides: [Side, Side] = [
  { name: 'without answers', answers: false },
  { name: 'with answers', answers: true },
];

const candidates = Array.from({ length: 200 }, (_, index) => `c${index}`);
const held = candidates.filter(isHeldOut).slice(0, 12);
const visible = candidates.filter((titleId) => !isHeldOut(titleId)).slice(0, 6);
// f20 is among the 15 finished last, f01 is not
const hiddenAnswered = 'f20';

/** 20 finished films, answers on candidates of the catalogue, and one on a film that is hidden. */
function data(viewerCount: number): Data {
  const history = inputs(20, viewerCount);
  const films = history.titles.map((title) => ({
    ...title,
    opinions: title.titleId === hiddenAnswered ? [answer(1, 'liked')] : [],
  }));
  const answered = [...held, ...visible].map((titleId, index) => ({
    titleId,
    snapshots: [],
    episodes: [],
    seen: [],
    opinions: viewers
      .slice(0, viewerCount)
      .map((viewer) => answer(viewer.id, index % 2 ? 'disliked' : 'liked')),
  }));
  const titles = [...films, ...answered];
  const all = [...titles.map((title) => title.titleId), 'x1', 'x2'];
  return {
    inputs: { ...history, titles },
    vectors: new Map(all.map((titleId, index) => [titleId, Float32Array.of(1, index % 7)])),
    ratings: new Map(all.map((titleId, index) => [titleId, { averageRating: 7, voteCount: 5000 + index }])),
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
  };
}

function captured(made: Data, list = sides, extra: { folds?: number[]; seal?: number } = {}) {
  const runs: RankerInput[] = [];
  const rank = (input: RankerInput) => (runs.push(input), [...input.pool]);
  const result = compareViewer(made, made.inputs.viewers[0]!, { sides: list, ...extra }, { date, ranker: { name: 'spy', rank } });
  return { runs, result };
}

const profiled = ({ profile }: RankerInput) =>
  [...profile.exemplars, ...profile.antiExemplars].map((entry) => entry.titleId);
const read = ({ visible: history }: RankerInput) => history.titles.map((title) => title.titleId);

describe.each([1, 2])('the comparison with %i viewers', (viewerCount) => {
  // The ranker runs for both sides on the hidden titles, then for both on the held out answers
  const { runs, result } = captured(data(viewerCount));
  const [hiddenWithout, hiddenWith, orderWithout, orderWith] = runs;

  it('ranks the same pool on both sides, with the same titles hidden and held out', () => {
    expect(runs).toHaveLength(4);
    expect([...hiddenWithout!.pool]).toEqual([...hiddenWith!.pool]);
    expect([...orderWithout!.pool]).toEqual([...orderWith!.pool]);
    expect(orderWith!.pool.has(held[0]!)).toBe(true);
    expect(hiddenWith!.pool.has(hiddenAnswered)).toBe(true);
    expect(result).toMatchObject({ hidden: 15, held: held.length });
  });

  it('differs in the profile alone, by the visible answers', () => {
    expect(profiled(orderWith!)).toEqual(expect.arrayContaining(visible));
    expect(profiled(orderWithout!).filter((titleId) => visible.includes(titleId))).toEqual([]);
    expect(profiled(hiddenWith!)).toEqual(expect.arrayContaining(visible));
    expect(profiled(hiddenWithout!).filter((titleId) => visible.includes(titleId))).toEqual([]);
  });

  it('gives neither profile an answer to a hidden title, nor a held out one', () => {
    for (const run of [hiddenWithout!, hiddenWith!]) {
      expect(profiled(run)).not.toContain(hiddenAnswered);
      expect(read(run)).not.toContain(hiddenAnswered);
    }
    for (const run of [orderWithout!, orderWith!]) {
      expect(profiled(run).filter((titleId) => held.includes(titleId))).toEqual([]);
      expect(read(run).filter((titleId) => held.includes(titleId))).toEqual([]);
    }
  });
});

describe('the folds', () => {
  it('holds out each in turn, and shows no run a sealed one', () => {
    const { runs } = captured(data(1), sides, { folds: [0, 2], seal: 1 });
    // Two hidden runs, then two for each fold
    expect(runs).toHaveLength(6);
    const answersRead = (run: RankerInput, fold: number) =>
      read(run).filter((titleId) => titleId.startsWith('c') && foldOf(titleId) === fold);
    expect([...held, ...visible].some((titleId) => foldOf(titleId) === 1)).toBe(true);
    for (const run of runs) {
      expect(profiled(run).filter((titleId) => titleId.startsWith('c') && foldOf(titleId) === 1)).toEqual([]);
    }
    // The hidden titles are ranked among the same candidates, sealed or not
    expect([...runs[1]!.pool]).toEqual([...captured(data(1)).runs[1]!.pool]);
    for (const run of runs.slice(2)) expect(answersRead(run, 1)).toEqual([]);
    for (const run of runs.slice(2, 4)) expect(answersRead(run, 0)).toEqual([]);
    for (const run of runs.slice(4)) expect(answersRead(run, 2)).toEqual([]);
  });
});

describe('recall@100', () => {
  it('counts the hidden titles one side alone finds', () => {
    const made = data(1);
    const last = (count: number) => made.inputs.titles.slice(20 - count, 20).map((title) => title.titleId);
    let run = 0;
    // The first side lists the 5 latest hidden titles, the second the 2 latest
    const rank = ({ pool }: RankerInput) => (run++ === 0 ? last(5) : last(2)).filter((titleId) => pool.has(titleId));
    const result = compareViewer(made, made.inputs.viewers[0]!, { sides }, { date, ranker: { name: 'spy', rank } });
    expect(result).toMatchObject({ gained: 0, lost: 3 });
    expect(result.figures[0]!.difference!.value).toBeCloseTo(-0.2);
  });
});

describe('settings', () => {
  it('holds for its side alone, and is undone', () => {
    const seen: number[] = [];
    const rank = ({ pool }: RankerInput) => (seen.push(params.like_neighbours), [...pool]);
    const made = data(1);
    const tried: [Side, Side] = [
      { name: 'params', answers: true },
      { name: 'tried', answers: true, settings: { like_neighbours: 99 } },
    ];
    const before = params.like_neighbours;
    compareViewer(made, made.inputs.viewers[0]!, { sides: tried }, { date, ranker: { name: 'spy', rank } });
    expect(seen).toEqual([before, 99, before, 99]);
    expect(params.like_neighbours).toBe(before);
  });

  it('reads name=value entries, and refuses what is no number of the engine', () => {
    expect(parseSettings(['w_taste=0.65,w_quality=0.1', 'opinion_disliked=-0.4'])).toEqual({
      w_taste: 0.65,
      w_quality: 0.1,
      opinion_disliked: -0.4,
    });
    expect(() => parseSettings(['nothing=1'])).toThrow('nothing is not a numeric parameter');
    expect(() => parseSettings(['people_cast_weights=1'])).toThrow('not a numeric parameter');
    expect(() => parseSettings(['w_taste='])).toThrow('needs a number');
  });
});

describe('the report', () => {
  it('gives each figure with its interval, and names no title', () => {
    const report = comparisonReport(data(2), { sides }, { anonymise: true, date });
    expect(report).toMatch(/^viewer-1: with answers against without answers; 15 hidden; 12 answers held out/m);
    expect(report).toMatch(/^viewer-2: /m);
    expect(report).toMatch(/^recall@100 +\d\.\d{3} \(\d\.\d{3}\.\.\d\.\d{3}\)/m);
    expect(report).toMatch(/^liked\/disliked, like votes /m);
    expect(report).toMatch(/^hidden titles in the top 100: \d+ gained, \d+ lost$/m);
    expect(report).toMatch(/^favourite\/liked +n\/a/m);
    expect(report).not.toMatch(/\b(alex|sam)\b|Name of|\b[fcx]\d/i);
    expect(comparisonReport(data(2), { sides }, { anonymise: true, date })).toBe(report);
  });
});

describe('the paired difference of log rank', () => {
  it('is that of the same hidden titles ranked by both sides', () => {
    const made = data(1);
    // The side with answers ranks every title one place lower down than the other
    let run = 0;
    const rank = ({ pool }: RankerInput) => (run++ === 1 ? ['x1', 'x2', ...[...pool].filter((id) => id[0] !== 'x')] : [...pool]);
    const { figures } = compareViewer(made, made.inputs.viewers[0]!, { sides }, { date, ranker: { name: 'spy', rank } });
    const found = figures.find((figure) => figure.name === 'mean log2 rank')!;
    expect(found.difference!.value).toBeCloseTo(found.other!.value - found.base!.value);
    expect(found.difference!.value).toBeGreaterThan(0);
    // Paired: every hidden title goes down on every draw, so the interval keeps to one side of zero
    expect(found.difference!.low).toBeGreaterThanOrEqual(0);
  });

  it('is one for every rank doubled, less the lower, with nothing for a title that neither side ranks', () => {
    const base = data(1);
    const more = Array.from({ length: 14 }, (_, index) => `y${index}`);
    const made: Data = {
      ...base,
      vectors: new Map([...base.vectors, ...more.map((id) => [id, Float32Array.of(1, 1)] as const)]),
      ratings: new Map([...base.ratings, ...more.map((id) => [id, { averageRating: 7, voteCount: 5000 }] as const)]),
      titles: [...base.titles, ...more.map((imdbId) => ({ ...base.titles[0]!, imdbId }))],
    };
    // f06 to f20 are hidden. One side ranks the first 14 at 1 to 14, the other at 2 to 28, and neither ranks f20
    const hidden = Array.from({ length: 14 }, (_, index) => `f${String(index + 6).padStart(2, '0')}`);
    const near = () => hidden;
    const far = () => hidden.flatMap((id, index) => [more[index]!, id]);
    const difference = (order: (() => string[])[]) => {
      let run = 0;
      const rank = () => order[run++ % 2]!();
      const { figures } = compareViewer(made, made.inputs.viewers[0]!, { sides }, { date, ranker: { name: 'spy', rank } });
      return figures.find((figure) => figure.name === 'mean log2 rank')!.difference!;
    };
    // log2 of twice a rank is one more: 14 of the 15 titles go down by one
    expect(difference([near, far]).value).toBeCloseTo(14 / 15);
    expect(difference([far, near]).value).toBeCloseTo(-14 / 15);
    // Drawn on the same titles, a difference is at most one on any draw
    expect(difference([near, far]).high).toBeCloseTo(1);
  });
});

describe('what is handed to the system admin', () => {
  it('is the comparison itself, with how many answers and watches it rests on, for each viewer', () => {
    const made = data(2);
    const skipped = { ...made.inputs.titles.at(-1)!, titleId: 'skipped', opinions: [answer(1, 'skip')] };
    const given = { ...made, inputs: { ...made.inputs, titles: [...made.inputs.titles, skipped] } };
    const compared = compareAll(given, { sides }, { date });
    const [one, two] = handedIn(given, compared);
    // The one on the hidden film is the first viewer's alone, and a skip is no answer
    expect([one, two]).toMatchObject([
      { viewerId: 1, answers: 19, watches: 15 },
      { viewerId: 2, answers: 18, watches: 15 },
    ]);
    const recall = compared[0]!.figures.find(({ name }) => name === 'recall@100')!;
    expect(one!.figures.find(({ measure }) => measure === 'recall_15')).toEqual({
      measure: 'recall_15',
      engine: recall.base!.value,
      strategy: recall.other!.value,
      low: recall.difference!.low,
      high: recall.difference!.high,
    });
    expect(comparisonReport(given, { sides }, { date }, compared)).toBe(comparisonReport(given, { sides }, { date }));
  });
});
