import { type IncomingMessage, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { text } from 'node:stream/consumers';
import { z } from 'zod';

// One call fits a model and passes the whole pool through it, on a CPU. A trial is shorter. No call starts within
// `rebuild_hold_before_minutes` of a chain, and none may outlast that time
const TIMEOUT_MS = 30 * 60_000;

export const learnerModels = ['tabpfn-open', 'stand-in'] as const;

export const learnerRequestSchema = z.object({
  model: z.enum(learnerModels),
  embeddingModel: z.string(),
  dimensions: z.int().nonnegative(),
  rows: z.array(z.object({ titleId: z.string(), liked: z.boolean(), weight: z.number().positive() })),
  candidates: z.array(z.string()),
});

export type LearnerRequest = z.infer<typeof learnerRequestSchema>;

export const learnerReplySchema = z.object({ values: z.array(z.object({ titleId: z.string(), value: z.number() })) });

const refusalSchema = z.object({ error: z.string() });

export const learnerDevices = ['cpu', 'cuda'] as const;

// What the service is and runs on: the limits of its container (SPEC §10.1)
export const learnerHealthSchema = z.object({
  version: z.string(),
  device: z.enum(learnerDevices),
  processors: z.number().positive(),
  memory_bytes: z.int().positive(),
});

export const learnerMachineSchema = learnerHealthSchema.extend({
  gpu: z.object({ name: z.string(), free_bytes: z.int().nonnegative() }).nullable(),
  trial: z.object({ fit_seconds: z.number().nonnegative(), block_seconds: z.number().nonnegative() }).nullable(),
  error: z.string().nullable(),
});

export type LearnerHealth = z.infer<typeof learnerHealthSchema>;

/** The service did not answer, or broke off: the same request can be made again. A refusal is not this. */
export class LearnerLost extends Error {}

const HEALTH_TIMEOUT_MS = 10_000;

/** A reply that holds a value for each candidate of the request, in order. */
export function parseReply(payload: unknown, { candidates }: Pick<LearnerRequest, 'candidates'>) {
  const parsed = learnerReplySchema.safeParse(payload);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    throw new Error(`The learner returned an unexpected reply at ${issue!.path.join('.')}: ${issue!.message}`);
  }
  const { values } = parsed.data;
  if (values.length !== candidates.length || values.some(({ titleId }, i) => titleId !== candidates[i])) {
    throw new Error(`The learner returned ${values.length} values that are not those of the ${candidates.length} candidates`);
  }
  return parsed.data;
}

/** One request to the service at `url`. `fetch` gives up on a reply after five minutes, so this is `node:http`. */
async function ask(url: string, path: string, timeout: number, body?: unknown): Promise<unknown> {
  const target = new URL(path, url);
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  let status: number;
  let reply: string;
  try {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      send(
        target,
        {
          method: body === undefined ? 'GET' : 'POST',
          headers: { 'content-type': 'application/json' },
          signal: AbortSignal.timeout(timeout),
        },
        resolve,
      )
        .on('error', reject)
        .end(body === undefined ? undefined : JSON.stringify(body));
    });
    status = response.statusCode!;
    reply = await text(response);
  } catch {
    throw new LearnerLost('The learner service did not answer');
  }
  if (status >= 500) throw new LearnerLost(`The learner answered ${status}`);
  if (status !== 200) {
    let sentence = '';
    try {
      sentence = `: ${refusalSchema.parse(JSON.parse(reply)).error}`;
    } catch {
      // Not a refusal of the service's own
    }
    throw new Error(`The learner answered ${status}${sentence}`);
  }
  return JSON.parse(reply);
}

/** `POST /score`. */
export async function score(url: string, body: LearnerRequest) {
  return parseReply(await ask(url, '/score', TIMEOUT_MS, body), body);
}

/** `GET /health`, which answers beside a running call. */
export async function health(url: string) {
  return learnerHealthSchema.parse(await ask(url, '/health', HEALTH_TIMEOUT_MS));
}

/** `GET /machine`: the check, with its trial on made-up rows. */
export async function machine(url: string, model: (typeof learnerModels)[number], minMemoryBytes: number) {
  const query = new URLSearchParams({ model, min_memory_bytes: String(minMemoryBytes) });
  return learnerMachineSchema.parse(await ask(url, `/machine?${query}`, TIMEOUT_MS));
}
