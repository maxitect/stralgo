import { cell, type Figure } from './compare.js';
import { type FullData, type Hidden, hiddenRanks, orderFigures, orderRanks, type Variant, type Viewer } from './full.js';
import { watchFigures } from './recent.js';
import { windows } from './splits.js';

// What the tests of a change to taste print (SPEC §9.2)
export const FIVES = { size: 5, behind: 10, most: Infinity };
export const FIFTEENS = { size: 15, behind: 15, most: 4 };
export const engine: Variant = { name: 'engine' };

const figure = ({ name, base, other, difference }: Figure, digits = 3) =>
  `    ${name.padEnd(28)}${cell(base, digits).padEnd(26)}${cell(other, digits).padEnd(26)}${cell(difference, digits, true)}`;

export const label = (index: number) => `viewer-${index + 1}`;

type Ranks = Hidden[][];

/** The hidden titles of each viewer under a variant. */
export const ranksOf = (data: FullData, variant: Variant, shape = FIVES): Ranks =>
  data.inputs.viewers.map((viewer) => hiddenRanks(data, viewer, variant, windows(data.inputs, viewer, shape)));

export function watchLines(name: string, base: Ranks, other: Ranks) {
  const row = (who: string, one: Hidden[], two: Hidden[]) => {
    const { hits, hidden, titles, gained, lost, p, recall, logRank } = watchFigures(one, two);
    return [
      `  ${who}: hits ${hits[0]} and ${hits[1]} of ${hidden} (${titles} titles); ${gained} gained, ${lost} lost, p = ${p.toFixed(3)}`,
      figure(recall),
      figure(logRank, 2),
    ];
  };
  return [name, ...base.flatMap((one, i) => row(label(i), one, other[i]!)), ...row('together', base.flat(), other.flat())];
}

/** Every open answer in turn, or those of `parts`. */
export function orderLines(
  data: FullData,
  viewer: Viewer,
  i: number,
  variants: Variant[],
  date: Date,
  parts?: Parameters<typeof orderRanks>[5],
) {
  return orderText(data, i, variants, orderRanks(data, viewer, [engine, ...variants], 'all', date, parts));
}

/** The lines of `orderLines`, for a caller that reads the figures too. */
export function orderText(data: FullData, i: number, variants: Variant[], order: ReturnType<typeof orderRanks>) {
  const count = (kind: string) => order.pairs.filter((pair) => pair.kind === kind).length;
  return [
    `${label(i)}: ${order.titles.length} answers held out, ${count('liked')} pairs of liked over disliked`,
    ...variants.flatMap((variant, at) => [`  ${variant.name}`, ...orderFigures(data, order, at + 1).map((one) => figure(one))]),
  ];
}
