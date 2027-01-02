import { Cron } from 'croner';
import type { z } from 'zod';
import type { configSchema } from './config.js';
import { type AiFeature, curatorRanSince, readChoices } from './db/ai-settings.js';
import { claimRequest, finishRequest, hasWaitingRequest, type Lane, type RebuildHold } from './db/job-requests.js';
import { chainRanSince, lastStart } from './db/job-run.js';
import { listHouseholds } from './db/households.js';
import { instanceChains } from './db/schema/index.js';
import { clockChanges, currentSettings } from './db/settings.js';
import { chainsSince } from './db/stremio-connection.js';
import { dayIn, movedSince } from './day.js';
import { params } from './engine/params.js';
import { errorMessage } from './error-message.js';
import { FIRST_HOUSEHOLD, forgetHousehold, householdDb, type HouseholdDb } from './db/index.js';

/**
 * SPEC §10.4. A chain runs its jobs in order at its time in the configured timezone, daily unless it names a weekday.
 * A job is written with its arguments, and recorded in `job_runs` under that text.
 */
export const schedule: readonly {
  at: string;
  weekday?: 'SUN';
  once?: true;
  /** A missed run is not made up at start-up. */
  noCatchUp?: true;
  /** Work that can wait: no requested rebuild is held back for it. */
  background?: true;
  jobs: readonly string[];
}[] = [
  // `outside` before `embed`, so that what it adds has a vector for the rows of the same morning
  { at: '05:30', jobs: ['sync', 'enrich', 'expand tmdb_related', 'outside', 'embed'] },
  // A chain of its own: a bad download from IMDb stops no other job
  { at: '05:45', jobs: ['ratings'] },
  // As above, and a much larger file
  { at: '05:50', jobs: ['imdb-genres'] },
  // A chain of its own, with an end to its time: Wikidata and Wikipedia may be down or slow. Before the categories, which
  // it guides. Any day will do for the titles that wait, so a missed run is not made up
  { at: '05:52', noCatchUp: true, jobs: ['wiki-genres'] },
  // Only while the categories are on and not run by the host: what has come in is sorted before the rows are made. A
  // chain of its own, so that no failure reaches them. `once`: paid, so the first is never a catch-up
  { at: '05:55', once: true, jobs: ['categories'] },
  { at: '06:15', jobs: ['rebuild'] },
  // After the first rows, so that its long first run does not hold them up
  { at: '06:00', weekday: 'SUN', jobs: ['expand tmdb_discover tmdb_trending people', 'embed'] },
  // Only while the curator is on and not run by the host. `once`: a run costs money, so one that started is not repeated,
  // and the first ever is never a catch-up
  { at: '06:30', weekday: 'SUN', once: true, jobs: ['curator'] },
  { at: '07:00', weekday: 'SUN', jobs: ['backup'] },
  // Asks about a learner that is switched on, after the Sunday's rows (SPEC §9.7). With none on it does nothing
  { at: '07:15', weekday: 'SUN', noCatchUp: true, background: true, jobs: ['experiments'] },
  // Only while the refresh is on and not run by the host. A chain of its own and early, so that neither a failure nor a
  // slow reply reaches the curator's. Paid, so a start-up never runs it
  { at: '05:00', weekday: 'SUN', noCatchUp: true, jobs: ['dossier-refresh'] },
  // The next morning's notifications, after the daily `sync` and the rows. A missed one is not made up: it would come
  // at whatever time the scheduler started
  { at: '08:30', noCatchUp: true, background: true, jobs: ['push'] },
  // Searches a page asked TMDB for, with their words, are kept for a day (SPEC §8.3)
  { at: '08:55', noCatchUp: true, background: true, jobs: ['prune-lookups'] },
  // Fills in what titles stored earlier lack, a batch a day, after every other chain so that it holds none up
  { at: '09:00', noCatchUp: true, background: true, jobs: ['backfill'] },
];

// How often the scheduler looks for a job a page asked for, and the job that runs one of them
const REQUEST_POLL_MS = 15_000;
const REQUEST_JOB = 'requested';
// A person is looking at the page, so these are looked for more often
const PAGE_POLL_MS = 2_000;

