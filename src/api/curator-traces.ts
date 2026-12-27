import { Hono } from 'hono';
import { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { readTraceSearches } from '../db/curator-traces.js';
import { costOf, scoredTraces } from '../jobs/curator-score.js';
import type { curatorTraceSchema, curatorTracesSchema } from './schema/curator-traces.js';

// A year of weekly runs
const LISTED = 52;

const idSchema = z.coerce.number().int().positive().max(2_147_483_647);

function summary({ id, runtime, promptVersion, status, failureReason, calls, score }: Awaited<ReturnType<typeof scoredTraces>>[number]) {
  const { picks, valid, fresh, known, rejected, searches } = score;
  return {
    id,
    startedAt: calls[0]?.startedAt.toISOString() ?? null,
    finishedAt: calls.at(-1)?.finishedAt.toISOString() ?? null,
    runtime,
    model: calls[0]?.model ?? null,
    promptVersion,
    status,
    failureReason,
    rounds: calls.length,
    inputTokens: calls.reduce((total, call) => total + call.inputTokens, 0),
    outputTokens: calls.reduce((total, call) => total + call.outputTokens, 0),
    costUsd: costOf(calls),
    score: { picks, valid, fresh, known, rejected, searches },
  };
}

/** What each run of the curator did, for the admin alone (SPEC §7.5), under `/api/curator-traces`. */
export const curatorTracesApi = (config: Pick<z.infer<typeof configSchema>, 'timezone'>) =>
  new Hono<AccessEnv>()
    .get('/', async (c) =>
      c.json({ traces: (await scoredTraces({ limit: LISTED }, config.timezone)).map(summary) } satisfies z.infer<typeof curatorTracesSchema>),
    )
    .get('/:id', async (c) => {
      const id = idSchema.safeParse(c.req.param('id'));
      const [trace] = id.success ? await scoredTraces({ id: id.data }, config.timezone) : [];
      if (!trace) return c.body(null, 404);
      const searches = await readTraceSearches(trace.id);
      return c.json({
        ...summary(trace),
        brief: trace.brief,
        calls: trace.calls.map(({ round, sentBack, reply, error }) => ({
          sentBack,
          reply,
          error,
          searches: searches
            .filter((search) => search.round === round)
            .map(({ query, error, results }) => ({ query, error, results: results.map(({ url, title }) => ({ url, title })) })),
        })),
      } satisfies z.infer<typeof curatorTraceSchema>);
    });
