// The search of the learner's settings (SPEC §9.2, T129). Its budget, ranges and rules are fixed here, and are not the
// engine's, so not in params.ts.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { buildProfile } from '../engine/profile.js';
import { learnedRows, viewerLearned } from '../engine/learned.js';
import { params } from '../engine/params.js';
import { viewerTaste } from '../engine/score.js';
import { cell, type Figure, withSettings } from './compare.js';
import { type FullData, hiddenRanks, orderFigures, orderRanks, type Variant, variantInput } from './full.js';
import { keptFigures, rowCounts } from './full-rows.js';
import { watchFigures } from './recent.js';
import { lowestCounts, rowTops } from './row-order.js';
import { foldOf, holdOut, MIN_PAIRS, orderedPairs, pairScore } from './opinion-order.js';
import type { RankerInput } from './baselines.js';
import { eligibility, eligibilityContext, positions, rankerInput, ranking, RECALL_K, scorer } from './run.js';
import { sealAnswers, windows } from './splits.js';
import { engine, FIFTEENS, FIVES, label } from './trial.js';

/** T128's pull request was merged. An answer changed since is fresh. */
export const FRESH_SINCE = new Date('2026-12-29T03:33:25Z');
export const BUDGET = 200;
/** Of the budget, the trials drawn from the whole ranges. The rest are drawn around the best of them. */
export const FIRST_SHARE = 0.75;
export const SEARCH_SEED = 1;
/**
 * The latest windows of next watches of each viewer, left to the outer part. The outer answers move the windows a
 * little, so a few titles are in both parts (SPEC §9.2).
 */
const OUTER_WINDOWS = 4;
const TIE = 0.005;
const NEGATIVES = [0, 0.5, 1, 2] as const;
const LOG_L2 = [-4, 0] as const;
const W_LEARNED = [0.05, 0.55] as const;
const W_TASTE = [0, 0.55] as const;
/** Half of the fifth of a range that the later trials are drawn in. */
const AROUND = 1 / 10;
const FALL = 0.02;
const LOWER_SHARE = 0.8;
const TYPES = ['movie', 'series'] as const;

export type SearchSettings = Record<
  'learned_l2' | 'w_learned' | 'w_taste' | 'learned_plain_weights' | 'learned_negatives',
  number
>;

/** Settings drawn one after another. Each takes five numbers of the stream, drawn around `best` or not. */
export function drawSettings(random: () => number, count: number, best?: SearchSettings): SearchSettings[] {
  const within = ([low, high]: readonly [number, number], centre: number | undefined, u: number) => {
    if (centre === undefined) return low + (high - low) * u;
    const reach = (high - low) * AROUND;
    const [from, to] = [Math.max(low, centre - reach), Math.min(high, centre + reach)];
    return from + (to - from) * u;
  };
  return Array.from({ length: count }, () => {
    const [a, b, c, d, e] = [random(), random(), random(), random(), random()];
    return {
      learned_l2: 10 ** within(LOG_L2, best && Math.log10(best.learned_l2), a),
      w_learned: within(W_LEARNED, best?.w_learned, b),
      w_taste: within(W_TASTE, best?.w_taste, c),
      // A fifth of the range of a setting with a few values holds the best's value alone
      learned_plain_weights: best ? best.learned_plain_weights : d < 0.5 ? 0 : 1,
      learned_negatives: best ? best.learned_negatives : NEGATIVES[Math.floor(e * NEGATIVES.length)]!,
    };
  });
}

export type Outcome = { refused: boolean; hits: number; figure?: number };
export type Trial = SearchSettings & { trial: number; refused: boolean; figure?: number };

/** The trial that goes on: of those within 0.005 of the best figure, the most regularised and the most sparing. */
export function bestOf(trials: readonly Trial[]): Trial | undefined {
  const scored = trials.filter((one) => !one.refused && one.figure !== undefined);
  const top = Math.max(...scored.map((one) => one.figure!));
  return scored
    .filter((one) => one.figure! >= top - TIE)
    .sort(
      (a, b) =>
        b.learned_l2 - a.learned_l2 ||
        a.learned_negatives - b.learned_negatives ||
        a.w_learned - b.w_learned ||
        a.trial - b.trial,
    )[0];
}

