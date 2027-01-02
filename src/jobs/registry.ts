import { loadSettings, stremioSwitches } from '../db/settings.js';
import { loadEnv, pushKeys } from '../env.js';
import { householdOf, withJobRun } from '../db/job-run.js';
import { errorMessage } from '../error-message.js';
import { COMPARISON_ENDED, LEARNER_FOR_ALL, SYNC_AGAIN, SYNC_FINISHED } from '../db/job-requests.js';
import { pruneLookups } from '../db/prune.js';
import { migrateDb } from '../db/migrate.js';
import { adminPassword } from './admin-password.js';
import { backfill, parseBackfillArgs } from './backfill.js';
import { backup } from './backup.js';
import {
  apiUnderWay,
  askHost as askCategories,
  awaitsBatch,
  categories,
  categoriesKey,
  categoriesState,
  categoriesStatus,
  exportCategories,
  importCategories,
  judgeSoon,
  NEXT_JOB,
  parseCategoryArgs,
  readTitleList,
  takeFromHost as takeCategories,
} from './categories.js';
import { assertCuratorApi, bookStep, briefStep, curator, ingestStep, traceStep } from './curator.js';
import { curatorBrief, parseBriefArgs } from './curator-brief.js';
import { correctionFor, curatorCheck } from './curator-check.js';
import { curatorCompare, parseCompareArgs } from './curator-compare.js';
import { curatorIngestFromStdin, curatorTraceFromStdin, readInput } from './curator-ingest.js';
import { curatorScores } from './curator-score.js';
import { dossierDraft } from './dossier-draft.js';
import { askHost as askRefresh, dossierRefresh, parseRefreshArgs, takeFromHost as takeRefresh } from './dossier-refresh.js';
import { refreshState } from './dossier-state.js';
import { embed } from './embed.js';
import { enrich, parseEnrichArgs } from './enrich.js';
import { expand, parseSources } from './expand.js';
import { askAbout, askedLearners, turnOf } from './experiments.js';
import { imdbGenres } from './imdb-genres.js';
import { add, bring, embedAdded, lookup, parseId, parseTitleIds } from './lookup.js';
import { assertBriefWanted, assertPicksWanted, giveToHost } from './host-work.js';
import { exportLabels, importLabels } from './labels.js';
import { checkLearner } from './learner-machine.js';
import { learnerForAll } from './learner-for-all.js';
import { learnerTest, parseLearnerTestArgs } from './learner-test.js';
import { shareComparison } from './strategy-results.js';
import { exportOpinions, importOpinions } from './opinions.js';
import { outside } from './outside.js';
import { markWatched, parseMarkArgs } from './mark-watched.js';
import { push } from './push.js';
import { ratings } from './ratings.js';
import { rebuild } from './rebuild.js';
import { printAsks } from '../sources/host-call.js';
import { sync } from './sync.js';
import { syncFinished } from './sync-finished.js';
import { exportVerdicts, importVerdicts } from './verdicts.js';
import { compareVersions, parseVersionArgs, reportVersions } from './versions.js';
import { parseWikiArgs, wikiGenres } from './wiki-genres.js';
import { FIRST_HOUSEHOLD, type HouseholdDb, householdDb } from '../db/index.js';
import { listHouseholds } from '../db/households.js';
import { chainsSince } from '../db/stremio-connection.js';
import { household } from './household.js';
import { systemAdmin } from './system-admin.js';

/**
 * Runs nothing while the categories are off, without a key or left to the server's script, but for taking in a batch that
 * was paid for and, with that script, going on with the run over the catalogue it was part of.
 */
async function mayJudge(db: HouseholdDb): Promise<boolean> {
  const config = await loadSettings(db);
  const state = categoriesState(config);
  if (state === 'on' || (state === 'off' && (await awaitsBatch())) || (state === 'host' && (await apiUnderWay()))) return true;
  const why = { off: 'switched off', 'no key': `${categoriesKey(config)} is not set`, host: 'left to Claude Code on the server' }[state];
  console.log(`categories: ${why}, nothing is sent`);
  return false;
}

