import { getDb } from '../db/index.js';
import { params } from '../engine/params.js';
import { loadEnv } from '../env.js';
import { extractJson } from '../sources/agent-output.js';
import { claudeAgent, type CuratorAgent } from '../sources/anthropic.js';

export type CuratorSteps = {
  brief: () => Promise<string>;
  /** Throws when the picks do not make a successful run. */
  ingest: (json: string) => Promise<unknown>;
  rebuild: () => Promise<unknown>;
};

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

/** One run at a time, across processes: a second one must not pay for the same week. */
async function withLock<T>(run: () => Promise<T>): Promise<T> {
  const connection = await getDb().$client.connect();
  try {
    const { rows } = await connection.query<{ locked: boolean }>(
      "select pg_try_advisory_lock(hashtext('stralgo.curator')) as locked",
    );
    if (!rows[0]!.locked) throw new Error('Another curator run is in progress');
    try {
      return await run();
    } finally {
      await connection.query("select pg_advisory_unlock(hashtext('stralgo.curator'))");
    }
  } finally {
    connection.release();
  }
}

/** Brief, agent, ingest, rebuild (SPEC §7.2). A failure at any step ends the run. */
export async function curator(
  steps: CuratorSteps,
  agent: CuratorAgent = claudeAgent({ apiKey: loadEnv().ANTHROPIC_API_KEY }),
  timeoutMs = params.curator_timeout_minutes * 60_000,
): Promise<void> {
  await withLock(async () => {
    const brief = await steps.brief();
    await steps.ingest(extractJson(await withTimeout(agent, brief, timeoutMs)));
    await steps.rebuild();
  });
}
