import type { learnerTestFigures, learnerTestParts, learnerTestPoints } from '../db/schema/index.js';
import { params } from '../engine/params.js';
import type { Version } from '../engine/scales.js';
import type { Row } from '../engine/rows.js';
import type { Figure } from './compare.js';
import { type FullData, hiddenRanks, orderFigures, orderRanks, type Variant, type Viewer } from './full.js';
import { keptFigures, rowCounts, variantRows, withoutQuarter } from './full-rows.js';
import { FOLDS } from './opinion-order.js';
import { watchFigures } from './recent.js';
import { lowestCounts, rowTops } from './row-order.js';
import { sealAnswers, windows } from './splits.js';
import { engine, FIFTEENS, FIVES } from './trial.js';

// SPEC §9.2, a test of a learner in the app: the protocol of which learner stands, on the form `added`

export type TestFigure = Omit<typeof learnerTestFigures.$inferInsert, 'testId'>;
export type Point = Pick<typeof learnerTestPoints.$inferSelect, 'point' | 'passed'>;

/** One synchronous piece of work, and whether it asks the learner for values. */
export type Step = { run: () => void; asks: boolean };

/** A piece of a test that compares on one reading of the data: its steps, between which a test may stop, and then its figures. */
export type Part = Pick<typeof learnerTestParts.$inferSelect, 'section' | 'viewerId'> & {
  /** The different calls a learner outside the process is likely to get from the part. */
  calls: number;
  steps: Step[];
  figures: () => TestFigure[];
};

const candidateOf = (version: Version): Variant => ({ name: 'learner', settings: version.settings, learned: version.learned });

// The part alone, every other weight of SPEC §6.4 at 0
const alone = (part: 'w_taste' | 'w_learned', learned?: Variant['learned']): Variant => ({
  name: part,
  learned,
  settings: {
    w_taste: 0,
    w_quality: 0,
    w_fresh: 0,
    w_intent: 0,
    w_curator: 0,
    w_people: 0,
    w_concept: 0,
    w_learned: 0,
    [part]: 1,
  },
});

type Order = ReturnType<typeof orderRanks>;

/** The pairs of the variants, each ranked on its own: every one gives the same pairs in the same order. */
const together = (orders: readonly Order[]): Order => ({
  titles: orders[0]!.titles,
  found: orders.flatMap((one) => one.found),
  pairs: orders[0]!.pairs.map((pair, at) => ({ ...pair, scores: orders.map((one) => one.pairs[at]!.scores[0]!) })),
});

const joined = (orders: readonly Order[]): Order => ({
  titles: orders.flatMap((one) => one.titles),
  found: [orders.flatMap((one) => one.found[0] ?? [])],
  pairs: orders.flatMap((one) => one.pairs),
});

/** A step for each variant and part of the answers, and the order of all of them once every step has run. */
function orderSteps(
  data: FullData,
  viewer: Viewer,
  variants: readonly Variant[],
  date: Date,
  parts: readonly (number | ((titleId: string) => boolean))[],
) {
  const found: Order[][] = variants.map(() => []);
  return {
    steps: parts.flatMap((part) =>
      variants.map((variant, at) => ({
        run: () => void found[at]!.push(orderRanks(data, viewer, [variant], 'all', date, [part])),
        asks: !!variant.learned,
      })),
    ),
    order: () => together(found.map(joined)),
  };
}

const figureOf = (
  viewerId: number,
  measure: TestFigure['measure'],
  { base, other, difference }: Figure,
  rest: Partial<TestFigure> = {},
): TestFigure[] =>
  base && other && difference
    ? [{ viewerId, measure, engine: base.value, learner: other.value, low: difference.low, high: difference.high, ...rest }]
    : [];

/** Liked over disliked over all pairs and over those of similar votes, the second of an order against its first. */
function orderTestFigures(data: FullData, viewerId: number, order: Order): TestFigure[] {
  const figures = orderFigures(data, order, 1);
  const of = order.pairs.filter((pair) => pair.kind === 'liked').length;
  return [
    ...figureOf(viewerId, 'order', figures[0]!, { of }),
    ...figureOf(viewerId, 'order_like_votes', figures[3]!),
  ];
}

