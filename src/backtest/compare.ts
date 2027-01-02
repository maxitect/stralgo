import { seeded } from '../engine/clusters.js';
import { params } from '../engine/params.js';
import { buildProfile, type ProfileInputs } from '../engine/profile.js';
import type { Ranker } from './baselines.js';
import { meanLog2Rank, medianRank, recallAtK } from './metrics.js';
import { foldOf, holdOut, MIN_PAIRS, orderedPairs, pairScore, voteBands } from './opinion-order.js';
import { type Data, eligibility, eligibilityContext, positions, rankerInput, rankers, RECALL_K } from './run.js';
import { splitHistory } from './split.js';

// SPEC §9.2
const RESAMPLES = 2000;
const INTERVAL = 0.95;

type NumericParam = { [K in keyof typeof params]: (typeof params)[K] extends number ? K : never }[keyof typeof params];

/** Values of engine parameters to try in place of those in `params.ts`. */
export type Settings = Partial<Record<NumericParam, number>>;

/** One of the two runs of a comparison: whether the profile reads the viewer's answers, and under which settings. */
export type Side = { name: string; answers: boolean; settings?: Settings };

export type Comparison = {
  sides: readonly [Side, Side];
  /** The folds of the answers that are held out, each in turn, and scored together. */
  folds?: readonly number[];
  /** A fold whose answers no profile reads and no score counts. */
  seal?: number;
};

/** `name=value` entries, several to a string where commas separate them. */
export function parseSettings(entries: readonly string[]): Settings {
  return Object.fromEntries(
    entries
      .flatMap((entry) => entry.split(','))
      .map((entry) => {
        const [name = '', value] = entry.split('=');
        if (!Object.hasOwn(params, name) || typeof params[name as NumericParam] !== 'number') {
          throw new Error(`${name} is not a numeric parameter of the engine`);
        }
        if (!value || !Number.isFinite(Number(value))) throw new Error(`${name} needs a number, as name=value`);
        return [name, Number(value)];
      }),
  );
}

export function withSettings<T>(settings: Settings, run: () => T): T {
  // Parameters are read when they are used, so a change holds until it is undone
  const live = params as Record<NumericParam, number>;
  const before = Object.fromEntries(Object.keys(settings).map((name) => [name, live[name as NumericParam]]));
  Object.assign(live, settings);
  try {
    return run();
  } finally {
    Object.assign(live, before);
  }
}

type Viewer = ProfileInputs['viewers'][number];

/** The history without the viewer's answers on the titles that match. The titles stay, so the pool does not change. */
function withoutAnswers(visible: ProfileInputs, viewer: Viewer, matches: (titleId: string) => boolean): ProfileInputs {
  const titles = visible.titles.map((title) =>
    matches(title.titleId)
      ? { ...title, opinions: title.opinions?.filter((one) => one.viewerId !== viewer.id) }
      : title,
  );
  return { ...visible, titles };
}

/**
 * What the ranker is given on a side. All but the profile, and the history it is built from, comes from the history
 * with the answers, so that both sides rank the same pool.
 */
function sideInput(data: Data, viewer: Viewer, visible: ProfileInputs, side: Side, date: Date) {
  const history = side.answers ? visible : withoutAnswers(visible, viewer, () => true);
  return { ...rankerInput(data, viewer, visible, date), visible: history, profile: buildProfile(viewer, history, date) };
}

export type Estimate = { value: number; low: number; high: number };

/** A figure of each side and the second less the first. */
export type Figure = { name: string; base?: Estimate; other?: Estimate; difference?: Estimate };

/**
 * The figures with their intervals, by resampling `count` titles with replacement. `measure` takes how often each
 * title was drawn and returns the figure of both sides, so that the two are compared on the same draws.
 */
