import { z } from 'zod';
import { params } from '../engine/params.js';

const count = z.int().min(0);
const instant = z.iso.datetime().transform((value) => new Date(value));

/**
 * One call of the curator's agent: what it was sent, searched, answered and used (SPEC §7.5). The Claude API's client
 * fills it in as it goes, and `curator/host/run.sh` prints it as one line of JSON.
 */
export const curatorCallSchema = z.object({
  runtime: z.enum(['api', 'host']),
  /** The start of the prompt's SHA-256. */
  promptVersion: z.string().min(1),
  model: z.string().nullable(),
  sent: z.string(),
  reply: z.string(),
  /** Why it ended without a complete reply. In the harness's own words: it reaches the logs. */
  error: z.string().min(1).nullable(),
  /** `error` is set for a search that was refused or failed, which is not a search used. */
  searches: z.array(
    z.object({
      query: z.string(),
      error: z.string().nullable(),
      results: z.array(z.object({ url: z.string(), title: z.string() })),
    }),
  ),
  startedAt: instant,
  finishedAt: instant,
  inputTokens: count,
  outputTokens: count,
  /** Null when it is not known: a request was cut off. */
  costUsd: z.number().min(0).nullable(),
  /** What the whole run may still use after this call. A runtime gives the limits it has. */
  left: z.object({ searches: z.int(), seconds: z.number(), requests: z.int().optional(), usd: z.number().optional() }),
});

export type CuratorCall = z.infer<typeof curatorCallSchema>;

/** What one run may use, its correction included (SPEC §7.2 step 2). */
export const runLimits = (seconds = params.curator_timeout_minutes * 60): CuratorCall['left'] => ({
  searches: params.curator_max_searches,
  seconds,
  requests: 1 + params.curator_max_continuations,
});

/** The searches of the first round: a few are kept back for the correction. */
export const firstSearches = params.curator_max_searches - params.curator_correction_searches;

/** A call about to be made through the Claude API. */
export const newCall = (sent: string, left: CuratorCall['left']): CuratorCall => ({
  runtime: 'api',
  promptVersion: 'unknown',
  model: null,
  sent,
  reply: '',
  error: null,
  searches: [],
  startedAt: new Date(),
  finishedAt: new Date(),
  inputTokens: 0,
  outputTokens: 0,
  costUsd: null,
  left: { ...left },
});

/**
 * The calls in the input of a job, one line each, or nothing when it is an agent's bare JSON. A second line that cannot
 * be read is left out: the first round stands without it.
 */
export function readCalls(input: string): CuratorCall[] | undefined {
  const calls = input
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      try {
        return curatorCallSchema.safeParse(JSON.parse(line)).data;
      } catch {
        return undefined;
      }
    });
  return calls[0] && calls.slice(0, 2).flatMap((call) => call ?? []);
}