const COLUMNS = ['trial', 'learner', 'learned_l2', 'w_learned', 'w_taste', 'learned_plain_weights', 'learned_negatives', 'refused', 'figure'];

export const startTrials = (path: string) => writeFileSync(path, `${COLUMNS.join(',')}\n`, { flag: 'wx' });

export const appendTrial = (path: string, one: Trial) =>
  appendFileSync(
    path,
    `${[one.trial, 'linear', one.learned_l2, one.w_learned, one.w_taste, one.learned_plain_weights, one.learned_negatives, one.refused, one.figure ?? ''].join(',')}\n`,
  );

const trialLine = z.object({
  trial: z.coerce.number().int(),
  learner: z.literal('linear'),
  learned_l2: z.coerce.number(),
  w_learned: z.coerce.number(),
  w_taste: z.coerce.number(),
  learned_plain_weights: z.coerce.number(),
  learned_negatives: z.coerce.number(),
  refused: z.enum(['true', 'false']).transform((value) => value === 'true'),
  figure: z.string().transform((value) => (value === '' ? undefined : Number(value))),
});

export const readTrials = (path: string): Trial[] => {
  const [header, ...lines] = readFileSync(path, 'utf8').trim().split('\n');
  const names = header!.split(',');
  return lines.map((line) => trialLine.parse(Object.fromEntries(line.split(',').map((value, i) => [names[i], value]))));
};

export const settingsOf = ({ learned_l2, w_learned, w_taste, learned_plain_weights, learned_negatives }: SearchSettings) => ({
  learned_l2,
  w_learned,
  w_taste,
  learned_plain_weights,
  learned_negatives,
});

/**
 * The answers in their three parts. `inner` holds those the search may read, `open` those and the outer ones, and the
 * fresh ones are in neither.
 */
export function splitAnswers(all: FullData, isSealed: (titleId: string, viewerId: number) => boolean, since = FRESH_SINCE) {
  const changed = new Set(
    all.inputs.titles.flatMap(({ titleId, opinions = [] }) =>
      opinions.flatMap((one) => (one.updatedAt > since ? [`${titleId},${one.viewerId}`] : [])),
    ),
  );
  const isFresh = (titleId: string, viewerId: number) => changed.has(`${titleId},${viewerId}`);
  const isOuter = (titleId: string, viewerId: number) =>
    !isFresh(titleId, viewerId) && (isSealed(titleId, viewerId) || foldOf(titleId) % 2 === 1);
  const without = (hidden: (titleId: string, viewerId: number) => boolean): FullData => ({
    ...all,
    inputs: sealAnswers(all.inputs, hidden),
  });
  return {
    inner: without((titleId, viewerId) => isFresh(titleId, viewerId) || isOuter(titleId, viewerId)),
    open: without(isFresh),
    isOuter,
    isFresh,
  };
}

/** A way to rank a pool under any settings, from all that they leave unchanged. */
function ranker(input: RankerInput) {
  const totals = scorer(input, viewerTaste(input.profile, input.vectors, input.pool));
  const pool = [...input.pool];
  return () => {
    const learned = params.w_learned === 0 ? undefined : viewerLearned(input.profile, input.vectors, input.pool);
    return ranking(input, pool, totals(learned));
  };
}

/**
 * The inner part, ready to score any settings: the next watches of the earlier windows, and liked over disliked on the
 * answers of `data`, a quarter held out in turn. Every place is the one `hiddenRanks` and `orderRanks` give.
 */