export function estimate(name: string, count: number, measure: (drawn: Uint32Array) => [number, number]): Figure {
  const once = measure(new Uint32Array(count).fill(1));
  if (once.some(Number.isNaN)) return { name };
  const random = seeded(params.cluster_seed);
  const samples: number[][] = [[], [], []];
  for (let i = 0; i < RESAMPLES; i++) {
    const drawn = new Uint32Array(count);
    for (let j = 0; j < count; j++) drawn[Math.floor(random() * count)]!++;
    const [base, other] = measure(drawn);
    if (Number.isNaN(base) || Number.isNaN(other)) continue;
    [base, other, other - base].forEach((value, index) => samples[index]!.push(value));
  }
  const of = (value: number, index: number): Estimate => {
    const sorted = samples[index]!.sort((a, b) => a - b);
    const at = (share: number) => sorted[Math.round(share * (sorted.length - 1))]!;
    return { value, low: at((1 - INTERVAL) / 2), high: at((1 + INTERVAL) / 2) };
  };
  return { name, base: of(once[0], 0), other: of(once[1], 1), difference: of(once[1] - once[0], 2) };
}

function hiddenFigures(data: Data, viewer: Viewer, { sides, seal }: Comparison, label: string, ranker: Ranker) {
  const { split, finished } = splitHistory(data.inputs, viewer);
  if (!split) throw new Error(`${label} has ${finished} finished titles: the backtest needs more`);
  const { hidden, cutoff } = split;
  const visible =
    seal === undefined ? split.visible : withoutAnswers(split.visible, viewer, (titleId) => foldOf(titleId) === seal);
  const runs = sides.map((side) =>
    withSettings(side.settings ?? {}, () => {
      const input = sideInput(data, viewer, visible, side, cutoff);
      const removedBy = eligibility(data, eligibilityContext(data, viewer.id, visible, cutoff), cutoff);
      const pool = new Set([...input.pool].filter((titleId) => !ranker.engine || !removedBy(titleId)));
      const position = positions(ranker.rank!, { ...input, pool });
      return { ranks: hidden.map((titleId) => position.get(titleId)), poolSize: input.pool.size };
    }),
  );
  const drawnRanks = (drawn: Uint32Array, ranks: (number | undefined)[]) =>
    ranks.flatMap((rank, index) => Array<number | undefined>(drawn[index]!).fill(rank));
  const figure = (name: string, of: (ranks: (number | undefined)[], poolSize: number) => number) =>
    estimate(name, hidden.length, (drawn) => {
      const [base, other] = runs.map(({ ranks, poolSize }) => of(drawnRanks(drawn, ranks), poolSize));
      return [base!, other!];
    });
  const [base, other] = runs.map(({ ranks }) => ranks.map((rank) => rank !== undefined && rank <= RECALL_K));
  return {
    hidden: hidden.length,
    gained: hidden.filter((_, index) => other![index] && !base![index]).length,
    lost: hidden.filter((_, index) => base![index] && !other![index]).length,
    figures: [
      figure(`recall@${RECALL_K}`, (ranks) => recallAtK(ranks, RECALL_K).recall),
      // The difference is paired: both sides are measured on the same draws of the hidden titles (SPEC §9.2)
      figure('mean log2 rank', meanLog2Rank),
      figure('median rank', medianRank),
    ],
  };
}

