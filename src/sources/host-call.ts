import { z } from 'zod';
import { curatorCallSchema } from './curator-call.js';

/**
 * One request for Claude Code on the server: what the Claude API would be sent (SPEC §10.8). A job prints it as a line of
 * JSON, `curator/host/ask.ts` answers it, and `curator/host/due.sh` gives both back to the job that takes it in.
 */
export const hostAskSchema = z.object({
  id: z.string(),
  model: z.string(),
  effort: z.string(),
  system: z.string(),
  /** The JSON schema of the reply. */
  schema: z.record(z.string(), z.unknown()),
  input: z.string(),
  seconds: z.number(),
  /** What the app needs again to check the reply. The agent has no use for it. */
  keep: z.unknown().optional(),
});
export type HostAsk = z.infer<typeof hostAskSchema>;

const hostAnswerSchema = curatorCallSchema.pick({ reply: true, error: true, inputTokens: true, outputTokens: true }).extend({ id: z.string() });
export type HostAnswer = z.infer<typeof hostAnswerSchema>;

export const printAsks = (asks: readonly HostAsk[]) => asks.map((ask) => `${JSON.stringify(hostAskSchema.parse(ask))}\n`).join('');

/**
 * The requests, each with its answer if there is one, from lines that hold first the one and then the other. Only the
 * first line of an id counts, so that nothing an agent prints takes the place of a request. A line that cannot be read is
 * no answer.
 */
export function readHostWork(input: string): { ask: HostAsk; answer: HostAnswer | undefined }[] {
  const asks = new Map<string, HostAsk>();
  const answers = new Map<string, HostAnswer>();
  for (const line of input.split('\n')) {
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      continue;
    }
    const ask = hostAskSchema.safeParse(json).data;
    const answer = hostAnswerSchema.safeParse(json).data;
    if (ask && !asks.has(ask.id)) asks.set(ask.id, ask);
    else if (answer && !answers.has(answer.id)) answers.set(answer.id, answer);
  }
  return [...asks.values()].map((ask) => ({ ask, answer: answers.get(ask.id) }));
}
