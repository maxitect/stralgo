import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { spent, unfinishedRuns } from '../db/categories.js';
import { latestAttempt } from '../db/dossier-refresh.js';
import { dossierSubjects } from '../db/dossiers.js';
import { askedRequests } from '../db/job-requests.js';
import { householdMoney } from '../db/costs.js';
import { runsInstance } from '../db/accounts.js';
import { isOfInstance, jobHistory } from '../db/job-run.js';
import type { SharedRun } from '../db/system.js';
import { dayTaken, stremioSwitches } from '../db/settings.js';
import { activeViewers } from '../db/labels.js';
import { categoriesKey, categoriesState } from '../jobs/categories.js';
import { refreshState } from '../jobs/dossier-state.js';
import { params } from '../engine/params.js';
import { nextRun, nextStart, scheduleWith } from '../schedule.js';
import { chainsSince, readConnection, stremioKey, UNREADABLE_KEY } from '../db/stremio-connection.js';
import { KEY_REFUSED, NO_ANSWER } from '../sources/stremio.js';
import type { statusJobSchema, stremioProblemSchema } from './schema/status.js';
import { mostRefreshUsd } from '../sources/anthropic.js';
import type { HouseholdDb } from '../db/index.js';

type Config = z.infer<typeof configSchema>;
type Job = z.infer<typeof statusJobSchema>;
type Run = Awaited<ReturnType<typeof jobHistory>>['runs'][number];

type Known = {
  id: string;
  name: string;
  about: string;
  /** What the scheduler is asked to run, when a page can ask. */
  request?: readonly [name: string, argument?: string];
  paid?: true;
};

// In the order they run. The id is the name the runs are recorded under
const KNOWN: Known[] = [
  { id: 'sync', name: 'Read the watch history', about: 'Copies what was watched from the Stremio library.', request: ['sync'] },
  { id: 'enrich', name: 'Look up titles', about: 'Fetches the details of new titles from TMDB, and reads a part of the others again.', request: ['enrich'] },
  {
    id: 'expand tmdb_related',
    name: 'Find related titles',
    about: 'Adds titles like those the household watched.',
    request: ['expand', 'tmdb_related'],
  },
  {
    id: 'outside',
    name: 'Bring in other services',
    about: 'Matches the titles of the files and accounts under Other services, and marks and rates them.',
    request: ['outside'],
  },
  { id: 'embed', name: 'Prepare titles for matching', about: 'Lets new titles be compared with your taste.', request: ['embed'], paid: true },
  { id: 'embed added', name: 'Prepare added titles', about: 'The same for titles added on a page.', request: ['embed'], paid: true },
  { id: 'ratings', name: 'Fetch ratings', about: 'Downloads the IMDb ratings.', request: ['ratings'] },
  { id: 'imdb-genres', name: 'Fetch genres', about: 'Downloads the IMDb genres.', request: ['imdb-genres'] },
  { id: 'wiki-genres', name: 'Fetch narrower genres', about: 'Asks Wikidata and Wikipedia about the titles, some every day.', request: ['wiki-genres'] },
  {
    id: 'categories',
    name: 'Sort titles into categories',
    about: 'A model says which concepts and universes a title is about.',
    request: ['categories'],
    paid: true,
  },
  { id: 'rebuild', name: 'Make the rows', about: 'Ranks the titles for the rows on the TV.', request: ['rebuild'] },
  {
    id: 'mark-watched',
    name: 'Tell Stremio what you watched and liked',
    about: 'Marks as watched the films answered as seen, and sends likes and loves, as far as each is switched on.',
    request: ['mark-watched'],
  },
  {
    id: 'expand tmdb_discover tmdb_trending people',
    name: 'Look for new releases',
    about: 'Adds new and popular titles, and those of the people you love.',
    request: ['expand', 'tmdb_discover tmdb_trending people'],
  },
  {
    id: 'curator',
    name: 'Pick this week’s titles',
    about: 'A Claude agent reads the dossiers and searches the web.',
    request: ['curator'],
    paid: true,
  },
  // With the curator run by an agent on the host
  { id: 'curator-brief', name: 'Write the curator’s brief', about: 'Run by the agent on the server.' },
  { id: 'curator-ingest', name: 'Take in the curator’s picks', about: 'Run by the agent on the server.' },
  { id: 'backup', name: 'Back up', about: 'Saves a copy of the database.', request: ['backup'] },
  {
    id: 'dossier-refresh',
    name: 'Rewrite the dossiers',
    about: 'A Claude model rewrites a dossier from the new answers.',
    request: ['dossier-refresh'],
    paid: true,
  },
  { id: 'dossier-draft', name: 'Draft a dossier', about: 'Writes a first dossier from the answers.', request: ['dossier-draft'] },
  { id: 'push', name: 'Notify the phones', about: 'Tells each device that something waits in Notifications.' },
  { id: 'push right after', name: 'Notify right after', about: 'The same, once a finished title is found.' },
  { id: 'prune-lookups', name: 'Tidy old searches', about: 'Drops searches over a day old.', request: ['prune-lookups'] },
  { id: 'backfill', name: 'Fill in older titles', about: 'Fetches what titles and people stored earlier lack, and reads a part of the people again.', request: ['backfill'] },
];

