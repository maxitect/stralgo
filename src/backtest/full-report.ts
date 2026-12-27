import { params } from '../engine/params.js';
import { answer, buildProfile } from '../engine/profile.js';
import {
  baselines,
  causes,
  compareTable,
  control,
  fixes,
  removals,
  type FullData,
  hiddenRanks,
  noAnswers,
  orderFigures,
  orderRanks,
  parts,
  recallFigures,
  stored,
  type Variant,
  type Viewer,
  wrongLabels,
} from './full.js';
import { rowTable } from './full-rows.js';
import { type Phase, stripAnswers, windows } from './splits.js';
import { visibleBefore } from './split.js';
import { verdictOrderOf } from './verdict-order.js';

export const SECTIONS = ['whole', 'parts', 'causes', 'open', 'labels', 'fix', 'tastes'] as const;
export type Section = (typeof SECTIONS)[number];

const engine: Variant = { name: 'engine' };
const tasted: Variant = { name: 'engine, sampled tastes', draw: 1 };
const DRAWS = [2, 3, 4, 5];
const LABEL_SHARES = [0.1, 0.25, 0.5];
const LABEL_DRAWS = 5;
const CONTROL_DRAWS = 8;

const inTop = (side: readonly { rank?: number }[]) => side.filter((one) => (one.rank ?? Infinity) <= 100).length;

function perViewer(data: FullData, lines: (viewer: Viewer, label: string) => string[]) {
  return data.inputs.viewers.flatMap((viewer, i) => lines(viewer, `viewer-${i + 1}`)).join('\n');
}

function shape(data: FullData, phase: Phase) {
  return perViewer(data, (viewer, label) => {
    const given = data.inputs.titles.flatMap((title) => answer(title, viewer.id)?.opinion ?? []);
    const count = (opinion: string) => given.filter((one) => one === opinion).length;
    const found = windows(data.inputs, viewer);
    return [
      `${label}: ${phase} phase reads ${given.length} answers (favourite ${count('favourite')}, loved ${count('loved')}, liked ${count('liked')}, ` +
        `fine ${count('fine')}, disliked ${count('disliked')}, interested ${count('interested')}, not interested ${count('not_interested')}); ` +
        `${found.length} windows, ${found.length * 15} hidden titles`,
    ];
  });
}

function whole(data: FullData, date: Date, phase: Phase) {
  const list = [engine, ...baselines];
  return [
    compareTable(data, 'The engine against the baselines, equal eligible pools', list, { phase, date }),
    rowTable(data, 'The finished rows against rows filled by the baselines', list, phase, date),
    `### Verdicts\n${perViewer(data, (viewer, label) => {
      const { counts, yesNo } = verdictOrderOf(data, viewer, [], date);
      return [`${label}: ${counts.yes + counts.maybe + counts.no} verdicts, ${yesNo.pairs} pairs: cannot tell yet`];
    })}`,
  ];
}

function partTables(data: FullData, date: Date, phase: Phase) {
  const rows: Variant[] = [
    ...parts.plain,
    { name: 'no type floor', settings: { type_floor: 0 } },
    { name: 'no exploration', settings: { explore_slots: 0 } },
    { name: 'no watchlist bonus', settings: { w_intent: 0 } },
  ];
  const draws = perViewer(data, (viewer, label) =>
    DRAWS.map((draw) => {
      const hits = [undefined, ...parts.tasted].map((part) =>
        inTop(hiddenRanks(data, viewer, { name: 'draw', ...part, draw })),
      );
      return `${label}, draw ${draw}: hits with sampled tastes ${hits[0]}, no people ${hits[1]}, no concepts ${hits[2]}`;
    }),
  );
  return [
    compareTable(data, 'Each part removed', [engine, ...parts.plain], { phase, date }),
    compareTable(data, 'People and concepts removed, with sampled tastes', [tasted, ...parts.tasted], { phase, date }),
    ...(phase === 'open' ? [`### Other draws of the tastes\n${draws}`] : []),
    rowTable(data, 'The rows with a part removed', [engine, ...rows], phase, date),
    rowTable(data, 'The rows with people or concepts removed, sampled tastes', [tasted, ...parts.tasted], phase, date),
    `### The watchlist bonus in the recent watches\n${perViewer(data, (viewer, label) => {
      const items = new Map(data.inputs.titles.flatMap((title) => (title.item ? [[title.titleId, title.item]] : [])));
      const found = windows(data.inputs, viewer);
      const before = found.flatMap(({ hidden, cutoff }) =>
        hidden.filter((id) => (items.get(id)!.ctime?.getTime() ?? Infinity) < cutoff.getTime() - 86_400_000),
      );
      return [`${label}: ${before.length} of ${found.length * 15} hidden titles were in the library a day before their cutoff`];
    })}`,
  ];
}