// Three dossiers at their longest, sent and answered, with room to spare
const MAX_HOST_CHARS = 5_000_000;

/** Notifies the devices: in the morning of all that is new, after a viewing of the titles found. */
async function notifyDevices(db: HouseholdDb, found?: string[]) {
  const keys = pushKeys(loadEnv());
  if (keys) await push(db, (await loadSettings(db)).timezone, keys, found);
}

const MARK_JOB = 'mark-watched';

const registered: Record<string, (db: HouseholdDb) => ReturnType<Parameters<typeof withJobRun>[2]>> = {
  backup: () => backup(),
  embed: () => embed(),
  'imdb-genres': () => imdbGenres(),
  outside: (db) => outside(db),
  'prune-lookups': () => pruneLookups(),
  ratings: () => ratings(),
  sync: (db) => sync(db),
};

/** The categories are the instance's, and go by the first household's settings and clock for whoever asks (SPEC §10.4). */
const forInstance = () => householdDb(FIRST_HOUSEHOLD);

/** The curator's picks are judged before the rows are made, so that a `never` reaches them. Without it the rules do. */
async function rebuildWithPicks(db: HouseholdDb) {
  await jobs[NEXT_JOB]!([], forInstance()).catch((error: unknown) => console.error(`categories: ${errorMessage(error)}`));
  await jobs.rebuild!([], db);
}

