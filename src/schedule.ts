import { Cron } from 'croner';
import type { z } from 'zod';
import type { configSchema } from './config.js';
import { claimRequest, finishRequest, hasWaitingRequest, type Lane, type RebuildHold } from './db/job-requests.js';
import { chainRanSince } from './db/job-run.js';
import { params } from './engine/params.js';
import { errorMessage } from './error-message.js';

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
  { at: '05:30', jobs: ['sync', 'enrich', 'expand tmdb_related', 'embed'] },
  // A chain of its own: a bad download from IMDb stops no other job
  { at: '05:45', jobs: ['ratings'] },
  // As above, and a much larger file
  { at: '05:50', jobs: ['imdb-genres'] },
  // Only with `categories.enabled`: what has come in is sorted before the rows are made. A chain of its own, so that no
  // failure reaches them. `once`: paid, so the first is never a catch-up
  { at: '05:55', once: true, jobs: ['categories'] },
  { at: '06:15', jobs: ['rebuild'] },
  // After the first rows, so that its long first run does not hold them up
  { at: '06:00', weekday: 'SUN', jobs: ['expand tmdb_discover tmdb_trending people', 'embed'] },
  // Only with the curator enabled and its runtime `api`. `once`: a run costs money, so one that started is not repeated,
  // and the first ever is never a catch-up
  { at: '06:30', weekday: 'SUN', once: true, jobs: ['curator'] },
  { at: '07:00', weekday: 'SUN', jobs: ['backup'] },
  // Only with `dossierRefresh.enabled`. A chain of its own and early, so that neither a failure nor a slow reply
  // reaches the curator's. Paid, so a start-up never runs it
  { at: '05:00', weekday: 'SUN', noCatchUp: true, jobs: ['dossier-refresh'] },
  // Searches a page asked TMDB for, with their words, are kept for a day (SPEC §8.3)
  // The next morning's notifications, after the daily `sync` and the rows. A missed one is not made up: it would come
  // at whatever time the scheduler started
  { at: '08:30', noCatchUp: true, background: true, jobs: ['push'] },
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
type Curator = z.infer<typeof configSchema>['curator'];
type Jobs = Record<string, (args: string[]) => Promise<void>>;

const headOf = (chain: Chain) => chain.jobs[0]!.split(' ')[0]!;

/** The table with the configuration's times. A time is keyed by the name of the job that starts the chain. */
export function scheduleWith(
  times: Record<string, string>,
  curator: Curator,
  { refresh = false, categories = false } = {},
): Chain[] {
  const heads = schedule.map(headOf);
  const unknown = Object.keys(times).filter((name) => !heads.includes(name));
  if (unknown.length) {
    throw new Error(`Invalid configuration: schedule.${unknown[0]} starts no chain. Use one of: ${heads.join(', ')}`);
  }
  const scheduled = curator.enabled && curator.runtime === 'api';
  return schedule
    .filter((chain) => scheduled || headOf(chain) !== 'curator')
    .filter((chain) => refresh || headOf(chain) !== 'dossier-refresh')
    .filter((chain) => categories || headOf(chain) !== 'categories')
    .map((chain) => ({ ...chain, at: times[headOf(chain)] ?? chain.at }));
}

function cron({ at, weekday }: Pick<Chain, 'at' | 'weekday'>, timezone: string, run?: () => void): Cron {
  const [hour, minute] = at.split(':').map(Number);
  return new Cron(`${minute} ${hour} * * ${weekday ?? '*'}`, { timezone }, run);
}

export const nextRun = (chain: Pick<Chain, 'at' | 'weekday'>, timezone: string, after: Date): Date =>
  cron(chain, timezone).nextRun(after)!;

export const lastDue = (chain: Pick<Chain, 'at' | 'weekday'>, timezone: string, now: Date): Date =>
  cron(chain, timezone).previousRuns(1, now)[0]!;