/** What the answers change in the profile of the latest window. */
function profileShape(data: FullData) {
  return perViewer(data, (viewer, label) => {
    const [first] = windows(data.inputs, viewer);
    if (!first) return [];
    const { visible, cutoff } = first;
    const added = new Set(visible.titles.filter((title) => !title.item && answer(title, viewer.id)).map((t) => t.titleId));
    return [noAnswers.profile!(visible, viewer, cutoff), visible].map((history, i) => {
      const profile = buildProfile(viewer, history, cutoff);
      const sum = (entries: { weight: number }[]) => entries.reduce((total, one) => total + one.weight, 0);
      const unplayed = profile.exemplars.filter((one) => added.has(one.titleId));
      return (
        `${label} ${i ? 'with' : 'without'} answers: ${profile.exemplars.length} exemplars of weight ${sum(profile.exemplars).toFixed(1)} ` +
        `(never played: ${unplayed.length}, weight ${sum(unplayed).toFixed(1)}), ` +
        `${profile.antiExemplars.length} anti-exemplars of weight ${sum(profile.antiExemplars).toFixed(1)}`
      );
    });
  });
}

/** The choice of hidden titles and the titles the answers take from the pool, each on its own. */
function choiceAndPool(data: FullData) {
  return perViewer(data, (viewer, label) => {
    const splits = windows(data.inputs, viewer);
    const all = () => true;
    const unasked = windows(stripAnswers(data.inputs, all), viewer);
    const chosen = unasked.map(({ hidden, cutoff }) => ({
      hidden,
      cutoff,
      visible: visibleBefore(data.inputs, viewer, hidden, cutoff),
    }));
    const shared = unasked.flatMap((w) => w.hidden).filter((id) => splits.some((s) => s.hidden.includes(id))).length;
    const pooled = splits.map((split) => ({ ...split, visible: stripAnswers(split.visible, all) }));
    const cases = [
      ['hidden chosen with answers, equal pool', splits, noAnswers],
      ['hidden chosen without answers, equal pool', chosen, noAnswers],
      ['answered titles back in the pool (no answers)', pooled, engine],
    ] as const;
    return [
      `${label}: ${shared} of ${unasked.length * 15} hidden titles chosen without answers are hidden with them too`,
      ...cases.slice(0, 2).map(([name, given, none]) => {
        const { hits, gained, lost, figures } = recallFigures(
          hiddenRanks(data, viewer, none, given),
          hiddenRanks(data, viewer, engine, given),
        );
        const recall = figures[0]!.difference!;
        return `  ${name}: hits without ${hits[0]}, with ${hits[1]} (${gained} gained, ${lost} lost); difference ${recall.value.toFixed(3)} (${recall.low.toFixed(3)}..${recall.high.toFixed(3)})`;
      }),
      `  ${cases[2][0]}: hits ${inTop(hiddenRanks(data, viewer, engine, pooled))}`,
    ];
  });
}

function controlTable(data: FullData) {
  return perViewer(data, (viewer, label) =>
    Object.keys(removals).map((name) => {
      const hits = Array.from({ length: CONTROL_DRAWS }, (_, draw) => inTop(hiddenRanks(data, viewer, control(name, draw + 1))));
      return `${label}, ${name}: hits ${inTop(hiddenRanks(data, viewer, causes(data).find((one) => one.name === name)!))}; random removals of that many: ${hits.join(', ')}`;
    }),
  );
}

function causeTables(data: FullData, date: Date, phase: Phase) {
  const all: Variant = { name: 'all answers' };
  return [
    `### What the answers add to the profile (latest window)\n${profileShape(data)}`,
    compareTable(data, 'Causes of the lost recall', [all, noAnswers, ...causes(data)], { phase, date, order: false }),
    compareTable(data, 'No answers, with the dislike penalty off', [noAnswers, { ...noAnswers, name: 'no answers, anti_weight 0', settings: { anti_weight: 0 } }], { phase, date, order: false }),
    `### The hidden titles and the pool\n${choiceAndPool(data)}`,
    `### Controls: as many answers taken away at random, ${CONTROL_DRAWS} draws\n${controlTable(data)}`,
  ];
}