/** Every job, run for the household whose connection it is given. Those of the instance read its clock and settings. */
export const jobs: Record<string, (args: string[], db: HouseholdDb) => Promise<void>> = {
  // Not recorded: `job_runs` does not exist before the first migration
  migrate: () => migrateDb(),
  // Run by hand, not scheduled
  'admin-password': (_args, db) => adminPassword(db),
  household: (args) => household(args),
  'system-admin': (args) => systemAdmin(args),
  'labels:export': (_args, db) => exportLabels(db),
  'labels:import': (args, db) => importLabels(db, args),
  'opinions:export': (_args, db) => exportOpinions(db),
  'opinions:import': (args, db) => importOpinions(db, args),
  'verdicts:export': (_args, db) => exportVerdicts(db),
  'verdicts:import': (args, db) => importVerdicts(db, args),
  // Run by hand, never scheduled: the rows of a version of the engine are asked about, not served (SPEC §9.7)
  versions: async (args, db) => {
    const version = parseVersionArgs(args);
    await withJobRun(db, 'versions', () => compareVersions(db, version));
  },
  'versions:report': async (_args, db) => console.log(await reportVersions(db)),
  // Weekly and when a learner is switched on. With none on it reads nothing more and records nothing
  experiments: async (_args, db) => {
    const learners = await askedLearners(db);
    if (!learners.length) return;
    const learner = turnOf(learners, new Date());
    const asked = withJobRun(db, 'experiments', () => askAbout(db, learner));
    // A service that is down is recorded as a failure, and is no reason to fail what comes after
    await (learner === 'tabpfn'
      ? asked.catch((error: unknown) => console.error(`experiments: ${errorMessage(error)}`))
      : asked);
  },
  // Asked for by the scheduler when the learner service first answers or changes, and by _Check again_ (SPEC §10.1)
  'learner-check': async (_args, db) => {
    await withJobRun(db, 'learner-check', () => checkLearner());
  },
  // Asked for on Settings, or by hand. The scheduler passes what it was asked for as one argument (SPEC §9.2)
  'learner-test': async (args, db) => {
    const order = parseLearnerTestArgs(args.flatMap((arg) => arg.split(' ')));
    await withJobRun(db, 'learner-test', () => learnerTest(db, order));
  },
  // Asked for on the system admin's pages (SPEC §9.8). Each test that it asks for records itself
  [LEARNER_FOR_ALL]: (args) => learnerForAll(args),
  // Asked for as a comparison of versions ends, where the results are shared
  [COMPARISON_ENDED]: async ([version = ''], db) => void (await shareComparison(db, version)),
  // Not scheduled: run by hand, or asked for on the Dossier page with a viewer's slug or `us`
  'dossier-draft': async ([subject], db) => {
    await withJobRun(db, 'dossier-draft', () => dossierDraft(db, new Date(), subject));
  },
  'curator-brief': async (args, db) => {
    const date = parseBriefArgs(args);
    // Refused before `job_runs`, as is the ingest: neither may read as this week's
    if (!date) await assertBriefWanted(db);
    await withJobRun(db, 'curator-brief', () => curatorBrief(db, date));
  },
  // Refused before `job_runs`: a run that never started must not count as the week's
  curator: async (_args, db) => {
    await assertCuratorApi(db);
    await withJobRun(db, 'curator', () =>
      curator(db, {
        brief: () => briefStep(db),
        book: (brief) => bookStep(db, brief),
        check: (call) => correctionFor(db, call),
        ingest: (calls) => ingestStep(db, calls),
        trace: (calls, why) => traceStep(db, calls, why),
        rebuild: () => rebuildWithPicks(db),
      }),
    );
  },
  // What the server's script asks for, nothing printed when there is nothing to do, and what it brings back (SPEC §10.8)
  'curator:ask': async (_args, db) => {
    const brief = await giveToHost(db, 'curator', async (round) => (round ? briefStep(db) : undefined));
    if (brief) process.stdout.write(`${brief}\n`);
  },
  'dossier-refresh:ask': async (_args, db) => void process.stdout.write(printAsks((await giveToHost(db, 'dossier_refresh', (round) => askRefresh(db, round))) ?? [])),
  'dossier-refresh:take': async (_args, db) => {
    const work = await readInput(process.stdin, MAX_HOST_CHARS);
    await withJobRun(db, 'dossier-refresh', () => takeRefresh(db, work));
  },
  'categories:ask': async (_args, db) =>
    void process.stdout.write(printAsks((await giveToHost(db, 'categories', async (round) => (round ? askCategories(db) : undefined))) ?? [])),
  'categories:take': async (_args, db) => {
    const work = await readInput(process.stdin, MAX_HOST_CHARS);
    await withJobRun(db, 'categories', () => takeCategories(db, work));
  },
  'curator-ingest': async (_args, db) => {
    await assertPicksWanted(db);
    await withJobRun(db, 'curator-ingest', () => curatorIngestFromStdin(db));
  },
  // The host's script asks for these between the agent and the ingest. They are not recorded in `job_runs`
  'curator-check': async (_args, db) => curatorCheck(db, await readInput(process.stdin)),
  'curator-trace': (_args, db) => curatorTraceFromStdin(db),
  // Run by hand. Both read, and write no row (SPEC §9.6)
  'curator-score': (args, db) => curatorScores(db, args),
  'curator-compare': (args, db) => curatorCompare(db, parseCompareArgs(args)),
  // `--all` starts the run over the catalogue, which goes on by itself (SPEC §8.3)
  categories: async (args, db) => {
    const order = parseCategoryArgs(args);
    if (order.command === 'status') return categoriesStatus(db);
    if (order.command === 'export') return exportCategories();
    if (order.command === 'import') return importCategories(db, order.file);
    if (!(await mayJudge(db))) return;
    const work =
      order.command === 'titles' ? { command: order.command, titleIds: await readTitleList(order.file) } : { command: order.command };
    await withJobRun(db, ['categories', ...args.slice(0, 1)].join(' '), () => categories(db, work));
  },
  // Every few minutes while a batch is on its way, so it is not recorded: its runs are in `category_runs`
  [NEXT_JOB]: async (_args, db) => {
    if (await mayJudge(db)) await categories(db, { command: 'next' });
  },
  // Switched off or without a key, nothing runs and nothing is recorded (SPEC §7.4)
  'dossier-refresh': async (args, db) => {
    const subject = parseRefreshArgs(args);
    const config = await loadSettings(db);
    const state = config.dossierRefresh.enabled && config.dossierRefresh.runtime === 'host' ? 'host' : refreshState(config);
    if (state !== 'on') {
      const why = { off: 'switched off', 'no key': 'ANTHROPIC_API_KEY is not set', host: 'left to Claude Code on the server' }[state];
      console.log(`dossier-refresh: ${why}, nothing is sent`);
      return;
    }
    await withJobRun(db, 'dossier-refresh', () => dossierRefresh(db, subject));
  },
  // Every answer asks for `mark-watched` by itself, and the daily rebuild is the next try (SPEC §10.4)
  rebuild: async (_args, db) => {
    // Rows of a household with no jobs would only grow old, and be told of as if something had stopped
    if (!(await chainsSince(db))) return console.log('rebuild: Stremio is not connected, no rows are made');
    await withJobRun(db, 'rebuild', () => rebuild(db));
    await jobs[MARK_JOB]!([], db).catch((error: unknown) => console.error(`${MARK_JOB}: ${errorMessage(error)}`));
  },
  // `--dry-run` prints what would be written, `--earlier` takes the answers from before the switch was turned on
  [MARK_JOB]: async (args, db) => {
    const options = parseMarkArgs(args);
    // An invited household's wait for its account: without one there is nobody to tell
    if (!(await chainsSince(db))) {
      if (args.length && !options.later) console.log('mark-watched: Stremio is not connected, nothing is written');
      return;
    }
    await markWatched(db, async () => stremioSwitches(db, await loadSettings(db)), options);
  },
  // What a page waits for. Each keeps its own outcome, so none is recorded in `job_runs`
  lookup: (args, db) => lookup(db, parseId(args)),
  add: (args, db) => add(db, parseId(args)),
  bring: (args, db) => bring(db, parseId(args)),
  // Vectors for titles a page has added, in turn with the chains. Its own name, so that no chain counts it as its `embed`
  'embed-added': async (args, db) => {
    const ids = parseTitleIds(args);
    await withJobRun(db, 'embed added', () => embedAdded(ids));
  },
  // Asked for by a player's event. Each is recorded as the `sync` it runs
  [SYNC_FINISHED]: (_args, db) => syncFinished(db, SYNC_FINISHED, () => jobs.sync!([], db), (found) => notifyDevices(db, found)),
  [SYNC_AGAIN]: (_args, db) => syncFinished(db, SYNC_AGAIN, () => jobs.sync!([], db), (found) => notifyDevices(db, found)),
  // Records itself, and only when there is a device to notify
  push: (_args, db) => notifyDevices(db),
  enrich: async (args, db) => {
    const recheck = parseEnrichArgs(args);
    await withJobRun(db, 'enrich', () => enrich(db, undefined, undefined, recheck));
  },
  // `--all` asks about every title left in one run, by hand
  backfill: async (args, db) => {
    const all = parseBackfillArgs(args);
    await withJobRun(db, 'backfill', () => backfill(db, undefined, all ? Infinity : undefined));
  },
  // `--all` reads every title that waits in one run, by hand
  'wiki-genres': async (args, db) => {
    const all = parseWikiArgs(args);
    await withJobRun(db, 'wiki-genres', () => wikiGenres(all));
  },
  // Recorded with its sources, so that the daily and the weekly run are told apart (SPEC §10.4)
  expand: async (args, db) => {
    // A page asks with one argument that holds them all
    const sources = parseSources(args.flatMap((arg) => arg.split(' ')));
    const name = ['expand', ...sources].join(' ');
    // The weekly one is the instance's, and brings in the people of every household
    const readers = householdOf(db, name) === null ? (await listHouseholds()).map(({ id }) => householdDb(id)) : [db];
    await withJobRun(db, name, () => expand(db, sources, undefined, undefined, undefined, readers));
    await judgeSoon(db);
  },
  ...Object.fromEntries(Object.entries(registered).map(([name, job]) => [name, (_args: string[], db: HouseholdDb) => withJobRun(db, name, () => job(db))])),
};