/** What the scheduler is asked to run for a job: one that waits with the same words stands for both. */
export const requestOf = (id: string) => KNOWN.find((job) => job.id === id)?.request;

/**
 * The runs of `categories` are recorded with what they were asked for, such as `categories --all`. Work that the server's
 * script took is recorded before it is brought back: the curator's by its ingest.
 */
const recordedAs = (id: string, name: string) =>
  name === id ||
  (id === 'categories' && name.startsWith('categories ')) ||
  name === (id === 'curator-ingest' ? 'curator:ask' : `${id}:ask`);

/** Why a paid run is left out, for the admin of a household that has a limit (SPEC §10.4). */
export const NO_ROOM = 'This month’s limit has no room for another run. Nothing paid starts until next month.';

/** Whether the household's month has room for a run that can cost this much. */
export async function hasRoom(db: HouseholdDb, { timezone }: Pick<Config, 'timezone'>, mostUsd: number, now: Date): Promise<boolean> {
  const { limit, spent } = await householdMoney(db, timezone, now);
  return limit === null || spent + mostUsd <= limit;
}

const HOST_RUNS = 'Claude Code on the server runs it, and comes for the work by itself.';
const NOT_BROUGHT_BACK = 'Taken by the script on the server and not brought back';

/** The latest runs. Work the server's script took is under way until it brings it back, and has failed after a while. */
export async function latestRuns(db: HouseholdDb, now: Date) {
  const { runs, ended } = await jobHistory(db);
  const taken = (run: Run): Run => {
    if (!run.jobName.endsWith(':ask') || !run.rowsRead || run.outcome !== 'succeeded') return run;
    const late = now.getTime() - run.startedAt.getTime() > params.host_answer_hours * 60 * 60_000;
    return late ? { ...run, outcome: 'failed', error: NOT_BROUGHT_BACK } : { ...run, outcome: 'running', finishedAt: null };
  };
  return { runs: runs.map(taken), ended: ended.map(taken).filter(({ outcome }) => outcome !== 'running') };
}

export const latestOf = (runs: Run[], id: string) =>
  runs.filter((run) => recordedAs(id, run.jobName)).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0];

export function stremioProblem(error: string | null): z.infer<typeof stremioProblemSchema> | null {
  if (error === null) return null;
  if (error.startsWith(KEY_REFUSED)) return 'key';
  if (error.startsWith('STREMIO_AUTH_KEY is not set')) return 'no key';
  if (error.startsWith(UNREADABLE_KEY)) return 'unreadable';
  return error.startsWith(NO_ANSWER) ? 'unreachable' : 'other';
}

/** Why the library is not read, as things stand: an account connected since the last read has not failed yet. */
export async function lastSyncProblem(db: HouseholdDb) {
  const held = await stremioKey(db);
  if (held.key === null) return held.unreadable ? 'unreadable' : 'no key';
  const connection = await readConnection(db);
  const sync = (await jobHistory(db)).ended.find(({ jobName }) => jobName === 'sync');
  if (connection && sync && connection.connectedAt > sync.startedAt) return null;
  const problem = stremioProblem(sync?.error ?? null);
  // There is a key now, and it can be read
  return problem === 'unreadable' || problem === 'no key' ? null : problem;
}