function openFindings(data: FullData, date: Date, phase: Phase) {
  const weights: Variant[] = [0, 0.05, 0.1].map((w_people) => ({ name: `w_people ${w_people}`, draw: 1, settings: { w_people } }));
  const anti: Variant[] = [engine, { name: 'anti_weight 0.35', settings: { anti_weight: 0.35 } }];
  return [
    compareTable(data, `anti_weight ${params.anti_weight} against 0.35`, anti, { phase, date }),
    rowTable(data, 'The rows at anti_weight 0.35', anti, phase, date),
    compareTable(data, `w_people, ${params.w_people} shipped, sampled loved people`, [tasted, ...weights], { phase, date }),
    rowTable(data, 'The rows by w_people', [tasted, ...weights], phase, date),
  ];
}

function labelTable(data: FullData, date: Date, phase: Phase) {
  const spread = (values: number[]) =>
    `mean ${(values.reduce((a, b) => a + b, 0) / values.length).toFixed(3)} (${Math.min(...values).toFixed(3)}..${Math.max(...values).toFixed(3)})`;
  return [
    `### Wrong audience labels, ${LABEL_DRAWS} draws each\n${perViewer(data, (viewer, label) => {
      const measure = (variant: Variant) => {
        const order = orderRanks(data, viewer, [variant], phase, date);
        return { hits: inTop(hiddenRanks(data, viewer, variant)), liked: orderFigures(data, order, 0)[0]!.base?.value ?? NaN };
      };
      const exact = measure(engine);
      return [
        `${label}, labels as they are: hits ${exact.hits}, liked/disliked ${exact.liked.toFixed(3)}`,
        ...LABEL_SHARES.map((share) => {
          const found = Array.from({ length: LABEL_DRAWS }, (_, draw) => measure(wrongLabels(share, draw + 1)));
          return `${label}, ${share * 100}% wrong: hits ${spread(found.map((one) => one.hits))}, liked/disliked ${spread(found.map((one) => one.liked))}`;
        }),
      ];
    })}`,
  ];
}

function fixTables(data: FullData, date: Date, phase: Phase) {
  return [compareTable(data, 'A candidate fix of the lost recall', [engine, noAnswers, ...fixes], { phase, date })];
}

/** The parts that need tastes and `w_people`, with what the viewers stated rather than a sample of it. */
function tasteTables(data: FullData, date: Date, phase: Phase) {
  if (![...(data.tastes?.values() ?? [])].some((one) => one.loved.length + one.less.length + one.concepts.length)) {
    return ['### The stored tastes\nnone stored'];
  }
  const { recall, both, rows } = stored;
  return [
    `### The stored tastes\n${perViewer(data, (viewer, label) => {
      const { loved, less, concepts } = data.tastes!.get(viewer.id)!;
      const people = new Set(loved.map((one) => one.personId));
      const theirs = new Set(data.credits.filter((credit) => people.has(credit.personId)).map((credit) => credit.titleId));
      const hidden = windows(data.inputs, viewer).flatMap((one) => one.hidden);
      const count = (answer: string) => concepts.filter((one) => one.answer === answer).length;
      return [
        `${label}: people loved ${loved.length}, less ${less.length}; concepts, studios and channels loved ${count('favourite') + count('love')}, ` +
          `less ${count('less')}, never ${count('never')}; ${hidden.filter((id) => theirs.has(id)).length} of ${hidden.length} hidden titles have a loved person`,
      ];
    })}`,
    compareTable(data, 'The stored tastes, a part removed or weighed less', [engine, ...recall, ...both], { phase, date }),
    rowTable(data, 'The rows with the stored tastes', [engine, ...both, ...rows], phase, date),
  ];
}

/** The one reading of the sealed quarter: every figure it confirms, in one run (SPEC §9.2). */
function sealedTables(data: FullData, date: Date) {
  const phase = 'sealed';
  const checked: Variant[] = [
    engine,
    ...baselines,
    { name: 'no taste', settings: { w_taste: 0 } },
    { name: 'anti_weight 0.35', settings: { anti_weight: 0.35 } },
    noAnswers,
    ...fixes,
  ];
  return [
    compareTable(data, 'The sealed quarter', checked, { phase, date }),
    rowTable(data, 'The rows judged by the sealed quarter', [engine, ...baselines, checked[5]!], phase, date),
  ];
}

const tables = { whole, parts: partTables, causes: causeTables, open: openFindings, labels: labelTable, fix: fixTables, tastes: tasteTables };

/** The sections of the full test (SPEC §9.2), which name no title. `data` is already that of the phase. */
export function fullReport(data: FullData, { phase, date, sections }: { phase: Phase; date: Date; sections: readonly Section[] }) {
  const found = phase === 'sealed' ? sealedTables(data, date) : sections.flatMap((section) => tables[section](data, date, phase));
  return [shape(data, phase), ...found].join('\n\n');
}