/** Runs chains one at a time. A failed job ends its chain. A chain already waiting is not queued twice. */
export function chainQueue(jobs: Jobs): (chain: Chain) => Promise<void> {
  const waiting = new Set<Chain>();
  let tail = Promise.resolve();
  return (chain) => {
    if (waiting.has(chain)) return tail;
    waiting.add(chain);
    tail = tail.then(async () => {
      for (const entry of chain.jobs) {
        const [name, ...args] = entry.split(' ');
        try {
          await jobs[name!]!(args);
        } catch (error) {
          console.error(`schedule: ${entry} failed, chain stopped: ${errorMessage(error)}`);
          break;
        }
      }
      waiting.delete(chain);
    });
    return tail;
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

/** Runs the oldest job a page asked for. One at a time, so that a chain due meanwhile goes before the next. */
async function runRequest(jobs: Jobs, hold: RebuildHold, lane: Lane): Promise<boolean> {
  const request = await claimRequest(new Date(), hold, lane);
  if (!request) return false;
  try {
    const job = Object.hasOwn(jobs, request.jobName) ? jobs[request.jobName] : undefined;
    if (!job) throw new Error(`Unknown job: ${request.jobName}`);
    await job(request.argument ? [request.argument] : []);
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

/**
 * Schedules every chain, and runs at once those whose last due time passed without a run. A `once` chain that has never
 * run waits for its time: turning it on must not pay for a run at once. It also runs the jobs that pages ask for, in
 * the same queue, so that none runs beside a chain, but for those a person waits for, which have a lane of their own.
 */
export async function startScheduler(
  {
    timezone,
    schedule: times,
    curator,
    dossierRefresh,
    categories,
  }: Pick<z.infer<typeof configSchema>, 'timezone' | 'schedule' | 'curator'> &
    Partial<Pick<z.infer<typeof configSchema>, 'dossierRefresh' | 'categories'>>,
  jobs: Jobs,
  now = new Date(),
  pollMs = REQUEST_POLL_MS,
  pagePollMs = PAGE_POLL_MS,
) {
  const chains = scheduleWith(times, curator, { refresh: dossierRefresh?.enabled, categories: categories?.enabled });
  const hold = () => rebuildHold(chains, timezone, new Date());
  const run = chainQueue({
    ...jobs,
    [REQUEST_JOB]: async () => void (await runRequest(jobs, hold(), 'queue')),
  });
  const crons = chains.map((chain) => cron(chain, timezone, () => void run(chain)));
  const caughtUp: Promise<void>[] = [];
  for (const [index, chain] of chains.entries()) {
    const label = chain.jobs.join(', ');
    const when = chain.weekday ? `${chain.weekday} ${chain.at}` : chain.at;
    console.log(`schedule: ${label} at ${when} ${timezone}, next run ${crons[index]!.nextRun()!.toISOString()}`);
    if (chain.noCatchUp) continue;
    if (await chainRanSince(chain.jobs, lastDue(chain, timezone, now), chain.once)) continue;
    if (chain.once && !(await chainRanSince(chain.jobs, new Date(0), true))) continue;
    console.log(`schedule: ${label} missed its last run, running now`);
    caughtUp.push(run(chain));
  }
  const requested: Chain = { at: '', jobs: [REQUEST_JOB] };
  // Looks first, so that an idle poll adds nothing to the queue
  const poll = setInterval(() => {
    hasWaitingRequest(new Date(), hold(), 'queue')
      .then((waiting) => (waiting ? run(requested) : undefined))
      .catch((error: unknown) => console.error(`schedule: cannot read the requested jobs: ${errorMessage(error)}`));
  }, pollMs);
  const stopPages = servePages(jobs, pagePollMs);
  return {
    caughtUp: Promise.all(caughtUp).then(() => {}),
    stop: () => {
      clearInterval(poll);
      stopPages();
      crons.forEach((cron) => cron.stop());
    },
  };
}
