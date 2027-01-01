import { loadSettings } from '../db/settings.js';
import { bookCost, settleCost } from '../db/costs.js';
import { saveTrace } from '../db/curator-traces.js';
import { householdDb, type HouseholdDb } from '../db/index.js';
import { withJobRun } from '../db/job-run.js';
import { params } from '../engine/params.js';
import { loadEnv } from '../env.js';
import { errorMessage } from '../error-message.js';
import { claudeAgent, type CuratorAgent, mostUsd } from '../sources/anthropic.js';
import { type CuratorCall, firstSearches, newCall, runLimits } from '../sources/curator-call.js';
import { loadBrief } from './curator-brief.js';
import { curatorIngest, repliesOf } from './curator-ingest.js';

export type CuratorSteps = {
  brief: () => Promise<string>;
  /** Books the run at the most it can cost, and gives what settles it once it ended. Nothing: the month has no room. */
  book: (brief: string) => Promise<((calls: readonly CuratorCall[]) => Promise<void>) | undefined>;
  /** What to tell the agent after its first round, or nothing. */
  check: (call: CuratorCall) => Promise<string | undefined>;
  /** Records the trace of the calls too. Throws when the picks do not make a successful run. */
  ingest: (calls: readonly CuratorCall[]) => Promise<unknown>;
  /** Records the trace of a run that ends before its ingest. */
  trace: (calls: readonly CuratorCall[], failureReason: string) => Promise<unknown>;
  rebuild: () => Promise<unknown>;
};

/** The brief, recorded as a `curator-brief` run. It stays in memory: the scheduler's standard output is its log. */
export async function briefStep(db: HouseholdDb): Promise<string> {
  let brief = '';
  await withJobRun(db, 'curator-brief', async () => {
    const { markdown, rowsRead } = await loadBrief(db);
    brief = markdown;
    return { rowsRead };
  });
  return brief;
}

/** What the calls cost, or null where one ended without saying. */
const costOf = (calls: readonly CuratorCall[]) =>
  calls.reduce<number | null>((total, { costUsd }) => (total === null || costUsd === null ? null : total + costUsd), 0);

/** The run in the household's ledger, in the month of its own clock (SPEC §10.4). */
export async function bookStep(db: HouseholdDb, brief: string): ReturnType<CuratorSteps['book']> {
  const { timezone } = await loadSettings(db);
  const booked = await bookCost(db, { feature: 'curator', mostUsd: mostUsd(brief) }, timezone);
  return booked === undefined ? undefined : (calls) => settleCost(db, booked, costOf(calls));
}

/** The ingest, recorded as a `curator-ingest` run. It throws when the run fails. */
export async function ingestStep(db: HouseholdDb, calls: readonly CuratorCall[], clients?: Parameters<typeof curatorIngest>[2]): Promise<void> {
  await withJobRun(db, 'curator-ingest', () => curatorIngest(db, calls, clients));
}

export const traceStep = (db: HouseholdDb, calls: readonly CuratorCall[], failureReason: string) => saveTrace(db, calls, { failureReason });

/** The paid agent. The ingest's keys are checked first: without them the reply would be paid for and then lost. */
function apiAgent(): CuratorAgent {
  const env = loadEnv();
  const agent = claudeAgent({ apiKey: env.ANTHROPIC_API_KEY });
  const missing = (['TMDB_API_KEY', 'GEMINI_API_KEY'] as const).filter((name) => !env[name]);
  if (missing.length) throw new Error(`${missing.join(' and ')} not set: the curator needs it to ingest the picks`);
  return agent;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

// How long a stopped agent has to say what it used
const SETTLE_MS = 1000;

/** Makes the call and fills in how it ended. It never throws: a failure is the call's `error`. */
async function makeCall(agent: CuratorAgent, call: CuratorCall, searches: number, deadline: number, limitMs: number): Promise<void> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  // The race ends the run even for an agent that ignores the signal
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`The curator agent ran past its limit of ${limitMs / 60_000} minutes`));
    }, deadline - Date.now());
  });
  // The agent fills in a record of its own: one that outlives the limit changes nothing that was recorded
  const own = structuredClone(call);
  const answer = agent(call.sent, controller.signal, searches, own);
  let error: unknown;
  try {
    own.reply = await Promise.race([answer, timedOut]);
  } catch (failure) {
    error = failure;
    if (controller.signal.aborted) await Promise.race([answer.catch(() => {}), sleep(SETTLE_MS)]);
  } finally {
    clearTimeout(timer);
  }
  Object.assign(call, structuredClone(own), {
    error: error === undefined ? null : errorMessage(error) || 'The curator agent failed',
    finishedAt: new Date(),
  });
  call.left.seconds = (deadline - Date.now()) / 1000;
}

