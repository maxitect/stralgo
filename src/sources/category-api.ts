import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { params } from '../engine/params.js';
import { safeError } from './anthropic.js';
import {
  categoriesInput,
  categoriesPrompt,
  categoriesReplyFormat,
  type namedByNumber,
  readNamed,
  type TitleFacts,
} from './categories.js';

// The one place that knows which Claude model sorts the titles, how it is asked, how its reply is read and what it costs. What
// is stored, when it is asked and what may be spent is `src/jobs/categories.ts`

// SPEC §11, D25
export const categoryModel = 'claude-sonnet-5-6';
export const effort = 'medium';
// USD per million tokens: https://platform.claude.com/docs/en/about-claude/pricing, 26 December 2026
const PRICE = { input: 2, output: 10 };
const BATCH_SHARE = 0.5;
// A stuck connection must not hold up the chains
const REQUEST_MS = 4 * 60_000;
const UPLOAD_MS = 5 * 60_000;
const LOOK_MS = 60_000;
const ALL_MS = 5 * 60_000;

type Usage = { input: number; output: number };

/** What a call cost, or with `max_tokens` as its output the most it can. */
export const costUsd = ({ input, output }: Usage, batched: boolean) =>
  ((input * PRICE.input + output * PRICE.output) / 1e6) * (batched ? BATCH_SHARE : 1);

const requestOf = (titles: readonly TitleFacts[]) => ({
  model: categoryModel,
  max_tokens: params.category_max_tokens,
  system: categoriesPrompt,
  output_config: { effort, format: categoriesReplyFormat } as const,
  messages: [{ role: 'user' as const, content: categoriesInput(titles) }],
});

/** The most one request can cost. Two bytes a token: the pilot's requests had 2.6 (SPEC §11, D25). */
export const mostUsd = (titles: readonly TitleFacts[], batched: boolean) =>
  costUsd({ input: Buffer.byteLength(JSON.stringify(requestOf(titles))) / 2, output: params.category_max_tokens }, batched);

/**
 * The API refused the request or never got it, so nothing was made and nothing is paid. Any other error may come after
 * the API took it.
 * `passing`: the same request may be taken later.
 */
export class RefusedError extends Error {
  constructor(
    error: Error,
    readonly passing: boolean,
    /** What was asked for is not there. */
    readonly gone = false,
  ) {
    super(error.message);
  }
}

// Raised only before a connection stands, so the request never left. An unreachable host can also cut one that stood
const UNSENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']);

export function neverSent(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return ('code' in error && UNSENT.has(String(error.code))) || neverSent(error.cause);
}

function failure(error: unknown): Error {
  const safe = safeError(error);
  if (neverSent(error)) return new RefusedError(safe, true);
  const status = error instanceof Anthropic.APIError ? error.status : undefined;
  if (status === 429 || status === 529) return new RefusedError(safe, true);
  return status !== undefined && status < 500 && status !== 408 ? new RefusedError(safe, false, status === 404) : safe;
}