type Chain = (typeof schedule)[number];
type Config = z.infer<typeof configSchema>;
type Features = Pick<Config, 'curator' | 'dossierRefresh' | 'categories'>;
/** `config.json`, or what of it the scheduler cannot do without. */
type File = Partial<Config> & Pick<Config, 'timezone' | 'schedule'> & Features;
type Jobs = Record<string, (args: string[], db: HouseholdDb) => Promise<void>>;
/** The same, each with its household given. */
type OwnJobs = Record<string, (args: string[]) => Promise<void>>;

const headOf = (chain: Chain) => chain.jobs[0]!.split(' ')[0]!;

/** The chain that starts with the job, at the configuration's time for it. */
export function chainOf(head: string, times: Record<string, string>): Chain {
  const chain = schedule.find((one) => headOf(one) === head)!;
  return { ...chain, at: times[head] ?? chain.at };
}

/** The AI feature a chain belongs to, by the job that starts it (SPEC §8.3). */
const FEATURES: Record<string, AiFeature> = { curator: 'curator', 'dossier-refresh': 'dossier_refresh', categories: 'categories' };

/** The name under which the round that the server's script took is recorded, by the job that starts the chain. */
export const askJob = (head: string) => `${head}:ask`;

/** Whether the scheduler runs the chain: that of an AI feature only while it is on, and never what the host runs. */
export function runsHere(chain: Chain, { curator, dossierRefresh, categories }: Features): boolean {
  const feature = FEATURES[headOf(chain)];
  if (!feature) return true;
  const { enabled, runtime } = { curator, dossier_refresh: dossierRefresh, categories }[feature];
  return enabled && runtime !== 'host';
}

/** The jobs that start a chain: the names of the times. */
export const chainHeads = () => schedule.map(headOf);

/** The whole table with the configuration's times. A time is keyed by the name of the job that starts the chain. */
function timetable(times: Record<string, string>): Chain[] {
  const heads = schedule.map(headOf);
  const unknown = Object.keys(times).filter((name) => !heads.includes(name));
  if (unknown.length) {
    throw new Error(`Invalid configuration: schedule.${unknown[0]} starts no chain. Use one of: ${heads.join(', ')}`);
  }
  return heads.map((head) => chainOf(head, times));
}

/** Whether the chain is run for the household: those of the instance are run once, with the first one's. */
const isOf = (chain: Chain, household: number) =>
  household === FIRST_HOUSEHOLD || !instanceChains.some((head) => head === headOf(chain));

/** The chains the scheduler runs for the household with these settings. */
export const scheduleWith = (times: Record<string, string>, features: Features, household = FIRST_HOUSEHOLD): Chain[] =>
  timetable(times).filter((chain) => isOf(chain, household) && runsHere(chain, features));

type Clock = { chains: readonly Chain[]; timezone: string };

/**
 * The chains of every household that has any now, each by its own clock. One queue runs them all, so what gives way to a
 * chain gives way to each. `file` is `config.json`. Another household whose settings cannot be read is left out.
 */
export async function everyClock(file: File): Promise<Clock[]> {
  const clocks: Clock[] = [];
  for (const { id } of await listHouseholds()) {
    const db = householdDb(id);
    try {
      if (!(await chainsSince(db))) continue;
      const settings = await currentSettings(db, file);
      clocks.push({ chains: scheduleWith(settings.schedule, settings, id), timezone: settings.timezone });
    } catch (error) {
      if (id === FIRST_HOUSEHOLD) throw error;
      console.error(`schedule: cannot read the settings of household ${id}: ${errorMessage(error)}`);
    }
  }
  return clocks;
}

function cron({ at, weekday }: Pick<Chain, 'at' | 'weekday'>, timezone: string, run?: () => void): Cron {
  const [hour, minute] = at.split(':').map(Number);
  return new Cron(`${minute} ${hour} * * ${weekday ?? '*'}`, { timezone }, run);
}

export const nextRun = (chain: Pick<Chain, 'at' | 'weekday'>, timezone: string, after: Date): Date =>
  cron(chain, timezone).nextRun(after)!;

export const lastDue = (chain: Pick<Chain, 'at' | 'weekday'>, timezone: string, now: Date): Date =>
  cron(chain, timezone).previousRuns(1, now)[0]!;

/** When the time zone or the time of the paid chain was last changed in the app. */
export async function movedAt(db: HouseholdDb, head: string): Promise<Date | undefined> {
  if (!FEATURES[head]) return undefined;
  const { timezone, times } = await clockChanges(db);
  const changed = [timezone, times.get(head)].flatMap((date) => date?.getTime() ?? []);
  return changed.length ? new Date(Math.max(...changed)) : undefined;
}

