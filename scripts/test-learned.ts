// The measurement of the model that learns (T126 and T128, SPEC §9.2). Reads DATABASE_URL, writes only the configured viewers,
// prints no title.
//   --sealed-ids <csv>    imdb_id,viewer of the answers no figure may read. Required
//   --section part        order of the held out answers: taste alone, learned alone, the engine with learned at 0.2
//   --section time        the time of one fit and of scoring the pool
//   --section watches     next watches of each form against the engine (T128)
//   --section answers     order of the open answers
//   --section rows        the rows, by the held out answers: both types together, then films and series alone
//   --section compare     whose score is the lower in For Us, and how the finished rows change
//   --section moved       how the rows change with each viewer's 10 latest open answers
//   --section sealed      the one reading of the sealed answers, for --candidate
//   --section weights     quality, freshness and people at half and at one and a half times, on --candidate
//   --candidate <name>    'linear added' or 'linear in place'
//   --set name=value      an engine parameter in place of the one in params.ts, repeatable
//   --date <day>          the day taken as today
//   --learner <name>      a model of the learner service in place of the linear one: tabpfn-open or stand-in. Needs
//   --dimensions <n>      the principal components the model is given (0: the vectors), and
//   --cache <dir>         where its answers are kept, under the main checkout's .private/. LEARNER_URL fills it.
//                         A service on another LEARNER_DEVICE needs a directory of its own
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parseSettings, withSettings } from '../src/backtest/compare.js';
import { learnerCache } from '../src/backtest/learner-cache.js';
import { type FullData, orderFigures, orderRanks, type Variant } from '../src/backtest/full.js';
import { rowTable } from '../src/backtest/full-rows.js';
import { loadSealedData } from '../src/backtest/load.js';
import { rankerInput } from '../src/backtest/run.js';
import { lowestCounts, rowTops, TOP } from '../src/backtest/row-order.js';
import { sealAnswers } from '../src/backtest/splits.js';
import { engine, FIFTEENS, FIVES, label, orderLines, orderText, ranksOf, watchLines } from '../src/backtest/trial.js';
import { closeDb } from '../src/db/index.js';
import { currentModel } from '../src/db/schema/embeddings.js';
import { fitLinear, type LearnedOf, learnedRows, learnedWith, linearValues, viewerLearned } from '../src/engine/learned.js';
import { params } from '../src/engine/params.js';
import { answer, buildProfile } from '../src/engine/profile.js';
import { rescaleTaste } from '../src/engine/score.js';
import { loadEnv } from '../src/env.js';
import { learnerModels } from '../src/sources/learner.js';

const { values: args } = parseArgs({
  options: {
    'sealed-ids': { type: 'string' },
    section: { type: 'string' },
    set: { type: 'string', multiple: true },
    date: { type: 'string', default: '2026-12-26T21:30:00Z' },
    learner: { type: 'string' },
    dimensions: { type: 'string' },
    cache: { type: 'string' },
    candidate: { type: 'string' },
  },
});

const date = new Date(args.date);
const LEARNED_WEIGHT = 0.2;
const TIMINGS = 3;
const LATEST = 10;
// SPEC §9.2, which learner stands
const forms = {
  added: { w_learned: 0.2 },
  'in place': { w_taste: 0, w_learned: 0.55 },
};
const SCALED = ['w_quality', 'w_fresh', 'w_people'] as const;
const TYPES = ['movie', 'series'] as const;

