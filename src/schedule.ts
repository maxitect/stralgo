import { Cron } from 'croner';
import type { z } from 'zod';
import type { configSchema } from './config.js';
import { chainRanSince } from './db/job-run.js';
import { errorMessage } from './error-message.js';

/** SPEC §10.4. A chain runs its jobs in order, daily at its time in the configured timezone. */
export const schedule: readonly { at: string; jobs: readonly string[] }[] = [
  { at: '05:30', jobs: ['sync', 'enrich', 'expand'] },
  { at: '06:15', jobs: ['rebuild'] },
];

type Chain = (typeof schedule)[number];
type Jobs = Record<string, () => Promise<void>>;

/** The table with the configuration's times. A time is keyed by the job that starts the chain. */
export function scheduleWith(times: Record<string, string>): Chain[] {
  const heads = schedule.map((chain) => chain.jobs[0]!);
  const unknown = Object.keys(times).filter((name) => !heads.includes(name));
  if (unknown.length) {
    throw new Error(`Invalid configuration: schedule.${unknown[0]} starts no chain. Use one of: ${heads.join(', ')}`);
  }
  return schedule.map((chain) => ({ ...chain, at: times[chain.jobs[0]!] ?? chain.at }));
}

function daily(at: string, timezone: string, run?: () => void): Cron {
  const [hour, minute] = at.split(':').map(Number);
  return new Cron(`${minute} ${hour} * * *`, { timezone }, run);
}

export const nextRun = (at: string, timezone: string, after: Date): Date => daily(at, timezone).nextRun(after)!;

export const lastDue = (at: string, timezone: string, now: Date): Date => daily(at, timezone).previousRuns(1, now)[0]!;

/** Runs chains one at a time. A failed job ends its chain. A chain already waiting is not queued twice. */
export function chainQueue(jobs: Jobs): (chain: Chain) => Promise<void> {
  const waiting = new Set<Chain>();
  let tail = Promise.resolve();
  return (chain) => {
    if (waiting.has(chain)) return tail;
    waiting.add(chain);
    tail = tail.then(async () => {
      for (const name of chain.jobs) {
        try {
          await jobs[name]!();
        } catch (error) {
          console.error(`schedule: ${name} failed, chain stopped: ${errorMessage(error)}`);
          break;
        }
      }
      waiting.delete(chain);
    });
    return tail;
  };
}

/** Schedules every chain, and runs at once those whose last due time passed without a run. */
export async function startScheduler(
  { timezone, schedule: times }: Pick<z.infer<typeof configSchema>, 'timezone' | 'schedule'>,
  jobs: Jobs,
  now = new Date(),
) {
  const run = chainQueue(jobs);
  const chains = scheduleWith(times);
  const crons = chains.map((chain) => daily(chain.at, timezone, () => void run(chain)));
  const caughtUp: Promise<void>[] = [];
  for (const [index, chain] of chains.entries()) {
    const label = chain.jobs.join(', ');
    console.log(`schedule: ${label} at ${chain.at} ${timezone}, next run ${crons[index]!.nextRun()!.toISOString()}`);
    if (await chainRanSince(chain.jobs, lastDue(chain.at, timezone, now))) continue;
    console.log(`schedule: ${label} missed its last run, running now`);
    caughtUp.push(run(chain));
  }
  return {
    caughtUp: Promise.all(caughtUp).then(() => {}),
    stop: () => crons.forEach((cron) => cron.stop()),
  };
}
