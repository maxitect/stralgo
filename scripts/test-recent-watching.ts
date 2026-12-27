// Test of recent watching beside the ratings (T076, SPEC §9.2). Reads DATABASE_URL, writes only the configured viewers, prints no title.
//   --sealed-ids <csv>    imdb_id,viewer of the answers no figure may read. Required
//   --section splits      the windows and the answers, no figure of the engine
//   --section mechanism   why the ratings cost next watches
//   --section candidates  next watches and order of the four candidates
//   --section rows        the rows of the engine and of --candidate, by the held out answers
//   --section sealed      the one reading of the sealed answers, for --candidate
//   --date <day>          the day taken as today for the order and the rows
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { cell, type Figure } from '../src/backtest/compare.js';
import { type FullData, type Hidden, hiddenRanks, orderFigures, orderRanks, type Variant, type Viewer } from '../src/backtest/full.js';
import { rowTable } from '../src/backtest/full-rows.js';
import { loadFullData } from '../src/backtest/load.js';
import { candidates, mechanism, placesOfRecent, watchFigures } from '../src/backtest/recent.js';
import { eligibility, eligibilityContext, rankerInput } from '../src/backtest/run.js';
import { sealAnswers, windows } from '../src/backtest/splits.js';
import { loadConfig } from '../src/config.js';
import { closeDb } from '../src/db/index.js';
import { ensureViewers } from '../src/db/viewers.js';
import { answer, buildProfile } from '../src/engine/profile.js';

const { values: args } = parseArgs({
  options: {
    'sealed-ids': { type: 'string' },
    section: { type: 'string' },
    candidate: { type: 'string' },
    date: { type: 'string', default: '2026-12-26T21:30:00Z' },
  },
});

const FIVES = { size: 5, behind: 10, most: Infinity };
const FIFTEENS = { size: 15, behind: 15, most: 4 };
const engine: Variant = { name: 'engine' };
const date = new Date(args.date);

const figure = ({ name, base, other, difference }: Figure, digits = 3) =>
  `    ${name.padEnd(28)}${cell(base, digits).padEnd(26)}${cell(other, digits).padEnd(26)}${cell(difference, digits, true)}`;

const label = (index: number) => `viewer-${index + 1}`;

function splits(data: FullData) {
  return data.inputs.viewers.map((viewer, i) => {
    const given = data.inputs.titles.filter((title) => answer(title, viewer.id)).length;
    const counts = [FIVES, FIFTEENS].map((shape) => `${windows(data.inputs, viewer, shape).length} windows of ${shape.size}`);
    return `${label(i)}: ${given} answers read, ${counts.join(', ')}`;
  });
}

type Ranks = Hidden[][];

/** The hidden titles of each viewer under a variant. */
const ranksOf = (data: FullData, variant: Variant, shape = FIVES): Ranks =>
  data.inputs.viewers.map((viewer) => hiddenRanks(data, viewer, variant, windows(data.inputs, viewer, shape)));