export function innerEvaluator(data: FullData, date: Date) {
  const watched = data.inputs.viewers.flatMap((viewer) =>
    windows(data.inputs, viewer, FIVES)
      .slice(OUTER_WINDOWS)
      .map(({ hidden, cutoff, visible }) => {
        const input = variantInput(data, viewer, visible, engine, cutoff, hidden);
        const removedBy = eligibility(data, eligibilityContext(data, viewer.id, visible, cutoff), cutoff);
        const rank = ranker({ ...input, pool: new Set([...input.pool].filter((titleId) => !removedBy(titleId))) });
        return { hidden, rank };
      }),
  );
  const answered = data.inputs.viewers.map((viewer) => {
    const rows = learnedRows(buildProfile(viewer, data.inputs, date), data.vectors);
    const liked = rows.filter((row) => row.liked).length;
    const folds = [0, 1, 2, 3].flatMap((fold) => {
      const { held, visible } = holdOut(data.inputs, viewer.id, fold);
      if (!held.length) return [];
      const { pool } = rankerInput(data, viewer, visible, date);
      const pairs = orderedPairs(held.filter(({ titleId }) => pool.has(titleId))).liked;
      if (!pairs.length) return [];
      const input = variantInput(data, viewer, visible, engine, date, []);
      return [{ pairs, input, rank: ranker(input) }];
    });
    return { liked, disliked: rows.length - liked, folds };
  });

  const figure = () =>
    answered.reduce((sum, { liked, disliked, folds }) => {
      // Has a model at the settings now in force
      if (Math.min(liked, disliked) < params.learned_min_answers) return sum;
      const scores = folds.flatMap(({ pairs, input, rank }) => {
        const places = positions(rank, input);
        return pairs.map((pair) => pairScore(pair, places));
      });
      return scores.length < MIN_PAIRS ? sum : sum + scores.reduce<number>((total, one) => total + one, 0) / scores.length;
    }, 0);
  const hits = () =>
    watched.reduce((sum, { hidden, rank }) => {
      const top = new Set(rank().slice(0, RECALL_K));
      return sum + hidden.filter((titleId) => top.has(titleId)).length;
    }, 0);
  let engineHits: number | undefined;

  return {
    hidden: watched.reduce((sum, { hidden }) => sum + hidden.length, 0),
    engine: () => ({ hits: (engineHits ??= hits()), figure: figure() }),
    /** Refused if fewer hidden titles come in the first 100 than under the engine, and then it has no figure. */
    trial(settings: SearchSettings): Outcome {
      engineHits ??= hits();
      return withSettings(settings, () => {
        const found = hits();
        return found < engineHits! ? { refused: true, hits: found } : { refused: false, hits: found, figure: figure() };
      });
    },
  };
}

const range = (one: Figure, digits = 3) => cell(one.difference, digits, true);
const below = (one: Figure) => !!one.difference && one.difference.high < 0;
const above = (one: Figure) => !!one.difference && one.difference.low > 0;
const falls = (one: Figure) => !!one.difference && one.difference.value < -FALL;

