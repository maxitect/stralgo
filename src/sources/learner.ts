import { type IncomingMessage, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { text } from 'node:stream/consumers';
import { z } from 'zod';

// One call fits a model and passes the whole pool through it, on a CPU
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

/** `POST /score` of the service at `url`. `fetch` gives up on a reply after five minutes, so this is `node:http`. */
export async function score(url: string, body: LearnerRequest) {
  const target = new URL('/score', url);
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    send(target, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) }, resolve)
      .on('error', reject)
      .end(JSON.stringify(body));
  });
  const reply = await text(response);
  if (response.statusCode !== 200) {
    let sentence = '';
    try {
      sentence = `: ${refusalSchema.parse(JSON.parse(reply)).error}`;
    } catch {
      // A fault of the service, not a refusal
    }
    throw new Error(`The learner answered ${response.statusCode}${sentence}`);
  }
  return parseReply(JSON.parse(reply), body);
}