function watchLines(name: string, base: Ranks, other: Ranks) {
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

function placeLines(data: FullData) {
  return data.inputs.viewers.flatMap((viewer, i) =>
    [mechanism.noAnswers, engine].map((variant) => {
      const found = windows(data.inputs, viewer, FIVES).flatMap(({ hidden, visible, cutoff }) => {
        const input = rankerInput(data, viewer, visible, cutoff);
        const removedBy = eligibility(data, eligibilityContext(data, viewer.id, visible, cutoff), cutoff);
        const profile = buildProfile(viewer, variant.profile?.(visible, viewer, cutoff) ?? visible, cutoff);
        const pool = [...input.pool].filter((titleId) => !removedBy(titleId));
        return placesOfRecent({ ...input, viewer, profile }, hidden.filter((titleId) => data.vectors.has(titleId)), pool);
      });
      const mean = (of: (one: (typeof found)[number]) => number) => (found.reduce((sum, one) => sum + of(one), 0) / found.length).toFixed(2);
      const above = found.filter((one) => one.closeness >= 0.95).length;
      return (
        `${label(i)}, ${variant.name}: of the 10 nearest, ${mean((one) => one.places)} are recent watches (${mean((one) => one.expected)} by chance); ` +
        `mean percentile by closeness to a recent watch ${mean((one) => one.closeness)}, ${above} of ${found.length} in the closest 5%`
      );
    }),
  );
}

function mechanismLines(data: FullData) {
  const base = ranksOf(data, engine);
  const against = (variant: Variant) => ranksOf(data, variant);
  const random = mechanism.random.map((variant) => watchFigures(base.flat(), against(variant).flat()).hits[1]);
  return [
    ...placeLines(data),
    ...[mechanism.noAnswers, mechanism.libraryPick, ...mechanism.others].flatMap((variant) => watchLines(variant.name, base, against(variant))),
    `random pick, ${random.length} draws: hits together ${random.join(', ')}, mean ${(random.reduce((a, b) => a + b, 0) / random.length).toFixed(1)}`,
  ];
}

function orderLines(data: FullData, viewer: Viewer, i: number, variants: Variant[], parts?: Parameters<typeof orderRanks>[5]) {
  const order = orderRanks(data, viewer, [engine, ...variants], 'all', date, parts);
  const count = (kind: string) => order.pairs.filter((pair) => pair.kind === kind).length;
  return [
    `${label(i)}: ${order.titles.length} answers held out, ${count('liked')} pairs of liked over disliked`,
    ...variants.flatMap((variant, at) => [`  ${variant.name}`, ...orderFigures(data, order, at + 1).map((one) => figure(one))]),
  ];
}

function candidateLines(data: FullData) {
  return [
    ...[FIVES, FIFTEENS].flatMap((shape) => {
      const base = ranksOf(data, engine, shape);
      return [
        `### Next watches, windows of ${shape.size}`,
        ...candidates.flatMap((variant) => watchLines(variant.name, base, ranksOf(data, variant, shape))),
      ];
    }),
    '### Order of the answers',
    ...data.inputs.viewers.flatMap((viewer, i) => orderLines(data, viewer, i, candidates)),
  ];
}

function chosen(): Variant {
  const found = candidates.find((one) => one.name === args.candidate);
  if (!found) throw new Error(`--candidate is one of ${candidates.map((one) => one.name).join(', ')}`);
  return found;
}

async function main() {
  if (!args['sealed-ids']) throw new Error('--sealed-ids needs the list of the sealed answers');
  if (Number.isNaN(date.getTime())) throw new Error('--date needs a date');
  await ensureViewers(loadConfig());
  const all = await loadFullData();
  const ids = new Map(all.inputs.viewers.map((viewer) => [viewer.slug, viewer.id]));
  const [, ...lines] = readFileSync(args['sealed-ids'], 'utf8').trim().split('\n');
  const sealed = new Set(
    lines.map((line) => {
      const [titleId, slug = ''] = line.split(',');
      if (!ids.has(slug)) throw new Error('A sealed answer is of no configured viewer');
      return `${titleId},${ids.get(slug)}`;
    }),
  );
  const isSealed = (titleId: string, viewerId: number) => sealed.has(`${titleId},${viewerId}`);
  const data = { ...all, inputs: sealAnswers(all.inputs, isSealed) };

  const sections: Record<string, () => string[]> = {
    splits: () => splits(data),
    mechanism: () => mechanismLines(data),
    candidates: () => candidateLines(data),
    rows: () => [rowTable(data, 'The rows', [engine, chosen()], 'all', date)],
    // The held out titles leave whole, so no profile reads a sealed answer here either
    sealed: () =>
      data.inputs.viewers.flatMap((viewer, i) =>
        orderLines(all, viewer, i, [chosen()], [(titleId: string) => isSealed(titleId, viewer.id)]),
      ),
  };
  const section = sections[args.section ?? ''];
  if (!section) throw new Error(`--section is one of ${Object.keys(sections).join(', ')}`);
  console.log([`95% intervals from 2000 resamples; base, other, difference; ${lines.length} answers sealed`, ...section()].join('\n'));
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(closeDb);