/** Points 1 to 5 of which learner stands, for one setting, on the answers and windows the search never read. */
export function outerPoints(
  data: FullData,
  isOuter: (titleId: string, viewerId: number) => boolean,
  candidate: Variant,
  date: Date,
) {
  const lines: string[] = [];
  const failed = new Set<number>();
  let better = false;
  const watched = data.inputs.viewers.map((viewer, i) => {
    const latest = windows(data.inputs, viewer, FIVES).slice(0, OUTER_WINDOWS);
    const fifteens = windows(data.inputs, viewer, FIFTEENS);
    const [base, other] = [engine, candidate].map((one) => hiddenRanks(data, viewer, one, latest));
    const five = watchFigures(base!, other!);
    const fifteen = watchFigures(hiddenRanks(data, viewer, engine, fifteens), hiddenRanks(data, viewer, candidate, fifteens));
    const parts = [0, 1, 2, 3].map((fold) => (titleId: string) => foldOf(titleId) === fold && isOuter(titleId, viewer.id));
    const order = orderRanks(data, viewer, [engine, candidate], 'all', date, parts);
    const figures = orderFigures(data, order, 1);
    const [all, alike] = ['liked/disliked', 'liked/disliked, like votes'].map((name) => figures.find((one) => one.name === name)!);
    if (below(five.recall) || above(five.logRank) || below(fifteen.recall) || below(all!) || falls(all!)) failed.add(1);
    if (above(all!)) better = true;
    if (falls(alike!)) failed.add(3);
    const pairs = order.pairs.filter((one) => one.kind === 'liked').length;
    lines.push(
      `${label(i)}: ${order.titles.length} outer answers, ${pairs} pairs; next watches hits ${five.hits[0]} and ${five.hits[1]} of ${five.hidden}`,
      `    recall@100, windows of 5   ${range(five.recall)}`,
      `    log2 rank, windows of 5    ${range(five.logRank, 2)}`,
      `    recall@100, windows of 15  ${range(fifteen.recall)}`,
      `    liked/disliked             ${range(all!)}`,
      `    liked/disliked, like votes ${range(alike!)}`,
    );
    return [base!, other!] as const;
  });
  const together = watchFigures(watched.flatMap(([base]) => base), watched.flatMap(([, other]) => other));
  lines.push(
    `together: ${together.gained} gained, ${together.lost} lost, p = ${together.p.toFixed(3)}, recall@100 ${range(together.recall)}`,
  );
  // By next watches alone nothing is adopted: every earlier test has read them
  if (!better) failed.add(2);

  const made = new Map();
  data.inputs.viewers.forEach((viewer, i) => {
    for (const type of [undefined, ...TYPES]) {
      const { held, counts } = rowCounts(data, [engine, candidate], viewer, 'all', date, made, type, isOuter);
      for (const group of ['for us', 'own'] as const) {
        const [base, side] = [counts[0]![group], counts[1]![group]];
        if (!base.places || !side.places) continue;
        const [kept, refused] = keptFigures(held, base, side);
        if (below(kept) || above(refused)) failed.add(4);
        lines.push(`${label(i)}, ${group}, ${type ?? 'both types'}: liked or wanted ${range(kept, 2)}, refused ${range(refused, 2)}`);
      }
    }
  });

  const shares = [engine, candidate].map((variant) => {
    const shared = rowTops(data, variant, date).filter(({ totals }) => (totals[0]?.length ?? 0) > 1);
    const counts = lowestCounts(shared.flatMap(({ totals }) => totals));
    const decided = counts.reduce((sum, count) => sum + count, 0);
    return counts.map((count) => (decided ? count / decided : 0));
  });
  shares[1]!.forEach((share, i) => {
    if (share > LOWER_SHARE && share > shares[0]![i]!) failed.add(5);
    lines.push(`${label(i)}: lower score in For Us ${(100 * shares[0]![i]!).toFixed(1)}% and ${(100 * share).toFixed(1)}%`);
  });

  lines.push(...[1, 2, 3, 4, 5].map((point) => `point ${point}: ${failed.has(point) ? 'FAIL' : 'pass'}`));
  return { lines, passed: failed.size === 0 };
}

/**
 * Point 6, on the answers changed since the search's data. Without 10 pairs for any viewer nothing is ranked, and
 * `passed` is left out.
 */
export function freshPoint(
  all: FullData,
  isFresh: (titleId: string, viewerId: number) => boolean,
  candidate: Variant,
  date: Date,
): { lines: string[]; passed?: boolean } {
  const viewers = all.inputs.viewers.map((viewer, i) => {
    const held = (titleId: string) => isFresh(titleId, viewer.id);
    const out = holdOut(all.inputs, viewer.id, held);
    const { pool } = rankerInput(all, viewer, out.visible, date);
    const pairs = orderedPairs(out.held.filter(({ titleId }) => pool.has(titleId))).liked.length;
    return { viewer, i, held, pairs };
  });
  const counted = viewers.map(({ i, pairs }) => `${label(i)}: ${pairs} fresh pairs of liked over disliked`);
  if (viewers.every(({ pairs }) => pairs < MIN_PAIRS)) return { lines: [...counted, 'too few to be read'] };
  let better = false;
  let worse = false;
  const lines = viewers.flatMap(({ viewer, i, held, pairs }) => {
    if (pairs < MIN_PAIRS) return [];
    const order = orderRanks(all, viewer, [engine, candidate], 'all', date, [held]);
    const figure = orderFigures(all, order, 1).find((one) => one.name === 'liked/disliked')!;
    if (above(figure)) better = true;
    if (falls(figure)) worse = true;
    return [`${label(i)}: liked/disliked ${range(figure)}`];
  });
  const passed = better && !worse;
  return { lines: [...counted, ...lines, `point 6: ${passed ? 'pass' : 'FAIL'}`], passed };
}