/**
 * Whether a change of the times or the time zone would have a paid chain run a second time when it is due at `due`
 * (SPEC §10.4). Never true where nothing was changed around its last start.
 */
export async function heldByMove(db: HouseholdDb, head: string, due: Date, timezone: string): Promise<boolean> {
  const moved = await movedAt(db, head);
  if (!moved) return false;
  const last = await lastStart(db, head === 'curator' ? [head, askJob(head), 'curator-ingest'] : [head, askJob(head)]);
  if (!last) return false;
  if (chainOf(head, {}).weekday) return movedSince(last, due, moved, params.moved_weekly_gap_hours);
  const hours = params.moved_daily_gap_hours;
  const sameDay = dayIn(timezone, last) === dayIn(timezone, due);
  return movedSince(last, due, moved, hours) || (sameDay && moved.getTime() > last.getTime() - hours * 3_600_000);
}

/** The next time the chain starts by itself: after a change, a paid one may leave a time out. */
export async function nextStart(db: HouseholdDb, head: string, times: Record<string, string>, timezone: string, now: Date): Promise<Date> {
  const chain = chainOf(head, times);
  let due = nextRun(chain, timezone, now);
  // A week of days at most: whatever holds a chain is over by then
  for (let tries = 0; tries < 7 && (await heldByMove(db, head, due, timezone)); tries += 1) due = nextRun(chain, timezone, due);
  return due;
}

/**
 * Runs chains one at a time. A failed job ends its chain. A chain already waiting is not queued twice. `wanted` is asked
 * when the chain's turn comes. Queues that share a `line` run one after another, each with its own jobs.
 */
export function chainQueue(
  jobs: OwnJobs,
  wanted: (chain: Chain) => Promise<boolean> = async () => true,
  line = { tail: Promise.resolve() },
  whose = '',
): (chain: Chain) => Promise<void> {
  const waiting = new Set<Chain>();
  return (chain) => {
    if (waiting.has(chain)) return line.tail;
    waiting.add(chain);
    line.tail = line.tail.then(async () => {
      const entries = (await wanted(chain)) ? chain.jobs : [];
      for (const entry of entries) {
        const [name, ...args] = entry.split(' ');
        try {
          await jobs[name!]!(args);
        } catch (error) {
          console.error(`schedule: ${entry}${whose} failed, chain stopped: ${errorMessage(error)}`);
          break;
        }
      }
      waiting.delete(chain);
    });
    return line.tail;
  };
}

/**
 * Which requested rebuilds must not start at the time: none close before a chain is due, so that no chain waits for
 * one, and none from answers in the time after it, while the jobs may still be running (SPEC §10.4).
 */