function watchPart(data: FullData, viewer: Viewer, variants: Variant[], size: 5 | 15): Part {
  const splits = windows(data.inputs, viewer, size === 5 ? FIVES : FIFTEENS);
  const found = variants.map(() => [] as ReturnType<typeof hiddenRanks>);
  return {
    section: size === 5 ? 'watches_5' : 'watches_15',
    viewerId: viewer.id,
    calls: splits.length,
    steps: splits.flatMap((split) =>
      variants.map((variant, at) => ({
        run: () => void found[at]!.push(...hiddenRanks(data, viewer, variant, [split])),
        asks: !!variant.learned,
      })),
    ),
    figures: () => {
      const { hits, hidden, recall, logRank } = watchFigures(found[0]!, found[1]!);
      if (!hidden) return [];
      if (size === 15) return figureOf(viewer.id, 'recall_15', recall, { of: hidden });
      return [
        { viewerId: viewer.id, measure: 'hits_5', engine: hits[0], learner: hits[1], of: hidden },
        ...figureOf(viewer.id, 'recall_5', recall, { of: hidden }),
        ...figureOf(viewer.id, 'log_rank_5', logRank, { of: hidden }),
      ];
    },
  };
}

function orderPart(data: FullData, viewer: Viewer, [base, candidate]: Variant[], date: Date): Part {
  const variants = [base!, candidate!, alone('w_taste'), alone('w_learned', candidate!.learned)];
  const { steps, order } = orderSteps(data, viewer, variants, date, [...Array(FOLDS).keys()]);
  return {
    section: 'order',
    viewerId: viewer.id,
    // The learner beside the engine and on its own asks the same
    calls: FOLDS,
    steps,
    figures: () => {
      const all = order();
      const pick = (first: number, second: number): Order => ({
        ...all,
        found: [all.found[first]!, all.found[second]!],
        pairs: all.pairs.map((pair) => ({ ...pair, scores: [pair.scores[first]!, pair.scores[second]!] })),
      });
      const own = orderTestFigures(data, viewer.id, pick(2, 3)).filter((one) => one.measure === 'order');
      return [...orderTestFigures(data, viewer.id, pick(0, 1)), ...own.map((one) => ({ ...one, measure: 'order_alone' as const }))];
    },
  };
}

const ROW_PARTS = [
  { section: 'rows', type: undefined },
  { section: 'rows_films', type: 'movie' },
  { section: 'rows_series', type: 'series' },
] as const;

/** The held out titles that the first places of _For Us_ and of each own row hold, by both together and by each type. */
function rowParts(data: FullData, variants: Variant[], date: Date): Part[] {
  // The rows of a variant and quarter are the same for every viewer and type
  const made = new Map<string, Row[][]>();
  const assemble = [...Array(FOLDS).keys()].flatMap((fold) =>
    variants.map((variant, at) => ({
      run: () => {
        const key = `${at}:${fold}`;
        if (!made.has(key)) made.set(key, variantRows(data, withoutQuarter(data.inputs, fold), variant, date));
      },
      asks: !!variant.learned,
    })),
  );
  return ROW_PARTS.map(({ section, type }) => ({
    section,
    viewerId: null,
    // The other two find the rows made
    calls: section === 'rows' ? FOLDS * data.inputs.viewers.length : 0,
    steps: assemble,
    figures: () =>
      data.inputs.viewers.flatMap((viewer) => {
        const { held, counts } = rowCounts(data, variants, viewer, 'all', date, made, type);
        return (['for us', 'own'] as const).flatMap((group) => {
          const [base, side] = [counts[0]![group], counts[1]![group]];
          if (!base.places || !side.places) return [];
          const [liked, refused] = keptFigures(held, base, side);
          const rest = { rowGroup: group === 'own' ? ('own' as const) : ('for_us' as const), titleType: type ?? null };
          return [...figureOf(viewer.id, 'rows_liked', liked, rest), ...figureOf(viewer.id, 'rows_refused', refused, rest)];
        });
      }),
  }));
}