/**
 * The agent's rounds (SPEC §7.2 step 2): its reply, and one correction when `check` asks for it and the run has the
 * means left. A correction that cannot be made or fails leaves the first round as it is. `calls` holds each call as soon
 * as it is made.
 */
export async function runRounds(
  agent: CuratorAgent,
  brief: string,
  check: CuratorSteps['check'],
  timeoutMs = params.curator_timeout_minutes * 60_000,
  calls: CuratorCall[] = [],
): Promise<CuratorCall[]> {
  const deadline = Date.now() + timeoutMs;
  const first = newCall(brief, runLimits(timeoutMs / 1000));
  calls.push(first);
  await makeCall(agent, first, firstSearches, deadline, timeoutMs);
  if (first.error) return calls;
  const correction = await check(first).catch((error: unknown) => {
    console.error(`curator: the reply could not be checked for a correction: ${errorMessage(error)}`);
    return undefined;
  });
  // The check took time too
  if (!correction || deadline <= Date.now()) return calls;
  const second = newCall(`${brief}${correction}`, first.left);
  calls.push(second);
  await makeCall(agent, second, Math.max(0, first.left.searches), deadline, timeoutMs);
  if (second.error) console.error(`curator: the correction failed: ${second.error}`);
  return calls;
}

/** A run costs money, so it is refused unless the curator is on and this runtime is chosen for it. */
export async function assertCuratorApi(db: HouseholdDb): Promise<void> {
  const { enabled, runtime } = (await loadSettings(db)).curator;
  if (!enabled || runtime !== 'api') {
    throw new Error('The curator job needs curator.enabled true and curator.runtime "api", in the configuration or as chosen in the app');
  }
}

/**
 * One run at a time, across processes: a second one must not pay for the same week. The lock lasts as long as its
 * connection, so `assertHeld` fails once the connection is gone.
 */
async function withLock<Result>(db: HouseholdDb, run: (assertHeld: () => Promise<void>) => Promise<Result>): Promise<Result> {
  const lock = `stralgo.curator.${db.household}`;
  const connection = await householdDb(db.household).$client.connect();
  let broken = false;
  try {
    const { rows } = await connection.query<{ locked: boolean }>(
      'select pg_try_advisory_lock(hashtext($1)) as locked',
      [lock],
    );
    if (!rows[0]!.locked) throw new Error('Another curator run is in progress');
    try {
      return await run(async () => {
        await connection.query('select 1').catch((error: unknown) => {
          throw new Error(`The curator's lock was lost, nothing is ingested: ${errorMessage(error)}`);
        });
      });
    } finally {
      // A failed unlock must not fail a run that has ended: closing the connection frees the lock
      await connection.query('select pg_advisory_unlock(hashtext($1))', [lock]).catch((error: unknown) => {
        broken = true;
        console.error(`curator: cannot release the lock: ${errorMessage(error)}`);
      });
    }
  } finally {
    connection.release(broken);
  }
}

/**
 * Brief, agent with one correction, ingest, rebuild (SPEC §7.2). A failure at any step ends the run. Left out where the
 * household's month has no room for the most it can cost.
 */
export async function curator(
  db: HouseholdDb,
  steps: CuratorSteps,
  agent: CuratorAgent = apiAgent(),
  timeoutMs = params.curator_timeout_minutes * 60_000,
): Promise<{ leftOut?: boolean }> {
  return withLock(db, async (assertHeld) => {
    const brief = await steps.brief();
    const settle = await steps.book(brief);
    if (!settle) {
      console.log('curator: the month’s limit has no room for another run, so nothing is sent');
      return { leftOut: true };
    }
    const calls: CuratorCall[] = [];
    try {
      await runRounds(agent, brief, steps.check, timeoutMs, calls).finally(() => settle(calls));
      // Before the ingest, which would record a run
      repliesOf(calls);
      await assertHeld();
    } catch (error) {
      await steps.trace(calls, errorMessage(error));
      throw error;
    }
    await steps.ingest(calls);
    await steps.rebuild();
    return {};
  });
}
