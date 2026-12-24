import { loadConfig } from '../config.js';
import { getDb } from '../db/index.js';
import { withJobRun } from '../db/job-run.js';
import { params } from '../engine/params.js';
import { loadEnv } from '../env.js';
import { errorMessage } from '../error-message.js';
import { extractJson } from '../sources/agent-output.js';
import { claudeAgent, type CuratorAgent } from '../sources/anthropic.js';
import { loadBrief } from './curator-brief.js';
import { curatorIngest } from './curator-ingest.js';

export type CuratorSteps = {
  brief: () => Promise<string>;
  /** Throws when the picks do not make a successful run. */
  ingest: (json: string) => Promise<unknown>;
  rebuild: () => Promise<unknown>;
};

/** The brief, recorded as a `curator-brief` run. It stays in memory: the scheduler's standard output is its log. */
export async function briefStep(): Promise<string> {
  let brief = '';
  await withJobRun('curator-brief', async () => {
    const { markdown, rowsRead } = await loadBrief();
    brief = markdown;
    return { rowsRead };
  });
  return brief;
}

/** The ingest, recorded as a `curator-ingest` run. It throws when the run fails. */
export async function ingestStep(json: string, clients?: Parameters<typeof curatorIngest>[1]): Promise<void> {
  await withJobRun('curator-ingest', () => curatorIngest(json, clients));
}

/** The paid agent. The ingest's keys are checked first: without them the reply would be paid for and then lost. */
function apiAgent(): CuratorAgent {
  const env = loadEnv();
  const agent = claudeAgent({ apiKey: env.ANTHROPIC_API_KEY });
  const missing = (['TMDB_API_KEY', 'GEMINI_API_KEY'] as const).filter((name) => !env[name]);
  if (missing.length) throw new Error(`${missing.join(' and ')} not set: the curator needs it to ingest the picks`);
  return agent;
}

async function withTimeout(agent: CuratorAgent, brief: string, ms: number): Promise<string> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  // The race ends the run even for an agent that ignores the signal
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`The curator agent ran past its limit of ${ms / 60_000} minutes`));
    }, ms);
  });
  try {
    return await Promise.race([agent(brief, controller.signal), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/** A run costs money, so it is refused unless the configuration asks for this runtime. */
export function assertCuratorApi(): void {
  const { enabled, runtime } = loadConfig().curator;
  if (!enabled || runtime !== 'api') {
    throw new Error('The curator job needs curator.enabled true and curator.runtime "api" in the configuration');
  }
}

/**
 * One run at a time, across processes: a second one must not pay for the same week. The lock lasts as long as its
 * connection, so `assertHeld` fails once the connection is gone.
 */
async function withLock(run: (assertHeld: () => Promise<void>) => Promise<void>): Promise<void> {
  const connection = await getDb().$client.connect();
  let broken = false;
  try {
    const { rows } = await connection.query<{ locked: boolean }>(
      "select pg_try_advisory_lock(hashtext('stralgo.curator')) as locked",
    );
    if (!rows[0]!.locked) throw new Error('Another curator run is in progress');
    try {
      await run(async () => {
        await connection.query('select 1').catch((error: unknown) => {
          throw new Error(`The curator's lock was lost, nothing is ingested: ${errorMessage(error)}`);
        });
      });
    } finally {
      // A failed unlock must not fail a run that has ended: closing the connection frees the lock
      await connection.query("select pg_advisory_unlock(hashtext('stralgo.curator'))").catch((error: unknown) => {
        broken = true;
        console.error(`curator: cannot release the lock: ${errorMessage(error)}`);
      });
    }
  } finally {
    connection.release(broken);
  }
}

/** Brief, agent, ingest, rebuild (SPEC §7.2). A failure at any step ends the run. */
export async function curator(
  steps: CuratorSteps,
  agent: CuratorAgent = apiAgent(),
  timeoutMs = params.curator_timeout_minutes * 60_000,
): Promise<void> {
  await withLock(async (assertHeld) => {
    const brief = await steps.brief();
    const reply = await withTimeout(agent, brief, timeoutMs);
    await assertHeld();
    await steps.ingest(extractJson(reply));
    await steps.rebuild();
  });
}
