// Test of recent watching beside the ratings (T076, SPEC §9.2). Reads DATABASE_URL, writes only the configured viewers, prints no title.
//   --sealed-ids <csv>    imdb_id,viewer of the answers no figure may read. Required
//   --section splits      the windows and the answers, no figure of the engine
//   --section mechanism   why the ratings cost next watches
//   --section candidates  next watches and order of the four candidates
//   --section rows        the rows of the engine and of --candidate, by the held out answers
//   --section sealed      the one reading of the sealed answers, for --candidate
//   --date <day>          the day taken as today for the order and the rows
import { parseArgs } from 'node:util';
import type { FullData, Variant } from '../src/backtest/full.js';
import { rowTable } from '../src/backtest/full-rows.js';
import { loadSealedData } from '../src/backtest/load.js';
import { candidates, mechanism, placesOfRecent, watchFigures } from '../src/backtest/recent.js';
import { eligibility, eligibilityContext, rankerInput } from '../src/backtest/run.js';
import { windows } from '../src/backtest/splits.js';
import { engine, FIFTEENS, FIVES, label, orderLines, ranksOf, watchLines } from '../src/backtest/trial.js';
import { closeDb, FIRST_HOUSEHOLD, householdDb } from '../src/db/index.js';
import { answer, buildProfile } from '../src/engine/profile.js';

// What these measure is the first household's
const db = householdDb(FIRST_HOUSEHOLD);

const { values: args } = parseArgs({
  options: {
    'sealed-ids': { type: 'string' },
    section: { type: 'string' },
    candidate: { type: 'string' },
    date: { type: 'string', default: '2026-12-26T21:30:00Z' },
  },
});

const date = new Date(args.date);

function splits(data: FullData) {
  return data.inputs.viewers.map((viewer, i) => {
    const given = data.inputs.titles.filter((title) => answer(title, viewer.id)).length;
    const counts = [FIVES, FIFTEENS].map((shape) => `${windows(data.inputs, viewer, shape).length} windows of ${shape.size}`);
    return `${label(i)}: ${given} answers read, ${counts.join(', ')}`;
  });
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
    ...data.inputs.viewers.flatMap((viewer, i) => orderLines(data, viewer, i, candidates, date)),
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
  const { all, data, isSealed, count } = await loadSealedData(db, args['sealed-ids']);

  const sections: Record<string, () => string[]> = {
    splits: () => splits(data),
    mechanism: () => mechanismLines(data),
    candidates: () => candidateLines(data),
    rows: () => [rowTable(data, 'The rows', [engine, chosen()], 'all', date)],
    // The held out titles leave whole, so no profile reads a sealed answer here either
    sealed: () =>
      data.inputs.viewers.flatMap((viewer, i) =>
        orderLines(all, viewer, i, [chosen()], date, [(titleId: string) => isSealed(titleId, viewer.id)]),
      ),
  };
  const section = sections[args.section ?? ''];
  if (!section) throw new Error(`--section is one of ${Object.keys(sections).join(', ')}`);
  console.log([`95% intervals from 2000 resamples; base, other, difference; ${count} answers sealed`, ...section()].join('\n'));
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(closeDb);