/** The share of the first titles of _For Us_ that each viewer scores lower than the other (SPEC §9.2, point 5). */
function sharePart(data: FullData, variants: Variant[], date: Date): Part {
  const found: number[][] = [];
  return {
    section: 'share',
    viewerId: null,
    calls: data.inputs.viewers.length,
    steps: variants.map((variant, at) => ({
      run: () => {
        const shared = rowTops(data, variant, date).filter(({ totals }) => (totals[0]?.length ?? 0) > 1);
        found[at] = lowestCounts(shared.flatMap(({ totals }) => totals));
      },
      asks: !!variant.learned,
    })),
    figures: () => {
      const shareOf = (counts: number[], i: number) => counts[i]! / counts.reduce((sum, count) => sum + count, 0);
      return data.inputs.viewers.flatMap(({ id }, i) => {
        const [base, other] = [shareOf(found[0]!, i), shareOf(found[1]!, i)];
        // No row for several viewers, or nothing they score apart
        return Number.isNaN(base) || Number.isNaN(other)
          ? []
          : [{ viewerId: id, measure: 'lower_share' as const, engine: base, learner: other }];
      });
    },
  };
}

/** The parts of a test, over data that already leaves out every sealed answer. */
export function testParts(data: FullData, version: Version, date: Date): Part[] {
  const variants = [engine, candidateOf(version)];
  return [
    ...data.inputs.viewers.flatMap((viewer) => [
      watchPart(data, viewer, variants, 5),
      watchPart(data, viewer, variants, 15),
      orderPart(data, viewer, variants, date),
    ]),
    ...rowParts(data, variants, date),
    sharePart(data, variants, date),
  ];
}

type Sealed = (titleId: string, viewerId: number) => boolean;

/**
 * The parts of a confirmation: the order of the sealed answers of each viewer in `scored`, over the data with every
 * answer. The sealed answers of the other viewers are never read.
 */
export function confirmationParts(all: FullData, scored: readonly Viewer[], sealed: Sealed, version: Version, date: Date): Part[] {
  const variants = [engine, candidateOf(version)];
  return scored.map((viewer) => {
    const inputs = sealAnswers(all.inputs, (titleId, viewerId) => viewerId !== viewer.id && sealed(titleId, viewerId));
    const data = { ...all, inputs };
    const { steps, order } = orderSteps(data, viewer, variants, date, [(titleId) => sealed(titleId, viewer.id)]);
    return { section: 'order', viewerId: viewer.id, calls: 1, steps, figures: () => orderTestFigures(data, viewer.id, order()) };
  });
}

const of = (figures: readonly TestFigure[], measure: TestFigure['measure']) => figures.filter((one) => one.measure === measure);

const falls = (one: TestFigure) => one.learner - one.engine < -params.learner_fall_max;
// An interval that ends at exactly 0 counts as including zero
const above = (one: TestFigure) => one.low != null && one.low > 0;
const below = (one: TestFigure) => one.high != null && one.high < 0;

/** Points 1 to 5 of the protocol, from the figures of a test. */
export function testPoints(figures: readonly TestFigure[]): Point[] {
  const order = of(figures, 'order');
  const lowerShare = of(figures, 'lower_share');
  const passed = [
    ![...of(figures, 'recall_5'), ...of(figures, 'recall_15'), ...order].some(below) &&
      !of(figures, 'log_rank_5').some(above) &&
      !order.some(falls),
    order.some(above),
    !of(figures, 'order_like_votes').some(falls),
    !of(figures, 'rows_liked').some(below) && !of(figures, 'rows_refused').some(above),
    lowerShare.every((one) => one.learner <= Math.max(params.learner_lower_max, one.engine)),
  ];
  return passed.map((ok, i) => ({ point: i + 1, passed: ok }));
}

/** Point 6, from the figures of a confirmation: only the viewers it scored have any. */
export function confirmationPoints(figures: readonly TestFigure[]): Point[] {
  const order = of(figures, 'order');
  return [{ point: 6, passed: order.some(above) && !order.some(falls) }];
}