export function rebuildHold(all: readonly Chain[], timezone: string, now: Date): RebuildHold {
  const chains = all.filter((chain) => !chain.background);
  const minutes = (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60_000;
  if (chains.some((chain) => minutes(now, nextRun(chain, timezone, now)) <= params.rebuild_hold_before_minutes)) {
    return 'all';
  }
  return chains.some((chain) => minutes(lastDue(chain, timezone, now), now) < params.rebuild_hold_after_minutes)
    ? 'answers'
    : 'none';
}

/** The same over the chains of every household. */
export function holdOver(clocks: readonly Clock[], now: Date): RebuildHold {
  const holds = clocks.map(({ chains, timezone }) => rebuildHold(chains, timezone, now));
  return (['all', 'answers'] as const).find((hold) => holds.includes(hold)) ?? 'none';
}

/** Whether any chain came due after `since`. One that did waits in the queue behind what runs. */
export const chainPassed = (all: readonly Chain[], timezone: string, since: Date, now: Date): boolean =>
  all.some((chain) => nextRun(chain, timezone, since) <= now);

/** Runs the oldest job a page asked for. One at a time, so that a chain due meanwhile goes before the next. */
async function runRequest(jobs: Jobs, hold: RebuildHold, lane: Lane): Promise<boolean> {
  const request = await claimRequest(new Date(), hold, lane);
  if (!request) return false;
  try {
    const job = Object.hasOwn(jobs, request.jobName) ? jobs[request.jobName] : undefined;
    if (!job) throw new Error(`Unknown job: ${request.jobName}`);
    // The instance's own jobs read the first household's settings
    await job(request.argument ? [request.argument] : [], householdDb(request.householdId ?? FIRST_HOUSEHOLD));
  } finally {
    await finishRequest(request.id);
  }
  return true;
}

/** Runs what pages wait for, one after another and beside the chains. Returns how to stop it. */
function servePages(jobs: Jobs, pollMs: number): () => void {
  let busy = false;
  const poll = setInterval(() => {
    if (busy) return;
    busy = true;
    void (async () => {
      try {
        while (await runRequest(jobs, 'none', 'page'));
      } catch (error) {
        console.error(`schedule: a page's job failed: ${errorMessage(error)}`);
      } finally {
        busy = false;
      }
    })();
  }, pollMs);
  return () => clearInterval(poll);
}

type Board = {
  db: HouseholdDb;
  settings: Pick<Config, 'timezone' | 'schedule'>;
  /** Each keeps its object, so that one already waiting is not queued twice. */
  all: Chain[];
  /** Queues a chain that is due, where it is still wanted. */
  fire: (chain: Chain) => Promise<void>;
  crons: Cron[];
};

/** Said of every household but the first, so that a log of one household speaks of none. */
const whoseOf = (household: number) => (household === FIRST_HOUSEHOLD ? '' : ` of household ${household}`);

/**
 * Schedules every chain of every household, and runs at once those whose last due time passed without a run. A `once`
 * chain that has never run waits for its time: turning it on must not pay for a run at once. It also runs the jobs that
 * pages ask for, in the same queue, so that none runs beside a chain, but for those a person waits for, which have a
 * lane of their own. The instance's own chains go by the first household's clock, and another's run once its Stremio is
 * connected (SPEC §10.4).
 *
 * The settings are read again at each look for those jobs, so a time or a time zone changed in the app needs no restart,
 * nor does a household that came or went. Whether an AI feature is on, and who runs it, is read when its chain is due and
 * again when its turn comes. So one handed to the host while the app runs starts no second run here (SPEC §8.3).
 * `config` is `config.json`.
 */
export async function startScheduler(
  config: File,
  jobs: Jobs,
  now = new Date(),
  pollMs = REQUEST_POLL_MS,
  pagePollMs = PAGE_POLL_MS,
) {
  const line = { tail: Promise.resolve() };
  const boards = new Map<number, Board>();
  let stopped = false;

  /** Puts the household's chains on the clock. Returns the runs of those that were missed. */
  async function open(household: number, at: Date): Promise<Promise<void>[]> {
    const db = householdDb(household);
    const whose = whoseOf(household);
    const settings = await currentSettings(db, config);
    const all = timetable(settings.schedule).filter((chain) => isOf(chain, household));
    const chainsNow = async () => {
      const features = await currentSettings(db, config);
      return all.filter((chain) => runsHere(chain, features));
    };
    // While the settings cannot be read, nothing runs that they could have switched off. Every other chain does
    const wanted = async (chain: Chain) => {
      try {
        if (!(await chainsSince(db))) return false;
        if (!FEATURES[headOf(chain)]) return true;
        return (await chainsNow()).includes(chain) && !(await heldByMove(db, headOf(chain), new Date(), board.settings.timezone));
      } catch (error) {
        console.error(`schedule: ${headOf(chain)}${whose} is left out, its settings cannot be read: ${errorMessage(error)}`);
        return false;
      }
    };
    const own = Object.fromEntries(Object.entries(jobs).map(([name, job]) => [name, (args: string[]) => job(args, db)]));
    const run = chainQueue(own, wanted, line, whose);
    const fire = async (chain: Chain) => {
      if (await wanted(chain)) await run(chain);
    };
    const board: Board = { db, settings, all, fire, crons: [] };
    const here = await chainsNow();
    const choices = await readChoices(db);
    const since = await chainsSince(db);
    const { timezone } = settings;
    const missed: Chain[] = [];
    board.crons = timers(board);
    for (const [index, chain] of all.entries()) {
      const label = `${chain.jobs.join(', ')}${whose}`;
      const when = chain.weekday ? `${chain.weekday} ${chain.at}` : chain.at;
      if (!here.includes(chain)) {
        console.log(`schedule: ${label} at ${when} ${timezone}, for now switched off or run by the host`);
        continue;
      }
      if (!since) {
        console.log(`schedule: ${label} at ${when} ${timezone}, once Stremio is connected`);
        continue;
      }
      console.log(`schedule: ${label} at ${when} ${timezone}, next run ${board.crons[index]!.nextRun()!.toISOString()}`);
      if (chain.noCatchUp) continue;
      const due = lastDue(chain, timezone, at);
      if (due < since) continue;
      if (await chainRanSince(db, chain.jobs, due, chain.once)) continue;
      if (chain.once && !(await chainRanSince(db, chain.jobs, new Date(0), true))) continue;
      // The server's script had it, before `config.json` named the API
      const head = headOf(chain);
      if (FEATURES[head] && (await chainRanSince(db, [askJob(head)], due, true))) continue;
      if (head === 'curator' && (await curatorRanSince(db, due))) continue;
      // What was due before the choice was not wanted then, or was another provider's
      const choice = choices.get(FEATURES[head]!);
      if (choice && choice.chosenAt > due) continue;
      // Nor is a paid time made up for that passed before the clock was changed, or that the change doubled
      const moved = await movedAt(db, head);
      if ((moved && moved > due) || (await heldByMove(db, head, due, timezone))) continue;
      console.log(`schedule: ${label} missed its last run, running now`);
      missed.push(chain);
    }
    boards.set(household, board);
    if (stopped) board.crons.forEach((one) => one.stop());
    return missed.map(run);
  }

  const timers = ({ all, settings, fire }: Board) => all.map((chain) => cron(chain, settings.timezone, () => void fire(chain)));

  async function retime(household: number, board: Board) {
    const found = await currentSettings(board.db, config);
    const times = timetable(found.schedule).filter((chain) => isOf(chain, household)).map(({ at }) => at);
    if (found.timezone === board.settings.timezone && board.all.every((chain, index) => chain.at === times[index])) return;
    board.settings = found;
    board.all.forEach((chain, index) => (chain.at = times[index]!));
    board.crons.forEach((one) => one.stop());
    board.crons = timers(board);
    console.log(`schedule: the times${whoseOf(household)} were changed, now in ${found.timezone}: ${board.all.map((chain) => `${headOf(chain)} ${chain.at}`).join(', ')}`);
  }

  /** Takes up what changed since: times, and households that came or went. One that fails is tried at the next look. */
  async function look() {
    const ids = (await listHouseholds()).map(({ id }) => id);
    for (const [id, board] of boards) {
      if (ids.includes(id)) continue;
      board.crons.forEach((one) => one.stop());
      boards.delete(id);
      void forgetHousehold(id).catch((error: unknown) => console.error(`schedule: ${errorMessage(error)}`));
    }
    for (const id of ids) {
      const board = boards.get(id);
      await (board ? retime(id, board) : open(id, new Date())).catch((error: unknown) =>
        console.error(`schedule: cannot read the settings${whoseOf(id)}: ${errorMessage(error)}`),
      );
    }
  }

  const caughtUp: Promise<void>[] = [];
  for (const { id } of await listHouseholds()) {
    // With none of the first household's the process ends, and is started again. Another's must not end it
    await open(id, now).then(
      (runs) => caughtUp.push(...runs),
      (error: unknown) => {
        if (id === FIRST_HOUSEHOLD) throw error;
        console.error(`schedule: cannot read the settings of household ${id}: ${errorMessage(error)}`);
      },
    );
  }

  const requested: Chain = { at: '', jobs: [REQUEST_JOB] };
  const hold = async () => holdOver(await everyClock(config), new Date());
  const runRequested = chainQueue({ [REQUEST_JOB]: async () => void (await runRequest(jobs, await hold(), 'queue')) }, undefined, line);
  let looking = false;
  // Looks first, so that an idle poll adds nothing to the queue
  const poll = setInterval(() => {
    if (!looking) {
      looking = true;
      void look()
        .catch((error: unknown) => console.error(`schedule: cannot read the households: ${errorMessage(error)}`))
        .finally(() => (looking = false));
    }
    hold()
      .then((held) => hasWaitingRequest(new Date(), held, 'queue'))
      .then((waiting) => (waiting ? runRequested(requested) : undefined))
      .catch((error: unknown) => console.error(`schedule: cannot read the requested jobs: ${errorMessage(error)}`));
  }, pollMs);
  const stopPages = servePages(jobs, pagePollMs);
  return {
    caughtUp: Promise.all(caughtUp).then(() => {}),
    stop: () => {
      stopped = true;
      clearInterval(poll);
      stopPages();
      for (const { crons } of boards.values()) crons.forEach((one) => one.stop());
    },
  };
}