// The known causes. An error's own text is never sent to a page: it may hold an address or a title
function noteOf(error: string): string {
  const stremio = stremioProblem(error);
  if (stremio === 'key') return 'Stremio no longer accepts the key.';
  if (stremio === 'unreachable') return 'Stremio did not answer. It is tried again at the next run.';
  if (stremio === 'no key') return 'No Stremio account is connected.';
  if (stremio === 'unreadable') return 'The stored Stremio key cannot be read.';
  if (/^[A-Z_ ]+(and [A-Z_ ]+)?(is )?not set\b/.test(error)) return 'A key it needs is not set in deploy/.env.';
  if (error === NOT_BROUGHT_BACK) return 'The script on the server took the work and never brought it back. Its own log says why.';
  return 'The scheduler’s log says why.';
}

/** How a run ended, or that it is under way. */
export const describeRun = (run: Pick<Run, 'outcome' | 'startedAt' | 'finishedAt' | 'error'>, date: Intl.DateTimeFormat): NonNullable<Job['last']> => ({
  when: date.format(run.finishedAt ?? run.startedAt),
  outcome: run.outcome,
  note: run.outcome === 'left_out' ? 'This month’s limit had no room for it.' : run.error === null ? null : noteOf(run.error),
});

export const usd = (amount: number) => `$${amount.toFixed(2)}`;

export const dateFormat = ({ language, timezone }: Pick<Config, 'language' | 'timezone'>) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone });

// What may be spent, and why a paid run may not be asked for now: its own limits and once-only rules (SPEC §10.4)
export const embeddingCost = 'A few cents for new titles, about $1 if every title has to be done again.';
const embedding = async () => ({ cost: embeddingCost, blocked: null });
async function categoriesRun(config: Config, now: Date): Promise<NonNullable<Job['run']>> {
  const { maxPerRunUsd, maxPerMonthUsd } = config.categories;
  const { month } = await spent(0, config.timezone, now);
  return {
    cost: `At most ${usd(maxPerRunUsd)} a run and ${usd(maxPerMonthUsd)} a month. ${usd(month)} is spent this month.`,
    blocked:
      categoriesState(config) !== 'on'
        ? `Switched off, or ${categoriesKey(config)} is not set.`
        : month >= maxPerMonthUsd
          ? 'This month’s limit is spent.'
          : null,
  };
}

const paid: Record<string, (db: HouseholdDb, config: Config, now: Date) => Promise<NonNullable<Job['run']>>> = {
  embed: embedding,
  // It is `embed` that is asked for
  'embed added': embedding,
  categories: (_db, config, now) => categoriesRun(config, now),
  // SPEC §10.4: one run for each due time, whatever became of it. One that has not started yet starts by itself, so
  // asking for another would pay twice
  curator: async () => ({ cost: 'About $1.50 a run.', blocked: 'One paid run a week, and it starts by itself.' }),
  'dossier-refresh': async (db, config, now) => {
    const taken = await dayTaken(db, config.timezone);
    const attempts = await Promise.all(
      dossierSubjects(await activeViewers(db)).map(({ viewerId }) => latestAttempt(db, viewerId)),
    );
    return {
      cost: 'Under $1 for each dossier it rewrites.',
      blocked:
        refreshState(config) === 'no key'
          ? 'The Claude API key is not set.'
          : attempts.some((last) => last && taken(last.startedAt, now))
            ? 'A dossier was asked for today already. Try again tomorrow.'
            : (await hasRoom(db, config, mostRefreshUsd(), now))
              ? null
              : NO_ROOM,
    };
  },
};

/**
 * The jobs of this household, each with how it last ended, when it is due and what a page may ask of it. Those that the
 * instance runs once are told to the first one alone, and only while its admin runs the instance (SPEC §8.3).
 */