const messageSchema = z.object({
  stop_reason: z.string().nullable(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
  usage: z.object({
    input_tokens: z.number(),
    output_tokens: z.number(),
    cache_creation_input_tokens: z.number().nullish(),
    cache_read_input_tokens: z.number().nullish(),
  }),
});
const resultSchema = z.object({
  custom_id: z.string(),
  result: z.object({ type: z.string(), message: messageSchema.optional(), error: z.unknown().optional() }),
});
const refusedSchema = z.object({ error: z.object({ type: z.literal('invalid_request_error') }) });

/**
 * The categories named for each title, by its number in the request, only when the reply is complete and fits. What it
 * cost. `unanswered`: nothing came and nothing is paid, so it can be asked again.
 */
export type Answer = {
  named?: ReturnType<typeof namedByNumber>;
  /** From a model that answers with these (`jev.ts`), in the place of `named`. */
  probabilities?: ReadonlyMap<number, { category: string; probability: number }[]>;
  usd: number;
  unanswered?: true;
};

/** What a reply may name: the categories asked about, and the titles of each request. */
type Asked = { categories: readonly string[]; sizes: readonly number[] };

function answerOf(message: z.infer<typeof messageSchema>, categories: readonly string[], size: number, batched: boolean): Answer {
  const { usage, stop_reason, content } = message;
  // No request asks for a cache, so the two are nought
  const input = usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  const usd = costUsd({ input, output: usage.output_tokens }, batched);
  if (stop_reason !== 'end_turn') return { usd };
  const text = content.flatMap((block) => (block.type === 'text' ? [block.text ?? ''] : [])).join('');
  try {
    return { usd, named: readNamed(text, categories, size) };
  } catch {
    // Paid for all the same
    return { usd };
  }
}

const customId = (key: string, request: number) => `${key}_${request}`;

/** The Claude API for the categories: no tool, no memory, public catalogue facts alone (SPEC §8.3). */
export function categoryClient({ apiKey, fetch }: { apiKey?: string; fetch?: typeof globalThis.fetch }) {
  // Without this the SDK would look for a token or a sign-in profile
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set: the categories need it');
  // `logLevel` off, so that ANTHROPIC_LOG cannot print a request. No retry of what is paid for: a repeat after a lost
  // reply would be paid twice
  const paid = new Anthropic({ apiKey, authToken: null, logLevel: 'off', maxRetries: 0, fetch });
  const free = new Anthropic({ apiKey, authToken: null, logLevel: 'off', maxRetries: 3, timeout: LOOK_MS, fetch });
  /** Gives up after `ms` whatever the call is waiting for: the SDK's own limit ends once a reply begins. */
  const guarded = async <T>(ms: number, call: () => Promise<T>): Promise<T> => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`The Claude API took more than ${ms / 60_000} minutes`)), ms);
    });
    try {
      return await Promise.race([call(), late]);
    } catch (error) {
      if (error instanceof z.ZodError) throw new Error('The Claude API answered something unexpected', { cause: error });
      throw error instanceof Anthropic.AnthropicError ? failure(error) : error;
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    /** One request, answered at once, at the full price. */
    ask: (titles: readonly TitleFacts[], categories: readonly string[]): Promise<Answer> =>
      guarded(REQUEST_MS, async () =>
        answerOf(messageSchema.parse(await paid.messages.create(requestOf(titles), { timeout: REQUEST_MS })), categories, titles.length, false),
      ),
    /** Hands over a batch and gives its id. It is answered within a day, at half the price. */
    send: (key: string, requests: readonly (readonly TitleFacts[])[]): Promise<string> =>
      guarded(UPLOAD_MS, async () => {
        const body = requests.map((titles, i) => ({ custom_id: customId(key, i), params: requestOf(titles) }));
        return (await paid.messages.batches.create({ requests: body }, { timeout: UPLOAD_MS })).id;
      }),
    ended: (batchId: string): Promise<boolean> =>
      guarded(ALL_MS, async () => (await free.messages.batches.retrieve(batchId)).processing_status === 'ended'),
    /** The batches made since the time, and whether each has ended. */
    since: (time: Date): Promise<{ id: string; ended: boolean }[]> =>
      guarded(ALL_MS, async () => {
        const found = [];
        for await (const batch of free.messages.batches.list({ limit: 100 })) {
          if (Date.parse(batch.created_at) < time.getTime()) break;
          found.push({ id: batch.id, ended: batch.processing_status === 'ended' });
        }
        return found;
      }),
    /** The answers of a batch by request, or nothing when the batch is not the one of this key. */
    results: (batchId: string, key: string, { categories, sizes }: Asked): Promise<Map<number, Answer> | undefined> =>
      guarded(ALL_MS, async () => {
        const answers = new Map<number, Answer>();
        for await (const line of await free.messages.batches.results(batchId)) {
          const { custom_id: id, result } = resultSchema.parse(line);
          if (!id.startsWith(`${key}_`)) return undefined;
          const request = Number(id.slice(key.length + 1));
          answers.set(
            request,
            result.message
              ? answerOf(result.message, categories, sizes[request] ?? 0, true)
              : // A request the API finds wrong will be wrong again, so it counts as a failed try
                refusedSchema.safeParse(result.error).success
                ? { usd: 0 }
                : { usd: 0, unanswered: true },
          );
        }
        return answers;
      }),
  };
}

export type CategoryClient = ReturnType<typeof categoryClient>;