function orderFigures(
  data: Data,
  viewer: Viewer,
  { sides, folds = [0], seal }: Comparison,
  ranker: Ranker,
  date: Date,
) {
  const inputs = seal === undefined ? data.inputs : holdOut(data.inputs, viewer.id, seal).visible;
  const titles: string[] = [];
  const found: { kind: 'liked' | 'favourite'; pair: readonly [string, string]; scores: number[] }[] = [];
  for (const fold of folds) {
    const { held, visible } = holdOut(inputs, viewer.id, fold);
    const { pool } = rankerInput(data, viewer, visible, date);
    const placeable = held.filter(({ titleId }) => pool.has(titleId));
    const placed = sides.map((side) =>
      withSettings(side.settings ?? {}, () => positions(ranker.rank!, sideInput(data, viewer, visible, side, date))),
    );
    titles.push(...placeable.map(({ titleId }) => titleId));
    for (const [kind, pairs] of Object.entries(orderedPairs(placeable))) {
      for (const pair of pairs) {
        found.push({ kind: kind as 'liked' | 'favourite', pair, scores: placed.map((one) => pairScore(pair, one)) });
      }
    }
  }
  const index = new Map(titles.map((titleId, at) => [titleId, at]));
  const bands = voteBands(titles, data.ratings);
  const figure = (name: string, chosen: typeof found): Figure => {
    if (chosen.length < MIN_PAIRS) return { name };
    const rows = chosen.map(({ pair: [above, below], scores }) => ({
      above: index.get(above)!,
      below: index.get(below)!,
      scores,
    }));
    return estimate(name, titles.length, (drawn) => {
      let [total, base, other] = [0, 0, 0];
      for (const { above, below, scores } of rows) {
        const weight = drawn[above]! * drawn[below]!;
        total += weight;
        base += weight * scores[0]!;
        other += weight * scores[1]!;
      }
      return [base / total, other / total];
    });
  };
  const kind = (wanted: string) => found.filter((one) => one.kind === wanted);
  const alike = (chosen: typeof found) => chosen.filter(({ pair }) => bands.alike(pair));
  const counts = { liked: kind('liked').length, favourite: kind('favourite').length };
  return {
    held: titles.length,
    counts,
    figures: [
      figure('liked/disliked', kind('liked')),
      figure('favourite/liked', kind('favourite')),
      figure('liked/disliked, like votes', alike(kind('liked'))),
      figure('favourite/liked, like votes', alike(kind('favourite'))),
    ],
  };
}

/** Both sides for one viewer, on the same hidden titles, held out answers and ranked pool (SPEC §9.2). */
export function compareViewer(
  data: Data,
  viewer: Viewer,
  comparison: Comparison,
  { date, label = viewer.slug, ranker = rankers[0]! }: { date: Date; label?: string; ranker?: Ranker },
) {
  const { figures, ...hidden } = hiddenFigures(data, viewer, comparison, label, ranker);
  const order = orderFigures(data, viewer, comparison, ranker, date);
  return { ...hidden, held: order.held, counts: order.counts, figures: [...figures, ...order.figures] };
}

export function cell(estimate: Estimate | undefined, digits: number, signed = false): string {
  if (!estimate) return 'n/a';
  const show = (value: number) => `${signed && value > 0 ? '+' : ''}${value.toFixed(digits)}`;
  return `${show(estimate.value)} (${show(estimate.low)}..${show(estimate.high)})`;
}

const line = (name: string, ...cells: string[]) => name.padEnd(30) + cells.map((one) => one.padEnd(26)).join('').trimEnd();

type Options = { anonymise?: boolean; date: Date; ranker?: Ranker };

/** Both sides for every viewer, in configuration order. */
export const compareAll = (data: Data, comparison: Comparison, { anonymise = false, date, ranker }: Options) =>
  data.inputs.viewers.map((viewer, index) => {
    const label = anonymise ? `viewer-${index + 1}` : viewer.slug;
    return { viewer, label, ...compareViewer(data, viewer, comparison, { date, label, ranker }) };
  });

/** The printed comparison, which names no title. `compared` is what `compareAll` found, where it is at hand. */
export function comparisonReport(data: Data, comparison: Comparison, options: Options, compared = compareAll(data, comparison, options)): string {
  const [base, other] = comparison.sides;
  const { folds = [0], seal } = comparison;
  const tables = compared.map(({ label, hidden, gained, lost, held, counts, figures }) => {
    return [
      `${label}: ${other.name} against ${base.name}; ${hidden} hidden; ${held} answers held out (fold ${folds.join(', ')}` +
        `${seal === undefined ? '' : `, fold ${seal} sealed`}), pairs: liked over disliked ${counts.liked}, ` +
        `favourite over liked ${counts.favourite}`,
      line('figure', base.name, other.name, 'difference'),
      ...figures.map(({ name, base, other, difference }) => {
        const digits = name === 'median rank' ? 0 : 3;
        return line(name, cell(base, digits), cell(other, digits), cell(difference, digits, true));
      }),
      `hidden titles in the top ${RECALL_K}: ${gained} gained, ${lost} lost`,
    ].join('\n');
  });
  return [`${INTERVAL * 100}% intervals from ${RESAMPLES} resamples of the titles`, ...tables].join('\n\n');
}
