import { z } from 'zod';

const traceSchema = z.object({
  id: z.number(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  runtime: z.enum(['api', 'host']),
  model: z.string().nullable(),
  promptVersion: z.string(),
  status: z.enum(['succeeded', 'failed']),
  failureReason: z.string().nullable(),
  rounds: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  /** Null when a request was cut off, so that its cost is not known. */
  costUsd: z.number().nullable(),
  /** SPEC §9.6. `fresh` and `known` are counted among the valid picks. */
  score: z.object({
    picks: z.number(),
    valid: z.number(),
    fresh: z.number(),
    known: z.number(),
    rejected: z.record(z.string(), z.number()),
    searches: z.number(),
  }),
});

export const curatorTracesSchema = z.object({
  /** The latest first. */
  traces: z.array(traceSchema),
});

export const curatorTraceSchema = traceSchema.extend({
  brief: z.string(),
  calls: z.array(
    z.object({
      /** What was sent back after the brief. Null in the first round. */
      sentBack: z.string().nullable(),
      reply: z.string(),
      error: z.string().nullable(),
      searches: z.array(
        z.object({
          query: z.string(),
          error: z.string().nullable(),
          results: z.array(z.object({ url: z.string(), title: z.string() })),
        }),
      ),
    }),
  ),
});
