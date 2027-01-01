// The search of the learner's settings and the two readings of its best (SPEC §9.2, T129). Reads DATABASE_URL, writes
// only the configured viewers and the files of --dir, and prints no title.
//   --sealed-ids <csv>    imdb_id,viewer of the answers the search may not read. Required
//   --part inner          the search, once: it will not start if the trials file exists
//   --part outer          points 1 to 5 for the best trial, once
//   --part fresh          point 6 for a trial that passed them, once it has the answers for it
//   --trial <n>           the trial's number in the trials file, for outer and fresh
//   --workers <n>         processes that run trials side by side. The results do not depend on it
//   --date <day>          the day taken as today
//   --dir <path>          in place of the main checkout's .private/learned-search, for a dry run
//   --budget <n>          fewer trials, for a dry run: only with another --dir
import { type ChildProcess, execFileSync, fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { type FullData, type Variant } from '../src/backtest/full.js';
import { loadSealedData } from '../src/backtest/load.js';
import {
  appendTrial,
  BUDGET,
  bestOf,
  drawSettings,
  FIRST_SHARE,
  freshPoint,
  innerEvaluator,
  type Outcome,
  outerPoints,
  readTrials,
  SEARCH_SEED,
  type SearchSettings,
  settingsOf,
  splitAnswers,
  startTrials,
  type Trial,
} from '../src/backtest/search.js';
import { closeDb, FIRST_HOUSEHOLD, householdDb } from '../src/db/index.js';
import { seeded } from '../src/engine/clusters.js';

// What these measure is the first household's
const db = householdDb(FIRST_HOUSEHOLD);

const INNER_DATE = '2026-12-26T21:30:00Z';
const LIMIT_HOURS = 3;
const ESTIMATE_AFTER = 10;
const PASSED = 'passed points 1 to 5';
const PARTS = ['inner', 'outer', 'fresh'] as const;

type Task = { data: FullData; date: Date } | { trial: number; settings: SearchSettings };
type Reply = 'ready' | { trial: number; outcome: Outcome };

/** A process that is given the inner part once and then one trial at a time. */
function work() {
  let evaluator: ReturnType<typeof innerEvaluator>;
  process.on('message', (task: Task) => {
    if ('data' in task) {
      evaluator = innerEvaluator(task.data, task.date);
      process.send!('ready' satisfies Reply);
    } else {
      process.send!({ trial: task.trial, outcome: evaluator.trial(task.settings) } satisfies Reply);
    }
  });
}

const reply = (worker: ChildProcess) =>
  new Promise<Reply>((done, fail) => {
    const gone = (code: number | null) => fail(new Error(`A worker ended with ${code}`));
    worker.once('exit', gone);
    worker.once('message', (message: Reply) => {
      worker.off('exit', gone);
      done(message);
    });
  });

async function search(data: FullData, date: Date, path: string, budget: number, count: number) {
  startTrials(path);
  // The workers get the data already sealed, and read no database
  const workers = Array.from({ length: count }, () =>
    fork(fileURLToPath(import.meta.url), ['--worker'], { serialization: 'advanced' }),
  );
  try {
    for (const worker of workers) {
      const ready = reply(worker);
      worker.send({ data, date } satisfies Task);
      await ready;
    }
    const evaluator = innerEvaluator(data, date);
    const base = evaluator.engine();
    console.log(
      `engine on the inner part: ${base.hits} of ${evaluator.hidden} next watches in the first 100, figure ${base.figure.toFixed(4)}`,
    );
    const random = seeded(SEARCH_SEED);
    const trials: Trial[] = [];
    const started = Date.now();
    let done = 0;
    let written = 0;
    const run = async (drawn: SearchSettings[]) => {
      const queue = drawn.map((settings) => ({ trial: trials.push({ ...settings, trial: 0, refused: false }), settings }));
      for (const { trial } of queue) trials[trial - 1]!.trial = trial;
      const finished = new Set<number>();
      await Promise.all(
        workers.map(async (worker) => {
          for (let next = queue.shift(); next; next = queue.shift()) {
            const answered = reply(worker);
            worker.send(next satisfies Task);
            const { trial, outcome } = (await answered) as Exclude<Reply, 'ready'>;
            Object.assign(trials[trial - 1]!, { refused: outcome.refused, figure: outcome.figure });
            finished.add(trial);
            // In the order of the draw, whichever worker ends first
            while (finished.has(written + 1)) appendTrial(path, trials[written++]!);
            done++;
            const hours = (Date.now() - started) / 3_600_000;
            if (done === ESTIMATE_AFTER) {
              const estimate = (hours / done) * budget;
              console.log(`first ${done} trials took ${(hours * 60).toFixed(1)} min: ${budget} would take ${(estimate * 60).toFixed(0)} min`);
              if (estimate > LIMIT_HOURS) throw new Error(`The search would take more than ${LIMIT_HOURS} hours`);
            }
            if (hours > LIMIT_HOURS) throw new Error(`The search has taken ${LIMIT_HOURS} hours`);
            if (done % ESTIMATE_AFTER === 0 || done === budget) {
              const refused = trials.filter((one) => one.refused).length;
              console.log(`${done} of ${budget} trials, ${refused} refused, ${(hours * 60).toFixed(1)} min`);
            }
          }
        }),
      );
    };
    const first = Math.round(budget * FIRST_SHARE);
    await run(drawSettings(random, first));
    const best = bestOf(trials);
    console.log(best ? `the rest are drawn around trial ${best.trial}` : 'every trial was refused: the rest are drawn from the whole ranges');
    await run(drawSettings(random, budget - first, best));
    const last = bestOf(trials);
    console.log(
      last
        ? `best: trial ${last.trial}, ${JSON.stringify(settingsOf(last))}, inner figure ${last.figure!.toFixed(4)} (not a result)`
        : 'every trial was refused: none goes on',
    );
  } finally {
    for (const worker of workers) worker.kill();
  }
}

async function main() {
  const { values: args } = parseArgs({
    options: {
      'sealed-ids': { type: 'string' },
      part: { type: 'string' },
      trial: { type: 'string' },
      workers: { type: 'string', default: '8' },
      date: { type: 'string' },
      dir: { type: 'string' },
      budget: { type: 'string' },
    },
  });
  if (!args['sealed-ids']) throw new Error('--sealed-ids needs the list of the sealed answers');
  const part = PARTS.find((one) => one === args.part);
  if (!part) throw new Error(`--part is one of ${PARTS.join(', ')}`);
  // In a worktree too, the main checkout's: the trials outlive the branch
  const gitDir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
  const realDir = join(dirname(gitDir.trim()), '.private', 'learned-search');
  const dir = resolve(args.dir ?? realDir);
  const budget = Number(args.budget ?? BUDGET);
  if (args.budget && (dir === realDir || part !== 'inner')) throw new Error('--budget is for a dry run, with another --dir');
  if (!Number.isInteger(budget) || budget < 2) throw new Error('--budget needs a whole number above 1');
  const workers = Number(args.workers);
  if (!Number.isInteger(workers) || workers < 1) throw new Error('--workers needs a whole number above 0');
  const date = new Date(args.date ?? (part === 'fresh' ? new Date() : INNER_DATE));
  if (Number.isNaN(date.getTime())) throw new Error('--date needs a date');
  const path = join(dir, 'trials.csv');

  if (part === 'inner') {
    if (args.trial) throw new Error('--trial is for outer and fresh');
    if (existsSync(path)) throw new Error(`${path} exists: a search is run once`);
    mkdirSync(dir, { recursive: true });
    const { all, isSealed } = await loadSealedData(db, args['sealed-ids']);
    await closeDb();
    await search(splitAnswers(all, isSealed).inner, date, path, budget, workers);
    return;
  }

  if (!existsSync(path)) throw new Error(`${path} does not exist: the search comes first`);
  const trial = readTrials(path).find((one) => one.trial === Number(args.trial));
  if (!trial) throw new Error('--trial needs the number of a trial in the trials file');
  const best = bestOf(readTrials(path));
  if (trial.trial !== best?.trial) throw new Error('Only the best trial goes on');
  const marker = (of: string) => join(dir, `${of}-${trial.trial}.txt`);
  if (existsSync(marker(part))) throw new Error(`The ${part} part has been read for trial ${trial.trial}: ${marker(part)}`);
  if (part === 'fresh' && !(existsSync(marker('outer')) && readFileSync(marker('outer'), 'utf8').includes(PASSED))) {
    throw new Error('The fresh part is for a trial that passed on the outer part');
  }
  const { all, isSealed } = await loadSealedData(db, args['sealed-ids']);
  const { open, isOuter, isFresh } = splitAnswers(all, isSealed);
  const candidate: Variant = { name: `trial ${trial.trial}`, settings: settingsOf(trial) };
  const head = `${part} part, trial ${trial.trial}, ${JSON.stringify(candidate.settings)}, read ${new Date().toISOString()}`;
  if (part === 'outer') {
    // Marked before the reading: a second start is refused even if this one fails
    writeFileSync(marker(part), `${head}\n`, { flag: 'wx' });
    const { lines, passed } = outerPoints(open, isOuter, candidate, date);
    const report = [head, ...lines, passed ? PASSED : 'did not pass'].join('\n');
    writeFileSync(marker(part), `${report}\n`);
    console.log(report);
    return;
  }
  const { lines, passed } = freshPoint(all, isFresh, candidate, date);
  const report = [head, ...lines].join('\n');
  // Too few answers are not a reading
  if (passed !== undefined) writeFileSync(marker(part), `${report}\n`, { flag: 'wx' });
  console.log(report);
}

if (process.argv.includes('--worker')) {
  work();
} else {
  main()
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(closeDb);
}
