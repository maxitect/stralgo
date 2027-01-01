// Test of the scale of taste (T084, SPEC §9.2). Reads DATABASE_URL, writes only the configured viewers, prints no title.
//   --sealed-ids <csv>    imdb_id,viewer of the answers no figure may read. Required
//   --section order       what each part of the score decides at the top of each row
//   --section watches     next watches of the two scales
//   --section answers     order of the open answers of the two scales
//   --section rows        the rows of the engine and of both scales, by the held out answers
//   --section compare     whose score is the lower in For Us, and how the finished rows change
//   --section sealed      the one reading of the sealed answers, for --scale
//   --date <day>          the day taken as today for the order and the rows
import { parseArgs } from 'node:util';
import type { FullData } from '../src/backtest/full.js';
import { rowTable } from '../src/backtest/full-rows.js';
import { loadSealedData } from '../src/backtest/load.js';
import { lowestCounts, type Part, partShares, rowTops, tasteLeads, TOP } from '../src/backtest/row-order.js';
import { scales } from '../src/backtest/scales.js';
import { engine, FIFTEENS, FIVES, label, orderLines, ranksOf, watchLines } from '../src/backtest/trial.js';
import { closeDb, FIRST_HOUSEHOLD, householdDb } from '../src/db/index.js';
import { params } from '../src/engine/params.js';
import { watchableDate } from '../src/engine/score.js';

// What these measure is the first household's
const db = householdDb(FIRST_HOUSEHOLD);

const { values: args } = parseArgs({
  options: {
    'sealed-ids': { type: 'string' },
    section: { type: 'string' },
    scale: { type: 'string' },
    date: { type: 'string', default: '2026-12-26T21:30:00Z' },
  },
});

const date = new Date(args.date);
const NEW_FROM = '2025-01-01';

/** The rows by place, since a viewer's row id holds their name. */
const rowName = (rowId: string, viewers: FullData['inputs']['viewers']) =>
  viewers.reduce((name, { slug }, i) => name.replace(`for-${slug}-`, `${label(i)} `), rowId.replace('for-us-', 'for us '));

const range = (values: number[], digits = 3) => {
  const sorted = values.toSorted((a, b) => a - b);
  return [sorted[0]!, sorted[Math.floor(sorted.length / 2)]!, sorted.at(-1)!].map((value) => value.toFixed(digits)).join(', ');
};

function orderSection(data: FullData): string[] {
  const tops = rowTops(data, engine, date);
  const found = tops.map(({ rowId, ranked, finished }) => {
    const shares = partShares(ranked);
    const top = ranked.slice(0, TOP);
    const parts = (Object.keys(shares) as Part[]).filter((part) => ranked.some((item) => item.breakdown[part] !== 0));
    const byTaste = ranked.toSorted((a, b) => b.breakdown.taste - a.breakdown.taste).slice(0, TOP);
    const kept = new Set(top.map(({ titleId }) => titleId));
    const final = finished.slice(0, TOP);
    return {
      leads: tasteLeads(shares),
      lines: [
        `${rowName(rowId, data.inputs.viewers)}: taste first by both: ${tasteLeads(shares) ? 'yes' : 'no'}`,
        `    score of the first ${TOP} (min, median, max) ${range(top.map(({ total }) => total))}; finished row shares ${final.filter(({ titleId }) => kept.has(titleId)).length} of ${final.length} titles`,
        `    the ${TOP} highest by taste of the first ${ranked.length}: ${byTaste.filter(({ titleId }) => kept.has(titleId)).length} are in the first ${TOP}`,
        ...parts.map(
          (part) =>
            `    ${part.padEnd(10)} order ${shares[part].order.toFixed(2).padStart(6)}   choice ${String(shares[part].choice).padStart(2)} of ${TOP}   points in the first ${TOP} (min, median, max) ${range(top.map(({ breakdown }) => breakdown[part]))}`,
        ),
      ],
    };
  });
  return [...found.flatMap(({ lines }) => lines), `taste orders the top of ${found.filter(({ leads }) => leads).length} of ${found.length} rows`];
}

function watchSection(data: FullData): string[] {
  return [FIVES, FIFTEENS].flatMap((shape) => {
    const base = ranksOf(data, engine, shape);
    return [
      `### Next watches, windows of ${shape.size}`,
      ...scales.flatMap((scale) => watchLines(scale.name, base, ranksOf(data, scale, shape))),
    ];
  });
}

function compareSection(data: FullData): string[] {
  const titles = new Map(data.titles.map((title) => [title.imdbId, title]));
  const base = rowTops(data, engine, date);
  return [engine, ...scales].flatMap((variant) => {
    const tops = variant === engine ? base : rowTops(data, variant, date);
    const shared = tops.filter(({ totals }) => (totals[0]?.length ?? 0) > 1).flatMap(({ totals }) => totals);
    return [
      `${variant.name}: of the first ${shared.length} titles of For Us the lower score is ${lowestCounts(shared).map((count, i) => `${label(i)}'s ${count}`).join(', ')} times`,
      ...tops.map(({ rowId, finished, ranked }, at) => {
        const places = [TOP, params.row_size].map((size) => {
          const before = new Set(base[at]!.finished.slice(0, size).map(({ titleId }) => titleId));
          return `${finished.slice(0, size).filter(({ titleId }) => !before.has(titleId)).length} of ${size}`;
        });
        const top = finished.slice(0, TOP);
        const fresh = top.filter(({ titleId }) => (watchableDate(titles.get(titleId)!) ?? '') >= NEW_FROM).length;
        const taste = partShares(ranked).taste;
        return (
          `    ${rowName(rowId, data.inputs.viewers).padEnd(16)} titles changed ${places.join(', ')}; at home since 2025: ${fresh}; ` +
          `with a loved person: ${top.filter(({ breakdown }) => breakdown.people > 0).length}; taste: order ${taste.order.toFixed(2)}, choice ${taste.choice}`
        );
      }),
    ];
  });
}

function chosen() {
  const found = scales.find((one) => one.name === args.scale);
  if (!found) throw new Error(`--scale is one of ${scales.map((one) => one.name).join(', ')}`);
  return found;
}

async function main() {
  if (!args['sealed-ids']) throw new Error('--sealed-ids needs the list of the sealed answers');
  if (Number.isNaN(date.getTime())) throw new Error('--date needs a date');
  const { all, data, isSealed, count } = await loadSealedData(db, args['sealed-ids']);
  const sections: Record<string, () => string[]> = {
    order: () => orderSection(data),
    watches: () => watchSection(data),
    answers: () => data.inputs.viewers.flatMap((viewer, i) => orderLines(data, viewer, i, scales, date)),
    rows: () => [rowTable(data, 'The rows', [engine, ...scales], 'all', date)],
    compare: () => compareSection(data),
    // The held out titles leave whole, so no profile reads a sealed answer here either
    sealed: () => {
      const scale = chosen();
      return data.inputs.viewers.flatMap((viewer, i) =>
        orderLines(all, viewer, i, [scale], date, [(titleId: string) => isSealed(titleId, viewer.id)]),
      );
    },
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