export async function statusJobs(db: HouseholdDb, config: Config, now = new Date()): Promise<Job[]> {
  const chains = (await chainsSince(db)) ? scheduleWith(config.schedule, config, db.household) : [];
  const date = dateFormat(config);
  const { runs, ended } = await latestRuns(db, now);
  const requests = await askedRequests(db);
  const byHost = ({ enabled, runtime }: { enabled: boolean; runtime: string }) => enabled && runtime === 'host';
  const hosted = byHost(config.curator);
  // What the server's script comes for, by the job whose time it has
  const heads: Record<string, string | false> = {
    'curator-brief': hosted && 'curator',
    'dossier-refresh': byHost(config.dossierRefresh) && 'dossier-refresh',
    categories: byHost(config.categories) && 'categories',
  };
  // A job that is switched off is left out, with whatever it last did. A category run under way is still taken in
  const off: Record<string, boolean> = {
    categories: !config.categories.enabled && !(await unfinishedRuns()).length,
    curator: !(config.curator.enabled && config.curator.runtime === 'api'),
    'curator-brief': !hosted,
    'curator-ingest': !hosted,
    // A household with no device notified records no run
    push: !latestOf(runs, 'push'),
    'dossier-refresh': !config.dossierRefresh.enabled,
    'mark-watched': !Object.values(await stremioSwitches(db, config)).some(({ on }) => on),
  };

  // The daily run takes in what the one for a few titles could not
  const daily: Record<string, string> = { 'embed added': 'embed', 'push right after': 'push' };
  const doneSince = (id: string, end: Run) => {
    const full = latestOf(ended, daily[id] ?? '');
    return full?.outcome === 'succeeded' && full.startedAt > end.startedAt;
  };

  const ofServer = await runsInstance(db);
  const jobs: Job[] = [];
  for (const { id, name, about, request, paid: costs } of KNOWN) {
    if (!ofServer && isOfInstance(id)) continue;
    const own: string[] = heads[id] ? [heads[id]] : chains.filter((chain) => chain.jobs.includes(id)).map(({ jobs }) => jobs[0]!.split(' ')[0]!);
    const last = latestOf(runs, id);
    if (off[id] || (!own.length && !last)) continue;
    const end = latestOf(ended, id);
    const next = await Promise.all(own.map((head) => nextStart(db, head, config.schedule, config.timezone, now)));
    const due = next.sort((a, b) => a.getTime() - b.getTime())[0];
    const [jobName, argument = ''] = request ?? [];
    let run: Job['run'] = null;
    if (request) {
      if (heads[id]) run = { cost: null, blocked: HOST_RUNS };
      else run = costs ? await paid[id]!(db, config, now) : { cost: null, blocked: null };
      if (costs && last?.outcome === 'running') run.blocked ??= 'It is running now.';
    }
    jobs.push({
      id,
      name,
      about,
      last: last ? describeRun(last, date) : null,
      due: due ? date.format(due) : null,
      failed: end?.outcome === 'failed' && !doneSince(id, end),
      asked: requests.some((one) => one.jobName === jobName && one.argument === argument),
      run,
    });
  }
  return jobs;
}

/** The same for the jobs that the instance runs once, from what the system admin's role may see of them (SPEC §8.3). */
export async function sharedJobs(
  ran: SharedRun[],
  asked: { jobName: string; argument: string }[],
  config: Config,
  now = new Date(),
): Promise<Job[]> {
  const date = dateFormat(config);
  const chains = scheduleWith(config.schedule, config);
  const open = (await unfinishedRuns()).length > 0;
  const jobs: Job[] = [];
  for (const { id, name, about, request } of KNOWN) {
    if (!isOfInstance(id) || (id === 'categories' && !config.categories.enabled && !open)) continue;
    const own = ran
      .filter((one) => !one.jobName.endsWith(':ask') && recordedAs(id, one.jobName))
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
    const [last] = own;
    const chain = chains.find((one) => one.jobs.includes(id));
    if (!last && !chain) continue;
    const [jobName, argument = ''] = request ?? [];
    const hosted = id === 'categories' && config.categories.runtime === 'host';
    const run = hosted ? { cost: null, blocked: HOST_RUNS } : id === 'categories' ? await categoriesRun(config, now) : { cost: null, blocked: null };
    if (run.cost && last?.outcome === 'running') run.blocked ??= 'It is running now.';
    jobs.push({
      id,
      name,
      about,
      // The view holds no error, so the words are those for any
      last: last ? describeRun({ ...last, error: last.outcome === 'failed' ? '' : null }, date) : null,
      due: chain ? date.format(nextRun(chain, config.timezone, now)) : null,
      failed: own.find((one) => one.endedOutcome)?.endedOutcome === 'failed',
      asked: asked.some((one) => one.jobName === jobName && one.argument === argument),
      run: request ? run : null,
    });
  }
  return jobs;
}

const OTHER_NAMES: Record<string, string> = {
  'learner-test': 'Test a learner',
  experiments: 'Ask about a learner',
  versions: 'Compare two versions',
};

/** What a page calls a job of a household, by the name its runs are recorded under. Nothing for one it does not know. */
export const nameOfJob = (jobName: string) => KNOWN.find(({ id }) => recordedAs(id, jobName))?.name ?? OTHER_NAMES[jobName];