// Every weight of SPEC §6.4 but the part's own at 0
const alone = (name: string, part: 'w_taste' | 'w_learned'): Variant => ({
  name,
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

const variantsWith = (learned: LearnedOf): Variant[] => [
  alone('taste alone', 'w_taste'),
  { ...alone('learned alone', 'w_learned'), learned },
  { name: `engine with learned at ${LEARNED_WEIGHT}`, settings: { w_learned: LEARNED_WEIGHT }, learned },
];

/** The rows of each viewer's model over the history that is read, and whether there are enough for one. */
function modelRows(data: FullData, viewer: FullData['inputs']['viewers'][number]) {
  const rows = learnedRows(buildProfile(viewer, data.inputs, date), data.vectors);
  const liked = rows.filter((row) => row.liked).length;
  return { rows, liked, disliked: rows.length - liked, has: Math.min(liked, rows.length - liked) >= params.learned_min_answers };
}

/** What a section is given besides the data: the learner, and whether it is the linear one. */
type Learner = { learnedOf: LearnedOf; isLinear: boolean };
type Loaded = Awaited<ReturnType<typeof loadSealedData>>;

const candidatesOf = ({ learnedOf }: Learner): Variant[] =>
  Object.entries(forms).map(([form, settings]) => ({ name: `${args.learner ?? 'linear'} ${form}`, settings, learned: learnedOf }));

function chosen(learner: Learner): Variant {
  const all = candidatesOf(learner);
  const found = all.find((one) => one.name === args.candidate);
  if (!found) throw new Error(`--candidate is one of ${all.map((one) => one.name).join(', ')}`);
  return found;
}

/** The rows by place, since a viewer's row id holds their name. */
const rowName = (rowId: string, viewers: FullData['inputs']['viewers']) =>
  viewers.reduce((name, { slug }, i) => name.replace(`for-${slug}-`, `${label(i)} `), rowId.replace('for-us-', 'for us '));

function watchSection({ data }: Loaded, learner: Learner): string[] {
  return [FIVES, FIFTEENS].flatMap((shape) => {
    const base = ranksOf(data, engine, shape);
    return [
      `### Next watches, windows of ${shape.size}`,
      ...candidatesOf(learner).flatMap((one) => watchLines(one.name, base, ranksOf(data, one, shape))),
    ];
  });
}

const answerSection = ({ data }: Loaded, learner: Learner) =>
  data.inputs.viewers.flatMap((viewer, i) => orderLines(data, viewer, i, candidatesOf(learner), date));

function rowSection({ data }: Loaded, learner: Learner): string[] {
  const variants = [engine, ...candidatesOf(learner)];
  const made = new Map();
  return [
    rowTable(data, 'The rows', variants, 'all', date, { made }),
    ...TYPES.map((type) => rowTable(data, `The ${type} rows alone`, variants, 'all', date, { made, type })),
  ];
}

/** The titles of each finished row's first 20 that the second set of rows holds and the first does not. */
const changedLines = (data: FullData, before: ReturnType<typeof rowTops>, after: ReturnType<typeof rowTops>) =>
  after.map(({ rowId, finished }, at) => {
    const held = new Set(before[at]!.finished.slice(0, TOP).map(({ titleId }) => titleId));
    const top = finished.slice(0, TOP);
    return `    ${rowName(rowId, data.inputs.viewers).padEnd(16)} titles changed ${top.filter(({ titleId }) => !held.has(titleId)).length} of ${top.length}`;
  });

function compareSection({ data }: Loaded, learner: Learner): string[] {
  const base = rowTops(data, engine, date);
  return [engine, ...candidatesOf(learner)].flatMap((variant) => {
    const tops = variant === engine ? base : rowTops(data, variant, date);
    const shared = tops.filter(({ totals }) => (totals[0]?.length ?? 0) > 1).flatMap(({ totals }) => totals);
    const counts = lowestCounts(shared);
    // A title that both score the same has no lower viewer and is left out of the share
    const decided = counts.reduce((sum, count) => sum + count, 0);
    return [
      `${variant.name}: of the first ${shared.length} titles of For Us the lower score is ${counts
        .map((count, i) => `${label(i)}'s ${count} (${((100 * count) / decided).toFixed(1)}%)`)
        .join(', ')} times`,
      ...changedLines(data, base, tops),
    ];
  });
}

/** The data without each viewer's latest open answers, as it stood before they were given. */
function withoutLatest(data: FullData): FullData {
  const dropped = new Set(
    data.inputs.viewers.flatMap(({ id }) =>
      data.inputs.titles
        .flatMap((title) => {
          const own = answer(title, id);
          return own ? [{ key: `${title.titleId},${id}`, at: own.updatedAt.getTime() }] : [];
        })
        .sort((a, b) => b.at - a.at || a.key.localeCompare(b.key))
        .slice(0, LATEST)
        .map(({ key }) => key),
    ),
  );
  return { ...data, inputs: sealAnswers(data.inputs, (titleId, viewerId) => dropped.has(`${titleId},${viewerId}`)) };
}

function movedSection({ data }: Loaded, learner: Learner): string[] {
  const before = withoutLatest(data);
  return [engine, ...candidatesOf(learner)].flatMap((variant) => [
    `${variant.name}: with the ${LATEST} latest open answers of each viewer against without them`,
    ...changedLines(data, rowTops(before, variant, date), rowTops(data, variant, date)),
  ]);
}

// The held out titles leave whole, so no profile reads a sealed answer here either
function sealedSection({ all, isSealed }: Loaded, learner: Learner): string[] {
  const candidate = chosen(learner);
  return all.inputs.viewers.flatMap((viewer, i) =>
    orderLines(all, viewer, i, [candidate], date, [(titleId: string) => isSealed(titleId, viewer.id)]),
  );
}

function weightSection({ data }: Loaded, learner: Learner): string[] {
  const candidate = chosen(learner);
  const scaled = SCALED.flatMap((name) =>
    [0.5, 1.5].map((factor) => ({
      ...candidate,
      name: `${name} at ${factor} times`,
      settings: { ...candidate.settings, [name]: params[name] * factor },
    })),
  );
  const base = ranksOf(data, candidate);
  return [
    `Against ${candidate.name}`,
    ...scaled.flatMap((one) => watchLines(one.name, base, ranksOf(data, one))),
    ...data.inputs.viewers.flatMap((viewer, i) =>
      orderText(data, i, scaled, orderRanks(data, viewer, [candidate, ...scaled], 'all', date)),
    ),
  ];
}

function partSection({ data }: Loaded, { learnedOf }: Learner): string[] {
  const variants = variantsWith(learnedOf);
  let sum = 0;
  const lines = data.inputs.viewers.flatMap((viewer, i) => {
    const order = orderRanks(data, viewer, [engine, ...variants], 'all', date);
    const { liked, disliked, has } = modelRows(data, viewer);
    // The second variant after the engine
    const share = orderFigures(data, order, 2)[0]!.other?.value;
    if (has && share !== undefined) sum += share;
    return [
      `${label(i)}: ${liked} rows liked and ${disliked} not, ${has ? 'a model' : 'no model'}`,
      ...orderText(data, i, variants, order),
    ];
  });
  return [
    ...lines,
    `learned alone, liked/disliked summed over the viewers with a model: ${sum.toFixed(4)}`,
  ];
}

/** The median of a few runs, in milliseconds, and the last result. */
function timed<T>(run: () => T): [number, T] {
  const times: number[] = [];
  let result!: T;
  for (let i = 0; i < TIMINGS; i++) {
    const start = performance.now();
    result = run();
    times.push(performance.now() - start);
  }
  return [times.sort((a, b) => a - b)[Math.floor(TIMINGS / 2)]!, result];
}

function timeSection({ data }: Loaded, { learnedOf, isLinear }: Learner): string[] {
  return [
    ...(isLinear ? [`median of ${TIMINGS} runs`] : []),
    ...data.inputs.viewers.flatMap((viewer, i) => {
      const { rows, liked, disliked, has } = modelRows(data, viewer);
      if (!has) return [`${label(i)}: ${liked} rows liked and ${disliked} not, no model`];
      // As `rebuild` asks for it: the titles the viewer has rated are candidates too, so there are two fits
      const profile = buildProfile(viewer, data.inputs, date);
      const all = [...data.vectors.keys()].filter((titleId) => data.ratings.has(titleId));
      // The times of a service are those of its calls, printed where they are fetched
      if (!isLinear) {
        learnedOf(profile, data.vectors, all);
        return [`${label(i)}: ${liked} rows liked and ${disliked} not, ${all.length} titles`];
      }
      const { pool } = rankerInput(data, viewer, data.inputs, date);
      const candidates = [...pool].filter((titleId) => data.vectors.has(titleId));
      const [fitTime, fit] = timed(() => fitLinear(rows));
      const [scoreTime] = timed(() => rescaleTaste(linearValues(fit, candidates, data.vectors)));
      const [partTime] = timed(() => learnedOf(profile, data.vectors, all));
      return [
        `${label(i)}: ${liked} rows liked and ${disliked} not`,
        `    one fit ${fitTime.toFixed(0)} ms, ${fit.steps} steps, gradient ${fit.gradient.toExponential(2)}`,
        `    scoring ${candidates.length} titles of the pool ${scoreTime.toFixed(0)} ms`,
        `    the whole part over ${all.length} titles, rows among them ${partTime.toFixed(0)} ms`,
      ];
    }),
  ];
}

/** What changes the service's answers and is not in a request: its code and packages, and the vectors it reads. */
function serviceVersion(vectors: FullData['vectors']) {
  const hash = createHash('sha256');
  for (const file of ['uv.lock', 'learner/app.py', 'learner/models.py', 'learner/vectors.py']) {
    hash.update(readFileSync(new URL(`../learner/${file}`, import.meta.url)));
  }
  for (const titleId of [...vectors.keys()].sort()) hash.update(titleId).update(Float32Array.from(vectors.get(titleId)!));
  return hash.digest('hex');
}

/** Makes the learner's cache, from the options that name a model of the service. */
function serviceLearner() {
  if (!args.learner) {
    if (args.cache || args.dimensions) throw new Error('--cache and --dimensions go with --learner');
    return undefined;
  }
  const model = learnerModels.find((name) => name === args.learner);
  if (!model) throw new Error(`--learner is one of ${learnerModels.join(', ')}`);
  const dimensions = Number(args.dimensions);
  if (!args.dimensions || !Number.isInteger(dimensions) || dimensions < 0) {
    throw new Error('--learner needs --dimensions, 0 or above');
  }
  // In a worktree too, the main checkout's: the cache outlives the branch
  const gitDir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
  const privateDir = join(dirname(gitDir.trim()), '.private');
  const inside = args.cache && isAbsolute(args.cache) ? relative(privateDir, resolve(args.cache)) : '..';
  if (!args.cache || inside.startsWith('..')) {
    throw new Error(`--learner needs --cache, an absolute path under ${privateDir}`);
  }
  const dir = args.cache;
  return (vectors: FullData['vectors']) =>
    learnerCache(dir, { model, dimensions, embeddingModel: currentModel.id }, serviceVersion(vectors));
}

async function main() {
  if (!args['sealed-ids']) throw new Error('--sealed-ids needs the list of the sealed answers');
  if (Number.isNaN(date.getTime())) throw new Error('--date needs a date');
  const settings = parseSettings(args.set ?? []);
  const sections: Record<string, (loaded: Loaded, learner: Learner) => string[]> = {
    part: partSection,
    time: timeSection,
    watches: watchSection,
    answers: answerSection,
    rows: rowSection,
    compare: compareSection,
    moved: movedSection,
    sealed: sealedSection,
    weights: weightSection,
  };
  const section = sections[args.section ?? ''];
  if (!section) throw new Error(`--section is one of ${Object.keys(sections).join(', ')}`);
  const cacheFor = serviceLearner();
  const loaded = await loadSealedData(args['sealed-ids']);
  const { data, count } = loaded;
  const cache = cacheFor?.(data.vectors);
  const run = (learner: Learner) => withSettings(settings, () => section(loaded, learner));
  let lines: string[];
  if (cache) {
    // What this pass prints is thrown away: it asks, and every answer is 0
    run({ learnedOf: learnedWith(cache.record), isLinear: false });
    const { cached, fetched } = await cache.fetch(loadEnv().LEARNER_URL);
    lines = [
      `${args.learner}, dimensions ${args.dimensions}: ${cached} requests read from the cache, ${fetched.length} fetched`,
      ...fetched.map(
        ({ rows, candidates, seconds }) => `    ${rows} rows, ${candidates} candidates: ${seconds.toFixed(1)} s`,
      ),
      ...run({ learnedOf: learnedWith(cache.read), isLinear: false }),
    ];
  } else {
    lines = [`learned_l2 ${withSettings(settings, () => params.learned_l2)}`, ...run({ learnedOf: viewerLearned, isLinear: true })];
  }
  console.log([`95% intervals from 2000 resamples; base, other, difference; ${count} answers sealed`, ...lines].join('\n'));
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(closeDb);
